-- All players can estimate; points add to the cumulative average-based standings.

create or replace function quiz_private.score(p_question text) returns void
language plpgsql set search_path = '' as $$
declare q jsonb;
begin
  select body into q from quiz_private.questions where id=p_question;
  if q->>'type' in ('number','tiebreaker') then
    with ranked as (
      select player_id,abs((value#>>'{}')::numeric-(q->>'correctAnswer')::numeric) d,
        rank() over(order by abs((value#>>'{}')::numeric-(q->>'correctAnswer')::numeric)) r
      from quiz_private.answers where question_id=p_question
    ) update quiz_private.answers a set estimate_rank=t.r,difference=t.d,
      points=greatest(0,6-t.r)::integer,correct=null
      from ranked t where a.question_id=p_question and a.player_id=t.player_id;
  else
    update quiz_private.answers a set correct=case when q->>'type'='multiple-choice' then a.value=q->'correctAnswer'
      else coalesce(a.manual_correct,exists(select 1 from jsonb_array_elements(jsonb_build_array(q->'correctAnswer')||coalesce(q->'acceptedAnswers','[]')) candidate(value)
        where quiz_private.normalized(candidate.value#>>'{}')=quiz_private.normalized(a.value#>>'{}'))) end
      where a.question_id=p_question;
    update quiz_private.answers set points=case when correct then case when q->>'type'='text' then 5 else 3 end else 0 end where question_id=p_question;
  end if;
  update quiz_private.players p set points=coalesce((select sum(a.points) from quiz_private.answers a
    join quiz_private.questions q on q.id=a.question_id and q.revealed where a.player_id=p.id),0) where true;
end;
$$;

create or replace function quiz_private.team_rows() returns jsonb
language sql stable set search_path = '' as $$
  with names as (
    select name, ord from unnest(quiz_private.team_names()) with ordinality t(name,ord)
  ), totals as (
    select n.name,n.ord,count(p.id)::integer count,coalesce(sum(p.points),0)::integer total,
      case when count(p.id)=0 then 0::numeric else sum(p.points)::numeric/count(p.id) end average
    from names n left join quiz_private.players p on p.team=n.name group by n.name,n.ord
  ), ranked as (select *,rank() over(order by (count>0) desc,average desc) r from totals)
  select jsonb_agg(jsonb_build_object('name',name,'count',count,'total',total,'average',average,'rank',case when count>0 then r else null end) order by (count>0) desc,average desc,ord) from ranked;
$$;

create or replace function quiz_private.regular_rankings() returns jsonb
language sql stable set search_path = '' as $$
  with players as (
    select p.id,p.name,p.team,coalesce((select sum(a.points) from quiz_private.answers a
      join quiz_private.questions q on q.id=a.question_id and q.revealed and q.position<=12
      where a.player_id=p.id),0)::integer points from quiz_private.players p
  ), player_ranks as (
    select *,rank() over(order by points desc) r from players
  ), totals as (
    select n.name,n.ord,count(p.id)::integer count,coalesce(sum(p.points),0)::integer total,
      coalesce(sum(p.points)::numeric/nullif(count(p.id),0),0) average
    from unnest(quiz_private.team_names()) with ordinality n(name,ord)
    left join players p on p.team=n.name group by n.name,n.ord
  ), team_ranks as (
    select *,rank() over(order by (count>0) desc,average desc) r from totals
  )
  select jsonb_build_object(
    'teams',(select coalesce(jsonb_agg(jsonb_build_object('name',name,'count',count,'total',total,
      'average',average,'rank',case when count>0 then r else null end) order by (count>0) desc,average desc,ord),'[]') from team_ranks),
    'topPlayers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'team',team,
      'points',points,'rank',r) order by points desc,name,id),'[]') from
      (select * from player_ranks order by points desc,name,id limit 10) top),
    'playerCount',(select count(*) from players));
$$;

create or replace function quiz_private.tiebreaker_results() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_teams jsonb; v_players jsonb;
begin
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  if q.id is null or not q.revealed or q.body->>'type'<>'tiebreaker' then return null; end if;
  with members as (
    select p.id,p.team from quiz_private.players p
  ), totals as (
    select p.team,count(p.id)::integer member_count,count(a.player_id)::integer answer_count,
      coalesce(sum(greatest(0,6-a.estimate_rank)) filter(where a.player_id is not null),0)::integer total
    from members p left join quiz_private.answers a on a.player_id=p.id and a.question_id=q.id
    group by p.team
  ), ranked as (
    select *,rank() over(order by total::numeric/member_count desc) r from totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',team,'count',member_count,'answerCount',answer_count,
    'total',total,'average',total::numeric/member_count,'rank',r)
    order by total::numeric/member_count desc,array_position(array[
      'Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services',
      'OPS-Operations Efficiency','OPS-IE&P','Sustainability'],team)),'[]') into v_teams from ranked;
  select coalesce(jsonb_agg(value||jsonb_build_object('points',greatest(0,6-(value->>'rank')::integer))
    order by (value->>'rank')::integer,value->>'playerId'),'[]') into v_players
    from jsonb_array_elements(quiz_private.results(q.id))
;
  return jsonb_build_object('teams',v_teams,'players',v_players);
end;
$$;

create or replace function quiz_private.snapshot() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_players jsonb; v_results jsonb;
begin
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  v_players:=quiz_private.player_rows();
  v_results:=case when q.revealed and q.body->>'type' in ('number','tiebreaker') then quiz_private.results(q.id) else '[]'::jsonb end;
  return jsonb_build_object(
    'sessionId',s.session_id,'title',s.title,'phase',s.phase,'questionNumber',s.position,'regularQuestionCount',12,
    'question',case when q.id is null then null when q.revealed then q.body-'acceptedAnswers' else q.body-array['correctAnswer','acceptedAnswers','explanation'] end,
    'deadline',case when s.deadline is null then null else floor(extract(epoch from s.deadline)*1000) end,
    'serverTime',floor(extract(epoch from clock_timestamp())*1000),
    'playerCount',jsonb_array_length(v_players),'answerCount',(select count(*) from quiz_private.answers where question_id=q.id),
    'eligibleCount',jsonb_array_length(v_players),
    'presentationRanking',s.presentation_ranking,'regularRankings',s.regular_rankings,
    'teams',quiz_private.team_rows(),
    'topPlayers',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_players) limit 10) t),
    'correctCount',case when q.revealed then (select count(*) from quiz_private.answers where question_id=q.id and (correct or points>0)) else null end,
    'estimateResults',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_results) limit 10) t),
    'tiebreakerResults',quiz_private.tiebreaker_results(),
    'qrUrl',s.qr_url,'playerUrl',s.player_url
  );
end;
$$;

create or replace function public.quiz_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb,p_expected_revision numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q jsonb; saved quiz_private.answers; old quiz_private.answers; v_text text; v_number numeric;
begin
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id for share;
  perform 1 from quiz_private.players where id=p_player_id and
    (token_hash=quiz_private.hash(p_player_token) or quiz_private.hash(p_player_token)=any(access_token_hashes)) for update;
  if not found then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  select body into q from quiz_private.questions where position=s.position;
  select * into old from quiz_private.answers where question_id=p_question_id and player_id=p_player_id;
  if old.player_id is not null and old.value=p_value then
    return jsonb_build_object('ok',true,'value',old.value,'revision',old.revision,'submittedAt',floor(extract(epoch from old.submitted_at)*1000));
  end if;
  if s.phase<>'question' or q->>'id' is distinct from p_question_id or s.deadline<=clock_timestamp() then return quiz_private.failure('Answers for this question are already locked.',409); end if;
  if q->>'type' in ('multiple-choice','number','tiebreaker') then
    if jsonb_typeof(p_value) is distinct from 'number' then return quiz_private.failure('Please enter a valid number.'); end if;
    v_number:=(p_value#>>'{}')::numeric;
    if abs(v_number)>9007199254740991 then return quiz_private.failure('This number is too large.'); end if;
    if q->>'type'='multiple-choice' and (v_number<>trunc(v_number) or v_number<0 or v_number>=jsonb_array_length(q->'options')) then return quiz_private.failure('Please choose a valid answer.'); end if;
  else
    v_text:=btrim(p_value#>>'{}');
    if jsonb_typeof(p_value) is distinct from 'string' or v_text is null or char_length(v_text) not between 1 and 200 then return quiz_private.failure('Please enter an answer with 1 to 200 characters.'); end if;
    p_value:=to_jsonb(v_text);
  end if;
  if p_expected_revision is null or p_expected_revision<>trunc(p_expected_revision) or p_expected_revision not between 0 and 2147483646 then return quiz_private.failure('Please refresh your saved answer and try again.'); end if;
  if p_expected_revision<>coalesce(old.revision,0) then return quiz_private.failure('Your saved answer changed. Please check it and try again.',409); end if;
  insert into quiz_private.answers as current_answer(question_id,player_id,value,revision)
    values(p_question_id,p_player_id,p_value,1)
    on conflict(question_id,player_id) do update set value=excluded.value,
      submitted_at=clock_timestamp(),revision=current_answer.revision+1,
      manual_correct=null,correct=null,points=0,estimate_rank=null,difference=null
    returning * into saved;
  return jsonb_build_object('ok',true,'value',saved.value,'revision',saved.revision,'submittedAt',floor(extract(epoch from saved.submitted_at)*1000));
end;
$$;

create or replace function quiz_private.player_state(p_player_id uuid,p_player_token text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; p quiz_private.players; a quiz_private.answers; v_rank bigint;
begin
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  select * into p from quiz_private.players where id=p_player_id;
  select * into a from quiz_private.answers where question_id=q.id and player_id=p_player_id;
  select 1+count(*) into v_rank from quiz_private.players where points>p.points;
  return jsonb_build_object('id',p.id,'name',p.name,'team',p.team,'points',p.points,'rank',v_rank,'questionId',q.id,
    'eligible',true,
    'answer',case when a.player_id is not null then jsonb_build_object('value',a.value,'submittedAt',floor(extract(epoch from a.submitted_at)*1000),'revision',a.revision) else null end,
    'result',case when q.revealed and a.player_id is not null then jsonb_strip_nulls(jsonb_build_object('value',a.value,'points',a.points,'correct',a.correct,'rank',a.estimate_rank,'difference',a.difference)) else null end);
end;
$$;

create or replace function public.quiz_join(p_name text,p_team text,p_join_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; v_id uuid; v_name text; v_ids uuid[];
begin
  if p_join_token is null or p_join_token!~'^[a-f0-9]{64}$' then return quiz_private.failure('Invalid registration token.'); end if;
  perform 1 from quiz_private.settings where id for update;
  select * into s from quiz_private.settings where id;
  select id into v_id from quiz_private.players where token_hash=quiz_private.hash(p_join_token) or quiz_private.hash(p_join_token)=any(access_token_hashes);
  if v_id is not null then return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id); end if;
  v_name:=regexp_replace(btrim(p_name),'\s+',' ','g');
  if v_name is null or char_length(v_name) not between 1 and 40 or v_name~'[[:cntrl:]]' then return quiz_private.failure('Please enter a name with 1 to 40 characters.'); end if;
  if p_team is null or not(p_team=any(quiz_private.team_names())) then return quiz_private.failure('Please select a valid team.'); end if;
  select array_agg(id order by joined_at,id) into v_ids from quiz_private.players
    where team=p_team and lower(regexp_replace(btrim(name),'\s+',' ','g'))=lower(v_name);
  if cardinality(v_ids)>1 then return quiz_private.failure('More than one registration matches this name and team. Please use your original browser or ask the host.',409); end if;
  if cardinality(v_ids)=1 then
    v_id:=v_ids[1];
    update quiz_private.players set access_token_hashes=array_append(access_token_hashes,quiz_private.hash(p_join_token)) where id=v_id;
    return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
  end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  if s.position=13 then
    update quiz_private.settings set finalists=(select array_agg(id order by id) from quiz_private.players) where id;
  end if;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;

create or replace function public.quiz_admin_action(p_admin_token text,p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_finalists uuid[]; v_question text; v_correct boolean;
begin
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  perform 1 from quiz_private.settings where id for update;
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  if p_action='next' then
    if s.phase not in ('lobby','reveal','ranking') then return quiz_private.failure('Please lock answers and reveal the answer first.',409); end if;
    if s.position>=12 then return quiz_private.failure('All twelve questions are complete. You can now start the tiebreaker.',409); end if;
    select * into q from quiz_private.questions where position=s.position+1;
    if q.id is null then return quiz_private.failure('The question bank has not been installed.',503); end if;
    update quiz_private.settings set position=s.position+1,phase='question',deadline=clock_timestamp()+make_interval(secs=>(q.body->>'durationSeconds')::integer),finalists='{}',presentation_ranking='tiebreaker',regular_rankings=null where id;
  elsif p_action='lock' then
    if s.phase<>'question' then return quiz_private.failure('No question is currently open.',409); end if;
    update quiz_private.settings set phase='locked' where id;
  elsif p_action='reveal' then
    if s.phase not in ('locked','reveal','ranking') or q.id is null then return quiz_private.failure('Please lock answers first.',409); end if;
    update quiz_private.questions set revealed=true where id=q.id;
    perform quiz_private.score(q.id);
    update quiz_private.settings set phase='reveal' where id;
  elsif p_action='ranking' then
    if s.phase not in ('reveal','ranking') then return quiz_private.failure('Please reveal the answer first.',409); end if;
    update quiz_private.settings set phase='ranking' where id;
  elsif p_action='tiebreaker' then
    if s.position<>12 or not q.revealed or s.phase not in ('reveal','ranking') then return quiz_private.failure('The tiebreaker is available after revealing question 12.',409); end if;
    select array_agg(id order by id) into v_finalists from quiz_private.players;
    if coalesce(cardinality(v_finalists),0)=0 then
      return quiz_private.failure('The tiebreaker requires at least one registered player.',409);
    end if;
    select * into q from quiz_private.questions where position=13;
    update quiz_private.settings set position=13,phase='question',deadline=clock_timestamp()+make_interval(secs=>(q.body->>'durationSeconds')::integer),finalists=v_finalists,presentation_ranking='tiebreaker',regular_rankings=quiz_private.regular_rankings() where id;
  elsif p_action='presentation-ranking' then
    if q.id is null or q.body->>'type'<>'tiebreaker' or not q.revealed or s.phase not in ('reveal','ranking') then
      return quiz_private.failure('Presentation rankings can be switched after revealing the tiebreaker.',409);
    end if;
    if jsonb_typeof(p_payload->'view') is distinct from 'string' or p_payload->>'view' not in ('regular','tiebreaker') then
      return quiz_private.failure('Choose the regular quiz ranking or the tiebreaker ranking.');
    end if;
    update quiz_private.settings set presentation_ranking=p_payload->>'view' where id;
  elsif p_action='review' then
    v_question:=p_payload->>'questionId';
    if s.phase not in ('locked','reveal','ranking') or not exists(select 1 from quiz_private.questions where id=v_question and body->>'type'='text') then return quiz_private.failure('Text answers can be reviewed after submissions are locked.',409); end if;
    if not(p_payload ? 'correct') or jsonb_typeof(p_payload->'correct') not in ('boolean','null') then return quiz_private.failure('Invalid answer correction.'); end if;
    v_correct:=case when jsonb_typeof(p_payload->'correct')='boolean' then (p_payload->>'correct')::boolean else null end;
    update quiz_private.answers set manual_correct=v_correct where question_id=v_question and player_id::text=p_payload->>'playerId';
    if not found then return quiz_private.failure('Invalid answer correction.'); end if;
    if exists(select 1 from quiz_private.questions where id=v_question and revealed) then perform quiz_private.score(v_question); end if;
  elsif p_action='settings' then
    if p_payload ? 'playerUrl' then
      if jsonb_typeof(p_payload->'playerUrl')<>'string' or length(p_payload->>'playerUrl')>500 or (p_payload->>'playerUrl'<>'' and p_payload->>'playerUrl'!~'^https?://[^/@]+') then return quiz_private.failure('Please enter a valid player URL.'); end if;
      update quiz_private.settings set player_url=p_payload->>'playerUrl' where id;
    end if;
    if p_payload ? 'qrDataUrl' then
      if p_payload->>'qrDataUrl' is not null and (length(p_payload->>'qrDataUrl')>1500000 or p_payload->>'qrDataUrl'!~'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$') then return quiz_private.failure('Please use a PNG, JPG or WebP file up to 1 MB.'); end if;
      update quiz_private.settings set qr_url=p_payload->>'qrDataUrl' where id;
    end if;
  elsif p_action='reset' then
    if p_payload->>'confirm' is distinct from 'RESET' then return quiz_private.failure('Please type RESET to reset the quiz.'); end if;
    delete from quiz_private.answers where true;
    delete from quiz_private.players where true;
    update quiz_private.questions set revealed=false where true;
    update quiz_private.settings set session_id=gen_random_uuid(),phase='lobby',position=0,deadline=null,finalists='{}',presentation_ranking='tiebreaker',regular_rankings=null,qr_url=null,player_url='' where id;
  else return quiz_private.failure('Unknown action.');
  end if;
  perform quiz_private.publish(true);
  return quiz_private.admin_snapshot();
end;
$$;

revoke all on function quiz_private.score(text),quiz_private.team_rows(),quiz_private.regular_rankings(),quiz_private.tiebreaker_results(),quiz_private.snapshot(),quiz_private.player_state(uuid,text) from public,anon,authenticated;
revoke all on function public.quiz_answer(uuid,text,text,jsonb,numeric),public.quiz_join(text,text,text),public.quiz_admin_action(text,text,jsonb) from public;
grant execute on function public.quiz_answer(uuid,text,text,jsonb,numeric),public.quiz_join(text,text,text),public.quiz_admin_action(text,text,jsonb) to anon,authenticated;

-- Preserve existing baselines, reconstruct missing ones, and rescore revealed finals.
-- Session IDs, timers, answer revisions and the presentation selection are preserved.
do $migration$
declare q record;
begin
  perform 1 from quiz_private.settings where id for update;
  update quiz_private.settings set regular_rankings=quiz_private.regular_rankings()
    where position=13 and regular_rankings is null;
  update quiz_private.settings set finalists=coalesce((select array_agg(id order by id) from quiz_private.players),'{}')
    where position=13;
  for q in select id from quiz_private.questions where revealed and body->>'type'='tiebreaker' loop
    perform quiz_private.score(q.id);
  end loop;
  perform quiz_private.publish(true);
end;
$migration$;
notify pgrst,'reload schema';

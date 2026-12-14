-- Persist the host's ranking selection for every presentation screen.
alter table quiz_private.settings add column if not exists presentation_ranking text not null default 'tiebreaker' check (presentation_ranking in ('regular','tiebreaker'));
alter table quiz_private.settings add column if not exists regular_rankings jsonb;

create or replace function quiz_private.regular_rankings() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('teams',quiz_private.team_rows(),
    'topPlayers',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(quiz_private.player_rows()) limit 10) t),
    'playerCount',(select count(*) from quiz_private.players));
$$;
revoke all on function quiz_private.regular_rankings() from public,anon,authenticated;

-- Existing finished finals receive the available regular-quiz standings.
update quiz_private.settings set regular_rankings=quiz_private.regular_rankings() where position=13 and regular_rankings is null;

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
    'eligibleCount',case when q.body->>'type'='tiebreaker' then cardinality(s.finalists) else jsonb_array_length(v_players) end,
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

-- All registered members of the teams sharing first place enter the final.
-- Eligibility is derived under the existing session lock, never from a client list.
create or replace function public.quiz_admin_action(p_admin_token text,p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_finalists uuid[]; v_teams text[]; v_question text; v_correct boolean;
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
    select array_agg(team->>'name') into v_teams
    from jsonb_array_elements(quiz_private.team_rows()) team
    where (team->>'count')::integer>0 and (team->>'rank')::integer=1;
    if coalesce(cardinality(v_teams),0)<2 then
      return quiz_private.failure('The tiebreaker requires at least two teams sharing first place.',409);
    end if;
    select array_agg(id order by id) into v_finalists
    from quiz_private.players where team=any(v_teams);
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

-- Different players can save in parallel. Host controls keep their exclusive
-- settings lock, so reveal/reset/next wait for accepted writes to finish.
-- Lock order: settings -> player -> answer. Never upgrade a shared settings
-- lock: expiry runs before acquiring it, then the deadline is checked again.
create or replace function public.quiz_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb,p_expected_revision numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q jsonb; saved quiz_private.answers; old quiz_private.answers; v_text text; v_number numeric;
begin
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id for share;
  perform 1 from quiz_private.players where id=p_player_id and token_hash=quiz_private.hash(p_player_token) for update;
  if not found then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  select body into q from quiz_private.questions where position=s.position;
  select * into old from quiz_private.answers where question_id=p_question_id and player_id=p_player_id;
  if old.player_id is not null and old.value=p_value then
    return jsonb_build_object('ok',true,'value',old.value,'revision',old.revision,'submittedAt',floor(extract(epoch from old.submitted_at)*1000));
  end if;
  if s.phase<>'question' or q->>'id' is distinct from p_question_id or s.deadline<=clock_timestamp() then return quiz_private.failure('Answers for this question are already locked.',409); end if;
  if q->>'type'='tiebreaker' and not(p_player_id=any(s.finalists)) then return quiz_private.failure('This round is for selected finalists only.',403); end if;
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
  -- Answer counts are read live. Rankings change on reveal, not on submission;
  -- publishing a full snapshot here would serialize otherwise independent saves.
  return jsonb_build_object('ok',true,'value',saved.value,'revision',saved.revision,'submittedAt',floor(extract(epoch from saved.submitted_at)*1000));
end;
$$;
revoke all on function public.quiz_answer(uuid,text,text,jsonb,numeric) from public;
grant execute on function public.quiz_answer(uuid,text,text,jsonb,numeric) to anon,authenticated;

-- Read the cached, sanitized snapshot and current count in one MVCC snapshot.
-- No ranking calculation or shared-row write is needed for live progress.
create or replace function quiz_private.live_state() returns jsonb
language sql stable set search_path = '' as $$
  select snapshot||jsonb_build_object(
    'controlRevision',control_revision,
    'serverTime',floor(extract(epoch from clock_timestamp())*1000),
    'answerCount',(select count(*) from quiz_private.answers where question_id=live.snapshot->'question'->>'id'))
  from public.quiz_live live where id;
$$;
revoke all on function quiz_private.live_state() from public,anon,authenticated;

create or replace function public.quiz_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform quiz_private.expire();
  return quiz_private.live_state();
end;
$$;

-- Reuse the cached public rankings rather than calculate them a second time.
create or replace function quiz_private.admin_snapshot() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q jsonb; v_questions jsonb; v_answers jsonb;
begin
  select * into s from quiz_private.settings where id;
  select body into q from quiz_private.questions where position=s.position;
  select coalesce(jsonb_agg(body||jsonb_build_object('revealed',revealed,'answered',(select count(*) from quiz_private.answers a where a.question_id=t.id)) order by position),'[]')
    into v_questions from quiz_private.questions t;
  select coalesce(jsonb_agg(jsonb_build_object('playerId',a.player_id,'value',a.value,'override',a.manual_correct,
    'submittedAt',floor(extract(epoch from a.submitted_at)*1000),'name',p.name,'team',p.team) order by submitted_at),'[]')
    into v_answers from quiz_private.answers a join quiz_private.players p on p.id=a.player_id where a.question_id=q->>'id';
  return quiz_private.live_state()||jsonb_build_object('question',q,'players',quiz_private.player_rows(),'questions',v_questions,'answers',v_answers,'finalists',to_jsonb(s.finalists));
end;
$$;

-- Control transitions deliver the public quiz and this player's own profile in
-- one request. The shared control lock gives both the same round/session.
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
    'eligible',coalesce(q.body->>'type'<>'tiebreaker',true) or p.id=any(s.finalists),
    'answer',case when a.player_id is not null then jsonb_build_object('value',a.value,'submittedAt',floor(extract(epoch from a.submitted_at)*1000),'revision',a.revision) else null end,
    'result',case when q.revealed and a.player_id is not null then jsonb_strip_nulls(jsonb_build_object('value',a.value,'points',a.points,'correct',a.correct,'rank',a.estimate_rank,'difference',a.difference)) else null end);
end;
$$;
revoke all on function quiz_private.player_state(uuid,text) from public,anon,authenticated;

create or replace function public.quiz_me(p_player_id uuid,p_player_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform quiz_private.expire();
  return quiz_private.player_state(p_player_id,p_player_token);
end;
$$;

create or replace function public.quiz_player_state(p_player_id uuid,p_player_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform quiz_private.expire();
  perform 1 from quiz_private.settings where id for share;
  return jsonb_build_object('state',quiz_private.live_state(),'player',quiz_private.player_state(p_player_id,p_player_token));
end;
$$;
revoke all on function public.quiz_player_state(uuid,text) from public;
grant execute on function public.quiz_player_state(uuid,text) to anon,authenticated;
notify pgrst,'reload schema';

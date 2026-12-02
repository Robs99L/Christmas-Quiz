-- Keep one current answer per player/question. Revisions protect newer answers
-- from delayed retries or changes sent from a second browser tab.
alter table quiz_private.answers add column if not exists revision integer not null default 1 check (revision>=1);

create or replace function public.quiz_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb,p_expected_revision numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q jsonb; saved quiz_private.answers; old quiz_private.answers; v_text text; v_number numeric;
begin
  select * into s from quiz_private.settings where id for update;
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id;
  select body into q from quiz_private.questions where position=s.position;
  select * into old from quiz_private.answers where question_id=p_question_id and player_id=p_player_id;
  -- Acknowledging a saved identical value changes neither its time nor revision,
  -- and remains safe when the original response was lost just before locking.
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
  perform quiz_private.publish();
  return jsonb_build_object('ok',true,'value',saved.value,'revision',saved.revision,'submittedAt',floor(extract(epoch from saved.submitted_at)*1000));
end;
$$;
revoke all on function public.quiz_answer(uuid,text,text,jsonb,numeric) from public;
grant execute on function public.quiz_answer(uuid,text,text,jsonb,numeric) to anon,authenticated;

-- Earlier clients can still submit a first answer and safely retry it, but need
-- a current saved revision to change it. The updated player view sends this.
create or replace function public.quiz_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  select public.quiz_answer(p_player_id,p_player_token,p_question_id,p_value,0::numeric);
$$;
revoke all on function public.quiz_answer(uuid,text,text,jsonb) from public;
grant execute on function public.quiz_answer(uuid,text,text,jsonb) to anon,authenticated;

create or replace function public.quiz_me(p_player_id uuid,p_player_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; p quiz_private.players; a quiz_private.answers; v_rank bigint;
begin
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  perform quiz_private.expire();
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
notify pgrst,'reload schema';

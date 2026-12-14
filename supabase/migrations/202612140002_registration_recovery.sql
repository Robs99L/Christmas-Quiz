-- Manual re-registration with the same name and team restores one participant.
-- Keep existing access tokens valid when another browser reconnects.
alter table quiz_private.players add column if not exists access_token_hashes text[] not null default '{}';

create or replace function quiz_private.is_player(p_id uuid,p_token text) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from quiz_private.players where id=p_id and
    (token_hash=quiz_private.hash(p_token) or quiz_private.hash(p_token)=any(access_token_hashes)));
$$;
revoke all on function quiz_private.is_player(uuid,text) from public,anon,authenticated;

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
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;
revoke all on function public.quiz_join(text,text,text) from public;
grant execute on function public.quiz_join(text,text,text) to anon,authenticated;

-- Preserve the existing player-row lock and answer-revision checks while
-- allowing every access token belonging to the restored participant.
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
  return jsonb_build_object('ok',true,'value',saved.value,'revision',saved.revision,'submittedAt',floor(extract(epoch from saved.submitted_at)*1000));
end;
$$;
revoke all on function public.quiz_answer(uuid,text,text,jsonb,numeric) from public;
grant execute on function public.quiz_answer(uuid,text,text,jsonb,numeric) to anon,authenticated;
notify pgrst,'reload schema';

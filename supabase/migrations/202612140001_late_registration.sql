-- Keep registration open throughout the quiz, preserving validation, retry
-- deduplication, existing players and all current questions, answers and scores.
create or replace function public.quiz_join(p_name text,p_team text,p_join_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; v_id uuid; v_name text;
begin
  if p_join_token is null or p_join_token!~'^[a-f0-9]{64}$' then return quiz_private.failure('Invalid registration token.'); end if;
  perform 1 from quiz_private.settings where id for update;
  select * into s from quiz_private.settings where id;
  select id into v_id from quiz_private.players where token_hash=quiz_private.hash(p_join_token);
  if v_id is not null then return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id); end if;
  v_name:=regexp_replace(btrim(p_name),'\s+',' ','g');
  if v_name is null or char_length(v_name) not between 1 and 40 or v_name~'[[:cntrl:]]' then return quiz_private.failure('Please enter a name with 1 to 40 characters.'); end if;
  if p_team is null or not(p_team=any(quiz_private.team_names())) then return quiz_private.failure('Please select a valid team.'); end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;
revoke all on function public.quiz_join(text,text,text) from public;
grant execute on function public.quiz_join(text,text,text) to anon,authenticated;
notify pgrst,'reload schema';

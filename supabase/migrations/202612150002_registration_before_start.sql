-- Close new registrations at question 1. Existing-token retries and normalized
-- name/team recovery run first, retaining the original player, scores and answers.
-- The existing settings lock serializes registration against the host's start.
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
  if s.phase<>'lobby' or s.position<>0 then
    return quiz_private.failure('New registrations are closed. Only players registered before the quiz started can reconnect with the same full name and team.',409);
  end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;
revoke all on function public.quiz_join(text,text,text) from public;
grant execute on function public.quiz_join(text,text,text) to anon,authenticated;
notify pgrst,'reload schema';

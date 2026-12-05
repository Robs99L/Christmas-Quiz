-- Remove the participant count cap. Existing lobby rules, validation,
-- retry deduplication and registration rate protection remain in place.
create or replace function public.quiz_join(p_name text,p_team text,p_join_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; v_id uuid; v_name text;
begin
  if p_join_token is null or p_join_token!~'^[a-f0-9]{64}$' then return quiz_private.failure('Invalid registration token.'); end if;
  perform 1 from quiz_private.settings where id for update;
  select * into s from quiz_private.settings where id;
  select id into v_id from quiz_private.players where token_hash=quiz_private.hash(p_join_token);
  if v_id is not null then return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id); end if;
  if s.phase<>'lobby' then return quiz_private.failure('Registration is closed. Registered players can still reconnect.',409); end if;
  v_name:=regexp_replace(btrim(p_name),'\s+',' ','g');
  if v_name is null or char_length(v_name) not between 1 and 40 or v_name~'[[:cntrl:]]' then return quiz_private.failure('Please enter a name with 1 to 40 characters.'); end if;
  if p_team is null or not(p_team=any(array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P'])) then return quiz_private.failure('Please select exactly one of the seven teams.'); end if;
  if quiz_private.throttled('join',350,60) then return quiz_private.failure('Too many attempts. Please try again later.',429); end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;

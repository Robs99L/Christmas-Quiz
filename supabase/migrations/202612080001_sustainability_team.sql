-- Add Sustainability without changing questions, registrations, answers or sessions.
-- The team list is shared by database validation and the published standings.
create or replace function quiz_private.team_names() returns text[]
language sql immutable set search_path = '' as $$
  select array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P','Sustainability']::text[];
$$;
revoke all on function quiz_private.team_names() from public,anon,authenticated;

alter table quiz_private.players drop constraint if exists players_team_check;
alter table quiz_private.players add constraint players_team_check
  check (team = any(quiz_private.team_names()));

create or replace function quiz_private.team_rows() returns jsonb
language sql stable set search_path = '' as $$
  with names as (
    select name, ord from unnest(quiz_private.team_names()) with ordinality t(name,ord)
  ), totals as (
    select n.name,n.ord,count(p.id)::integer count,coalesce(sum(p.points),0)::integer total,
      case when count(p.id)=0 then 0::numeric else sum(p.points)::numeric/count(p.id) end average
    from names n left join quiz_private.players p on p.team=n.name group by n.name,n.ord
  ), ranked as (select *,rank() over(order by average desc) r from totals)
  select jsonb_agg(jsonb_build_object('name',name,'count',count,'total',total,'average',average,'rank',r) order by average desc,ord) from ranked;
$$;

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
  if p_team is null or not(p_team=any(quiz_private.team_names())) then return quiz_private.failure('Please select a valid team.'); end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;
revoke all on function public.quiz_join(text,text,text) from public;
grant execute on function public.quiz_join(text,text,text) to anon,authenticated;

create or replace function public.quiz_change_team(p_player_id uuid,p_player_token text,p_team text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings;
begin
  select * into s from quiz_private.settings where id for update;
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  if s.phase<>'lobby' or s.position<>0 then return quiz_private.failure('Teams can only be changed before question 1 starts.',409); end if;
  if p_team is null or not(p_team=any(quiz_private.team_names())) then return quiz_private.failure('Please select a valid team.'); end if;
  update quiz_private.players set team=p_team where id=p_player_id;
  perform quiz_private.publish();
  return public.quiz_me(p_player_id,p_player_token);
end;
$$;
revoke all on function public.quiz_change_team(uuid,text,text) from public;
grant execute on function public.quiz_change_team(uuid,text,text) to anon,authenticated;

select quiz_private.publish(true);
notify pgrst,'reload schema';

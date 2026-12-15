-- Extend the shared team list without changing players, answers, scores or timers.
create or replace function quiz_private.team_names() returns text[]
language sql immutable set search_path = '' as $$
  select array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain',
    'OPS-Services','OPS-Operations Efficiency','OPS-IE&P','Sustainability',
    'PA & Group Functions']::text[];
$$;
revoke all on function quiz_private.team_names() from public,anon,authenticated;

alter table quiz_private.players drop constraint if exists players_team_check;
alter table quiz_private.players add constraint players_team_check
  check (team = any(quiz_private.team_names()));

-- Use the same team order for tied round results as for cumulative standings.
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
    order by total::numeric/member_count desc,array_position(quiz_private.team_names(),team)),'[]')
    into v_teams from ranked;
  select coalesce(jsonb_agg(value||jsonb_build_object('points',greatest(0,6-(value->>'rank')::integer))
    order by (value->>'rank')::integer,value->>'playerId'),'[]') into v_players
    from jsonb_array_elements(quiz_private.results(q.id));
  return jsonb_build_object('teams',v_teams,'players',v_players);
end;
$$;
revoke all on function quiz_private.tiebreaker_results() from public,anon,authenticated;

-- Preserve the frozen twelve-question standings and append the new empty team.
update quiz_private.settings set regular_rankings=jsonb_set(regular_rankings,'{teams}',
  (regular_rankings->'teams')||jsonb_build_array(jsonb_build_object(
    'name','PA & Group Functions','count',0,'total',0,'average',0,'rank',null)))
where regular_rankings is not null and not exists (
  select 1 from jsonb_array_elements(regular_rankings->'teams') team
  where team->>'name'='PA & Group Functions');

select quiz_private.publish(true);
notify pgrst,'reload schema';

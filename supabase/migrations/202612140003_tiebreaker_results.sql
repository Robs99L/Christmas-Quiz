-- Separate final-round points from regular quiz points. Aggregate every answer,
-- including ties beyond the ten rows used by the regular estimate preview.
create or replace function quiz_private.tiebreaker_results() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_teams jsonb; v_players jsonb;
begin
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  if q.id is null or not q.revealed or q.body->>'type'<>'tiebreaker' then return null; end if;
  with members as (
    select p.id,p.team from quiz_private.players p where p.id=any(s.finalists)
  ), totals as (
    select p.team,count(p.id)::integer member_count,count(a.player_id)::integer answer_count,
      coalesce(sum(greatest(0,6-a.estimate_rank)) filter(where a.player_id is not null),0)::integer total
    from members p left join quiz_private.answers a on a.player_id=p.id and a.question_id=q.id
    group by p.team
  ), ranked as (
    select *,rank() over(order by (answer_count>0) desc,total desc) r from totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',team,'count',member_count,'answerCount',answer_count,
    'total',total,'average',total::numeric/member_count,'rank',case when answer_count>0 then r else null end)
    order by (answer_count>0) desc,total desc,array_position(array[
      'Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services',
      'OPS-Operations Efficiency','OPS-IE&P','Sustainability'],team)),'[]') into v_teams from ranked;
  select coalesce(jsonb_agg(value||jsonb_build_object('points',greatest(0,6-(value->>'rank')::integer))
    order by (value->>'rank')::integer,value->>'playerId'),'[]') into v_players
    from jsonb_array_elements(quiz_private.results(q.id))
    where (value->>'playerId')::uuid=any(s.finalists);
  return jsonb_build_object('teams',v_teams,'players',v_players);
end;
$$;
revoke all on function quiz_private.tiebreaker_results() from public,anon,authenticated;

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
    'teams',quiz_private.team_rows(),
    'topPlayers',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_players) limit 10) t),
    'correctCount',case when q.revealed then (select count(*) from quiz_private.answers where question_id=q.id and (correct or points>0)) else null end,
    'estimateResults',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_results) limit 10) t),
    'tiebreakerResults',quiz_private.tiebreaker_results(),
    'qrUrl',s.qr_url,'playerUrl',s.player_url
  );
end;
$$;

-- A consistent, read-only result snapshot. Private data requires a host session.
create or replace function public.quiz_admin_export(p_admin_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not quiz_private.is_admin(p_admin_token) then
    return quiz_private.failure('Please sign in as the host.',401);
  end if;
  return (
    select jsonb_build_object(
      'title',s.title,'sessionId',s.session_id,'phase',s.phase,'questionNumber',s.position,
      'exportedAt',floor(extract(epoch from statement_timestamp())*1000),
      'finalists',to_jsonb(s.finalists),'teams',quiz_private.team_rows(),
      'players',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'id',p.id,'name',p.name,'team',p.team,'points',p.points,'rank',p.r,
          'joinedAt',floor(extract(epoch from p.joined_at)*1000)
        ) order by p.points desc,p.name,p.id),'[]'::jsonb)
        from (select *,rank() over(order by points desc) r from quiz_private.players) p
      ),
      'questions',(
        select coalesce(jsonb_agg(q.body||jsonb_build_object('position',q.position,'revealed',q.revealed) order by q.position),'[]'::jsonb)
        from quiz_private.questions q
      ),
      'answers',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'questionId',a.question_id,'playerId',a.player_id,'value',a.value,
          'submittedAt',floor(extract(epoch from a.submitted_at)*1000),
          'override',a.manual_correct,'correct',a.correct,'points',a.points,
          'difference',a.difference,'rank',a.estimate_rank
        ) order by a.question_id,a.submitted_at,a.player_id),'[]'::jsonb)
        from quiz_private.answers a
      )
    ) from quiz_private.settings s where s.id
  );
end;
$$;
revoke all on function public.quiz_admin_export(text) from public;
grant execute on function public.quiz_admin_export(text) to anon,authenticated;
notify pgrst,'reload schema';

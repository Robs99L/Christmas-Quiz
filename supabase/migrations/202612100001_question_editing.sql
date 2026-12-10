-- Hosts may edit an upcoming question without replacing the bank or resetting players.
-- Serialize with round controls and reject stale editor drafts.
create or replace function public.quiz_admin_update_question(p_admin_token text,p_question_id text,p_question jsonb,p_expected_question jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
<<question_edit>>
declare
  s quiz_private.settings; existing quiz_private.questions;
  q jsonb := p_question; body jsonb; bank jsonb; kind text; item jsonb;
  duration numeric; answer numeric; options integer; field text; max_length integer;
begin
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  select * into s from quiz_private.settings where id for update;
  select * into existing from quiz_private.questions where id=p_question_id;
  if existing.id is null then return quiz_private.failure('Please select a valid question.'); end if;
  if existing.position<=s.position or existing.revealed or exists(select 1 from quiz_private.answers where question_id=existing.id) then
    return quiz_private.failure('A question can only be edited before it starts.',409);
  end if;
  if existing.body is distinct from p_expected_question then
    return quiz_private.failure('This question changed while you were editing. Cancel and reopen it to load the latest version.',409);
  end if;
  if jsonb_typeof(q) is distinct from 'object' or length(q::text)>20000 or q->>'id' is distinct from p_question_id then return quiz_private.failure('Provide a valid question within the size limit.'); end if;
  kind:=q->>'type';
  if kind is null or kind not in ('multiple-choice','number','tiebreaker') or (existing.position=13)<>(kind='tiebreaker') then return quiz_private.failure('Use Multiple choice or Estimate for questions 1–12 and Tiebreaker for question 13.'); end if;
  if jsonb_typeof(q->'prompt') is distinct from 'string' or char_length(btrim(q->>'prompt')) not between 1 and 500 then return quiz_private.failure('Enter a question with 1 to 500 characters.'); end if;
  if jsonb_typeof(q->'durationSeconds') is distinct from 'number' then return quiz_private.failure('The time limit must be numeric.'); end if;
  duration:=(q->>'durationSeconds')::numeric;
  if duration<>trunc(duration) or duration not between 5 and 600 then return quiz_private.failure('Use a whole time limit from 5 to 600 seconds.'); end if;
  body:=jsonb_build_object('id',existing.id,'type',kind,'prompt',btrim(q->>'prompt'),'durationSeconds',duration::integer);
  foreach field in array array['category','unit','explanation'] loop
    max_length:=case field when 'category' then 80 when 'unit' then 40 else 2000 end;
    if q ? field then
      if jsonb_typeof(q->field) is distinct from 'string' or char_length(q->>field)>max_length then return quiz_private.failure(format('Invalid %s.',field)); end if;
      if btrim(q->>field)<>'' then body:=body||jsonb_build_object(field,btrim(q->>field)); end if;
    end if;
  end loop;
  if kind='multiple-choice' then
    if jsonb_typeof(q->'options') is distinct from 'array' then return quiz_private.failure('Provide answer options.'); end if;
    options:=jsonb_array_length(q->'options');
    if options not between 2 and 6 then return quiz_private.failure('Provide 2 to 6 options.'); end if;
    for item in select value from jsonb_array_elements(q->'options') loop
      if jsonb_typeof(item) is distinct from 'string' or char_length(item#>>'{}')>500 or btrim(item#>>'{}')='' then return quiz_private.failure('Each option needs 1 to 500 characters.'); end if;
    end loop;
    if jsonb_typeof(q->'correctAnswer') is distinct from 'number' then return quiz_private.failure('Select a valid correct option.'); end if;
    answer:=(q->>'correctAnswer')::numeric;
    if answer<>trunc(answer) or answer<0 or answer>=options then return quiz_private.failure('Select a valid correct option.'); end if;
    body:=body||jsonb_build_object('options',(select jsonb_agg(btrim(value#>>'{}') order by ordinality) from jsonb_array_elements(q->'options') with ordinality),'correctAnswer',answer::integer);
  else
    if jsonb_typeof(q->'correctAnswer') is distinct from 'number' then return quiz_private.failure('Enter a numeric correct answer.'); end if;
    answer:=(q->>'correctAnswer')::numeric;
    if abs(answer)>9007199254740991 then return quiz_private.failure('The numeric answer is outside the supported range.'); end if;
    body:=body||jsonb_build_object('correctAnswer',answer);
  end if;
  update quiz_private.questions as target set body=question_edit.body where target.id=existing.id;
  select jsonb_build_object('title',s.title,'questions',jsonb_agg(questions.body order by position)) into bank from quiz_private.questions;
  update quiz_private.settings set config_hash='admin:'||encode(extensions.digest(bank::text,'sha256'),'hex') where id;
  perform quiz_private.publish(true);
  return quiz_private.admin_snapshot();
end;
$$;
revoke all on function public.quiz_admin_update_question(text,text,jsonb,jsonb) from public;
grant execute on function public.quiz_admin_update_question(text,text,jsonb,jsonb) to anon,authenticated;
notify pgrst,'reload schema';

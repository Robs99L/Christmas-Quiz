-- Excel is parsed in the host browser; this RPC independently validates the
-- complete bank and replaces it atomically before question 1.
create or replace function public.quiz_admin_import_questions(p_admin_token text,p_config jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s quiz_private.settings; q jsonb; body jsonb; item jsonb;
  bank jsonb := '[]'::jsonb; config jsonb; position integer; kind text;
  duration numeric; answer numeric; options integer; field text; max_length integer;
begin
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  select * into s from quiz_private.settings where id for update;
  if s.phase<>'lobby' or s.position<>0 or exists(select 1 from quiz_private.answers) then
    return quiz_private.failure('Export results and reset the quiz before replacing questions.',409);
  end if;
  if jsonb_typeof(p_config) is distinct from 'object' or length(p_config::text)>200000 then return quiz_private.failure('Provide a valid question bank within the size limit.'); end if;
  if jsonb_typeof(p_config->'title') is distinct from 'string' or char_length(btrim(p_config->>'title')) not between 1 and 120 then return quiz_private.failure('A quiz title with 1 to 120 characters is required.'); end if;
  if jsonb_typeof(p_config->'questions') is distinct from 'array' then return quiz_private.failure('Questions must be an array.'); end if;
  if jsonb_array_length(p_config->'questions')<>13 then return quiz_private.failure('Provide 12 regular questions and a tiebreaker at position 13.'); end if;
  for q,position in select value,ordinality::integer from jsonb_array_elements(p_config->'questions') with ordinality loop
    if jsonb_typeof(q) is distinct from 'object' then return quiz_private.failure(format('Question %s: invalid question.',position)); end if;
    kind:=q->>'type';
    if kind is null or kind not in ('multiple-choice','text','number','tiebreaker') or (position=13)<>(kind='tiebreaker') then return quiz_private.failure(format('Question %s: use a regular type for 1–12 and Tiebreaker for 13.',position)); end if;
    if jsonb_typeof(q->'prompt') is distinct from 'string' or char_length(btrim(q->>'prompt')) not between 1 and 500 then return quiz_private.failure(format('Question %s: enter a question with 1 to 500 characters.',position)); end if;
    if jsonb_typeof(q->'durationSeconds') is distinct from 'number' then return quiz_private.failure(format('Question %s: the time limit must be numeric.',position)); end if;
    duration:=(q->>'durationSeconds')::numeric;
    if duration<>trunc(duration) or duration not between 5 and 600 then return quiz_private.failure(format('Question %s: use a whole time limit from 5 to 600 seconds.',position)); end if;
    body:=jsonb_build_object('id','q'||lpad(position::text,2,'0'),'type',kind,'prompt',btrim(q->>'prompt'),'durationSeconds',duration::integer);
    foreach field in array array['category','unit','explanation'] loop
      max_length:=case field when 'category' then 80 when 'unit' then 40 else 2000 end;
      if q ? field then
        if jsonb_typeof(q->field) is distinct from 'string' or char_length(q->>field)>max_length then return quiz_private.failure(format('Question %s: invalid %s.',position,field)); end if;
        if btrim(q->>field)<>'' then body:=body||jsonb_build_object(field,btrim(q->>field)); end if;
      end if;
    end loop;
    if kind='multiple-choice' then
      if jsonb_typeof(q->'options') is distinct from 'array' then return quiz_private.failure(format('Question %s: provide answer options.',position)); end if;
      options:=jsonb_array_length(q->'options');
      if options not between 2 and 6 then return quiz_private.failure(format('Question %s: provide 2 to 6 options.',position)); end if;
      for item in select value from jsonb_array_elements(q->'options') loop
        if jsonb_typeof(item) is distinct from 'string' or char_length(btrim(item#>>'{}')) not between 1 and 200 then return quiz_private.failure(format('Question %s: each option needs 1 to 200 characters.',position)); end if;
      end loop;
      if jsonb_typeof(q->'correctAnswer') is distinct from 'number' then return quiz_private.failure(format('Question %s: select a valid correct option.',position)); end if;
      answer:=(q->>'correctAnswer')::numeric;
      if answer<>trunc(answer) or answer<0 or answer>=options then return quiz_private.failure(format('Question %s: select a valid correct option.',position)); end if;
      body:=body||jsonb_build_object('options',(select jsonb_agg(btrim(value#>>'{}') order by ordinality) from jsonb_array_elements(q->'options') with ordinality),'correctAnswer',answer::integer);
    elsif kind='text' then
      if jsonb_typeof(q->'correctAnswer') is distinct from 'string' or char_length(btrim(q->>'correctAnswer')) not between 1 and 200 then return quiz_private.failure(format('Question %s: enter a correct text answer with 1 to 200 characters.',position)); end if;
      body:=body||jsonb_build_object('correctAnswer',btrim(q->>'correctAnswer'));
      if q ? 'acceptedAnswers' then
        if jsonb_typeof(q->'acceptedAnswers') is distinct from 'array' then return quiz_private.failure(format('Question %s: accepted alternatives must be an array.',position)); end if;
        if jsonb_array_length(q->'acceptedAnswers')>20 then return quiz_private.failure(format('Question %s: use at most 20 accepted alternatives.',position)); end if;
        for item in select value from jsonb_array_elements(q->'acceptedAnswers') loop
          if jsonb_typeof(item) is distinct from 'string' or char_length(btrim(item#>>'{}')) not between 1 and 200 then return quiz_private.failure(format('Question %s: each accepted alternative needs 1 to 200 characters.',position)); end if;
        end loop;
        body:=body||jsonb_build_object('acceptedAnswers',coalesce((select jsonb_agg(btrim(value#>>'{}') order by ordinality) from jsonb_array_elements(q->'acceptedAnswers') with ordinality),'[]'::jsonb));
      end if;
    else
      if jsonb_typeof(q->'correctAnswer') is distinct from 'number' then return quiz_private.failure(format('Question %s: enter a numeric correct answer.',position)); end if;
      answer:=(q->>'correctAnswer')::numeric;
      if abs(answer)>9007199254740991 then return quiz_private.failure(format('Question %s: the numeric answer is outside the supported range.',position)); end if;
      body:=body||jsonb_build_object('correctAnswer',answer);
    end if;
    bank:=bank||jsonb_build_array(body);
  end loop;
  config:=jsonb_build_object('title',btrim(p_config->>'title'),'questions',bank);
  delete from quiz_private.questions;
  insert into quiz_private.questions(id,position,body)
    select value->>'id',ordinality::integer,value from jsonb_array_elements(bank) with ordinality;
  update quiz_private.settings set title=config->>'title',config_hash='excel:'||encode(extensions.digest(config::text,'sha256'),'hex'),deadline=null,finalists='{}' where id;
  update quiz_private.players set points=0;
  perform quiz_private.publish(true);
  return quiz_private.admin_snapshot();
end;
$$;
revoke all on function public.quiz_admin_import_questions(text,jsonb) from public;
grant execute on function public.quiz_admin_import_questions(text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';

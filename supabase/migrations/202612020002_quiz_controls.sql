-- Player team corrections and host answer times serialize with starting a round.
-- No players, answers, scores or sessions are removed by this migration.
create or replace function public.quiz_change_team(p_player_id uuid,p_player_token text,p_team text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings;
begin
  select * into s from quiz_private.settings where id for update;
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  if s.phase<>'lobby' or s.position<>0 then return quiz_private.failure('Teams can only be changed before question 1 starts.',409); end if;
  if p_team is null or not(p_team=any(array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P'])) then return quiz_private.failure('Please select exactly one of the seven teams.'); end if;
  update quiz_private.players set team=p_team where id=p_player_id;
  perform quiz_private.publish();
  return public.quiz_me(p_player_id,p_player_token);
end;
$$;
revoke all on function public.quiz_change_team(uuid,text,text) from public;
grant execute on function public.quiz_change_team(uuid,text,text) to anon,authenticated;

create or replace function public.quiz_admin_set_duration(p_admin_token text,p_question_id text,p_duration_seconds numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; bank jsonb;
begin
  select * into s from quiz_private.settings where id for update;
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  select * into q from quiz_private.questions where id=p_question_id;
  if q.id is null then return quiz_private.failure('Please select a valid question.'); end if;
  if q.position<=s.position or q.revealed then return quiz_private.failure('The answer time can only be changed before that question starts.',409); end if;
  if p_duration_seconds is null or p_duration_seconds<>trunc(p_duration_seconds) or p_duration_seconds not between 5 and 600 then return quiz_private.failure('Enter a whole answer time from 5 to 600 seconds.'); end if;
  update quiz_private.questions set body=jsonb_set(body,'{durationSeconds}',to_jsonb(p_duration_seconds::integer)) where id=q.id;
  select jsonb_build_object('title',s.title,'questions',jsonb_agg(body order by position)) into bank from quiz_private.questions;
  -- Preserve host-edited times when setup is reapplied, just like Excel imports.
  update quiz_private.settings set config_hash='admin:'||encode(extensions.digest(bank::text,'sha256'),'hex') where id;
  perform quiz_private.publish(true);
  return quiz_private.admin_snapshot();
end;
$$;
revoke all on function public.quiz_admin_set_duration(text,text,numeric) from public;
grant execute on function public.quiz_admin_set_duration(text,text,numeric) to anon,authenticated;

notify pgrst,'reload schema';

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
    if kind is null or kind not in ('multiple-choice','number','tiebreaker') or (position=13)<>(kind='tiebreaker') then return quiz_private.failure(format('Question %s: use a regular type for 1–12 and Tiebreaker for 13.',position)); end if;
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

DO $demos$
DECLARE s quiz_private.settings; changed boolean := false;
BEGIN
  SELECT * INTO s FROM quiz_private.settings WHERE id FOR UPDATE;
  UPDATE quiz_private.questions SET body=(body-'acceptedAnswers')||'{"type":"multiple-choice","options":["Dasher","Rudolph","Comet","Blitzen"],"correctAnswer":1,"explanation":"Rudolph is the reindeer with the red nose.","category":"Christmas knowledge · Demo"}'::jsonb
    WHERE id='q04' AND position>s.position AND NOT revealed AND body->>'type'='text'
      AND body->>'prompt'='What is the name of the reindeer with the red nose?' AND body->>'correctAnswer'='Rudolph'
      AND NOT EXISTS(SELECT 1 FROM quiz_private.answers a WHERE a.question_id=quiz_private.questions.id);
  changed := changed OR FOUND;
  UPDATE quiz_private.questions SET body=(body-'acceptedAnswers')||'{"type":"multiple-choice","options":["Lent","Epiphany","Advent","Pentecost"],"correctAnswer":2,"explanation":"Advent is the season of preparation for Christmas.","category":"Christmas knowledge · Demo"}'::jsonb
    WHERE id='q09' AND position>s.position AND NOT revealed AND body->>'type'='text'
      AND body->>'prompt'='What is the season leading up to Christmas called?' AND body->>'correctAnswer'='Advent'
      AND NOT EXISTS(SELECT 1 FROM quiz_private.answers a WHERE a.question_id=quiz_private.questions.id);
  changed := changed OR FOUND;
  IF changed THEN
    UPDATE quiz_private.settings SET config_hash='admin:'||encode(extensions.digest((SELECT jsonb_agg(body ORDER BY position)::text FROM quiz_private.questions),'sha256'),'hex') WHERE id;
    PERFORM quiz_private.publish(true);
  END IF;
END $demos$;

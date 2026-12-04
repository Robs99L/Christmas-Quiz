-- Rename the quiz without replacing questions or resetting the session.
do $rename_quiz$
declare
  s quiz_private.settings;
  bank jsonb;
  new_title constant text := 'Merry Quizmas – OPS-PXP Advent Calendar Quiz';
begin
  select * into s from quiz_private.settings where id for update;
  if not found or s.title = new_title then return; end if;
  select jsonb_build_object('title',new_title,'questions',jsonb_agg(body order by position))
    into bank from quiz_private.questions;
  update quiz_private.settings set title=new_title, config_hash=case
    when s.config_hash like 'excel:%' then 'excel:'||encode(extensions.digest(bank::text,'sha256'),'hex')
    when s.config_hash like 'admin:%' then 'admin:'||encode(extensions.digest(bank::text,'sha256'),'hex')
    when s.config_hash='804d93b4ff221233d59b3a9058b69aeb5c6ba642d066b132b5983a7640703627' then 'f4d351cdaf9893ac8561ce83963d309fb4a8cd250153b8d5747e98e4007cbc6b'
    else s.config_hash
  end where id;
  perform quiz_private.publish(true);
end $rename_quiz$;

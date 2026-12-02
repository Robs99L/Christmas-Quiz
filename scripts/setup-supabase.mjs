import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadQuestions } from '../server/questions.mjs';
import { loadEnvironment, projectConfig, management, query, savePublicKey, sqlLiteral } from './supabase-management.mjs';
loadEnvironment();
const { ref } = projectConfig();
const password = process.env.QUIZ_ADMIN_PASSWORD;
if (!password || password.length < 12) throw new Error('Choose QUIZ_ADMIN_PASSWORD with at least 12 characters in .env.local.');
const config = await loadQuestions('questions.json');
const hash = createHash('sha256').update(JSON.stringify(config)).digest('hex');
const project = await management('');
if (project.status !== 'ACTIVE_HEALTHY') throw new Error('Supabase project is not active and healthy.');
await savePublicKey();
const migrationFiles = (await readdir('supabase/migrations')).filter(name => name.endsWith('.sql')).sort();
const migration = (await Promise.all(migrationFiles.map(name => readFile(`supabase/migrations/${name}`, 'utf8')))).join('\n');
const seed = `
do $setup$
declare s quiz_private.settings; v_config jsonb := ${sqlLiteral(JSON.stringify(config))}::jsonb;
begin
  select * into s from quiz_private.settings where id for update;
  if s.config_hash not like 'excel:%' and s.config_hash not like 'admin:%' and s.config_hash<>${sqlLiteral(hash)} then
    if exists(select 1 from quiz_private.players) or s.phase<>'lobby' then
      raise exception 'The question bank changed. Reset the quiz before installing different questions.';
    end if;
    delete from quiz_private.answers where true;
    delete from quiz_private.questions where true;
    insert into quiz_private.questions(id,position,body)
      select value->>'id',ordinality,value from jsonb_array_elements(v_config->'questions') with ordinality;
    update quiz_private.settings set config_hash=${sqlLiteral(hash)},title=v_config->>'title' where id;
  end if;
  if s.password_hash='' or extensions.crypt(${sqlLiteral(password)},s.password_hash) is distinct from s.password_hash then
    update quiz_private.settings set password_hash=extensions.crypt(${sqlLiteral(password)},extensions.gen_salt('bf',10)) where id;
    delete from quiz_private.admin_sessions where true;
  end if;
  perform quiz_private.publish(true);
end $setup$;
`;
await query(`begin;\n${migration}\n${seed}\ncommit;`);
const verification = await query("select (select count(*) from quiz_private.questions) questions, (select count(*) from quiz_private.players) players, (select phase from quiz_private.settings where id) phase, (select count(*) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='quiz_live') realtime_tables;");
console.log(JSON.stringify({ project: ref, name: project.name, result: 'Supabase database installed', verification, publicKeySaved: true }, null, 2));

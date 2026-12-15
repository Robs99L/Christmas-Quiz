// Test import through the Data API: its safe-update checks differ from direct SQL.
// All writes target a temporary clone; production questions and participants stay intact.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { loadEnvironment, projectConfig, query, sqlLiteral } from './supabase-management.mjs';
import { applyCandidateMigration } from './supabase-test-copy.mjs';

loadEnvironment();
const { url, key } = projectConfig();
assert(key, 'A Supabase publishable key is required.');
const config = JSON.parse(await readFile('questions.json', 'utf8'));
config.questions[0].options[0] = 'x'.repeat(500);
const schema = 'quiz_bench_' + randomBytes(6).toString('hex'), prefix = schema + '_';
const token = randomBytes(32).toString('hex');
const fingerprint = table => `(select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,'[]')) from ${table} t)`;
const protectedSql = `select jsonb_build_object('settings',${fingerprint('quiz_private.settings')},'questions',${fingerprint('quiz_private.questions')},'players',${fingerprint('quiz_private.players')},'answers',${fingerprint('quiz_private.answers')},'sessions',${fingerprint('quiz_private.admin_sessions')},'live',${fingerprint('public.quiz_live')}) state`;
const [before] = await query(protectedSql);
let created = false;
async function rpc(name, args) {
  const response = await fetch(`${url}/rest/v1/rpc/${prefix}${name}`, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
  assert(response.ok, `Data API rejected ${name}: HTTP ${response.status}, code ${data.code || 'unknown'}.`);
  return data;
}
try {
  created = true;
  await query(`begin;
    set local check_function_bodies=false;
    create schema ${schema};
    revoke all on schema ${schema} from public,anon,authenticated;
    do $clone$
    declare t record; f record; definition text;
    begin
      for t in select tablename from pg_tables where schemaname='quiz_private' loop
        execute format('create table ${schema}.%I (like quiz_private.%I including all)',t.tablename,t.tablename);
      end loop;
      create table public.${prefix}live (like public.quiz_live including all);
      for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='quiz_private' or (n.nspname='public' and p.proname like 'quiz_%' and p.proname not like 'quiz_bench_%') loop
        definition:=replace(replace(pg_get_functiondef(f.oid),'quiz_private.','${schema}.'),'public.quiz_','public.${prefix}');
        execute definition;
      end loop;
      for f in select p.oid::regprocedure identity,n.nspname schema_name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='${schema}' or (n.nspname='public' and p.proname like '${prefix}%') loop
        execute format('revoke all on function %s from public,anon,authenticated',f.identity);
        if f.schema_name='public' then
          execute format('grant execute on function %s to anon,authenticated',f.identity);
        end if;
      end loop;
    end;
    $clone$;
    insert into ${schema}.settings(id) values(true);
    insert into ${schema}.questions(id,position,body,revealed)
      select q->>'id',position::integer,q,false from jsonb_array_elements(${sqlLiteral(JSON.stringify(config.questions))}::jsonb) with ordinality as rows(q,position);
    insert into ${schema}.players(name,team,token_hash,points)
      values('Import QA','Polarix',${schema}.hash('isolated-player-token'),9);
    insert into ${schema}.admin_sessions(token_hash,expires_at) values(${schema}.hash(${sqlLiteral(token)}),clock_timestamp()+interval '1 hour');
    insert into public.${prefix}live(id) values(true);
    notify pgrst,'reload schema';
    commit;`);
  await applyCandidateMigration(schema, prefix);
  // PostgREST reloads its schema asynchronously.
  for (let attempt = 0; ; attempt++) {
    try { await rpc('admin_state', { p_admin_token: token }); break; }
    catch (error) { if (attempt >= 20) throw error; await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  assert.equal((await rpc('admin_import_questions', { p_admin_token: null, p_config: config })).status, 401);
  const imported = await rpc('admin_import_questions', { p_admin_token: token, p_config: config });
  assert(!imported.error, 'Valid question import was rejected.');
  assert.deepEqual(imported.questions.map(({ revealed, answered, ...question }) => question), config.questions);
  assert.equal(imported.players.length, 1);
  assert.equal(imported.players[0].team, 'Polarix');
  assert.equal(imported.players[0].points, 0);
  const refreshed = await rpc('admin_state', { p_admin_token: token });
  assert.deepEqual(refreshed.questions, imported.questions);
  const invalid = structuredClone(config); invalid.questions[0].options[0] += 'x';
  assert.equal((await rpc('admin_import_questions', { p_admin_token: token, p_config: invalid })).status, 400);
  assert.deepEqual((await rpc('admin_state', { p_admin_token: token })).questions, imported.questions);
} finally {
  if (created) await query(`begin;
    do $cleanup$ declare f record;
    begin
      for f in select p.oid::regprocedure identity from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.proname like '${prefix}%' loop
        execute format('drop function %s cascade',f.identity);
      end loop;
    end;
    $cleanup$;
    drop table if exists public.${prefix}live;
    drop schema if exists ${schema} cascade;
    notify pgrst,'reload schema';
    commit;`);
  const [after] = await query(protectedSql);
  assert.deepEqual(after, before, 'Production quiz changed during isolated verification.');
}
console.log(JSON.stringify({ result: 'PASS', dataApiImport: true, adminListRefreshed: true, playersPreserved: true, hostAuthentication: true, optionLengthBoundary: true, invalidImportAtomic: true, productionQuizUnchanged: true, temporaryObjectsRemoved: true }));

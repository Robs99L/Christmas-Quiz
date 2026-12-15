// Shared disposable copy for end-to-end checks against the actual Supabase Data API.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { loadEnvironment, projectConfig, query, sqlLiteral } from './supabase-management.mjs';

export async function applyCandidateMigration(schema, prefix) {
  if (!process.env.QUIZ_TEST_MIGRATION) return;
  assert(/^quiz_bench_[a-f0-9]{12}$/.test(schema) && prefix === schema + '_');
  const migrations = process.env.QUIZ_TEST_MIGRATION.split(',');
  assert(migrations.every(path => /^supabase\/migrations\/\d+_[a-z_]+\.sql$/.test(path)), 'Use workspace migrations for isolated QA.');
  const sql = (await Promise.all(migrations.map(path => readFile(path, 'utf8')))).join('\n').replaceAll('quiz_private.', schema + '.').replaceAll('public.quiz_', 'public.' + prefix);
  await query(`begin;\n${sql}\ncommit;`);
}

export async function createSupabaseTestCopy() {
  loadEnvironment();
  const project = projectConfig();
  assert(project.key, 'The public Supabase key is required.');
  // Copy structure and RPC code only. Private questions, participant rows,
  // answers, host passwords and sessions never become test fixtures.
  const fixture = JSON.parse(await readFile('questions.json', 'utf8'));
  const password = randomBytes(24).toString('base64url');
  const schema = 'quiz_bench_' + randomBytes(6).toString('hex'), prefix = schema + '_';
  const token = randomBytes(32).toString('hex');
  const fingerprint = table => `(select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,'[]')) from ${table} t)`;
  const protectedSql = `select jsonb_build_object('settings',${fingerprint('quiz_private.settings')},'questions',${fingerprint('quiz_private.questions')},'players',${fingerprint('quiz_private.players')},'answers',${fingerprint('quiz_private.answers')},'sessions',${fingerprint('quiz_private.admin_sessions')},'live',${fingerprint('public.quiz_live')}) state`;
  const [before] = await query(protectedSql);
  const context = {
    ...project, schema, prefix, token, password,
    async rpc(name, args = {}, expectedStatus) {
      const response = await fetch(`${project.url}/rest/v1/rpc/${prefix}${name}`, {
        method: 'POST', headers: { apikey: project.key, 'Content-Type': 'application/json' },
        body: JSON.stringify(args), signal: AbortSignal.timeout(40000),
      });
      const data = await response.json();
      assert(response.ok, `Data API ${name}: HTTP ${response.status}, code ${data.code || 'unknown'}.`);
      if (expectedStatus) assert.equal(data.status, expectedStatus, `${name}: expected rejection.`);
      else assert(!data.error, `${name}: operation rejected.`);
      return data;
    },
    async cleanup() {
      const cleanupSql = `begin;
        do $drop$ declare f record;
        begin
          for f in select p.oid::regprocedure identity from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='public' and p.proname like '${prefix}%' loop
            execute format('drop function %s cascade',f.identity);
          end loop;
        end; $drop$;
        drop table if exists public.${prefix}live;
        drop schema if exists ${schema} cascade;
        notify pgrst,'reload schema';
        commit;`;
      for (let attempt = 0; ; attempt++) {
        try { await query(cleanupSql); break; }
        catch (error) {
          // Dropping this specific disposable copy is idempotent, so a lost
          // management response can safely be retried without touching the quiz.
          if (attempt >= 2 || !['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET'].includes(error.cause?.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      let after;
      for (let attempt = 0; ; attempt++) {
        try { [after] = await query(protectedSql); break; }
        catch (error) {
          if (attempt >= 2 || !['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET'].includes(error.cause?.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      assert.deepEqual(after, before, 'Production quiz changed during isolated verification.');
    },
  };
  try {
    await query(`begin;
      set local check_function_bodies=false;
      create schema ${schema};
      revoke all on schema ${schema} from public,anon,authenticated;
      do $clone$ declare t record; f record; definition text;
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
          if f.schema_name='public' then execute format('grant execute on function %s to anon,authenticated',f.identity); end if;
        end loop;
      end; $clone$;
      insert into ${schema}.settings(id,title,password_hash)
        values(true,${sqlLiteral(fixture.title)},extensions.crypt(${sqlLiteral(password)},extensions.gen_salt('bf',10)));
      insert into ${schema}.questions(id,position,body,revealed)
        select q->>'id',position::integer,q,false from jsonb_array_elements(${sqlLiteral(JSON.stringify(fixture.questions))}::jsonb) with ordinality as rows(q,position);
      insert into ${schema}.admin_sessions(token_hash,expires_at) values(${schema}.hash(${sqlLiteral(token)}),clock_timestamp()+interval '1 hour');
      insert into public.${prefix}live(id) values(true);
      alter table public.${prefix}live enable row level security;
      create policy read_live on public.${prefix}live for select to anon,authenticated using(id);
      revoke all on public.${prefix}live from public,anon,authenticated;
      grant select on public.${prefix}live to anon,authenticated;
      alter publication supabase_realtime add table public.${prefix}live;
      select ${schema}.publish(true);
      notify pgrst,'reload schema';
      commit;`);
    await applyCandidateMigration(schema, prefix);
    for (let attempt = 0; ; attempt++) {
      try { await context.rpc('state'); break; }
      catch (error) { if (attempt >= 25) throw error; await new Promise(resolve => setTimeout(resolve, 400)); }
    }
    const [{title}] = await query(`select title from ${schema}.settings where id`);
    const rows = await query(`select body from ${schema}.questions order by position`);
    context.config = { title, questions: rows.map(row => row.body) };
    return context;
  } catch (error) { await context.cleanup(); throw error; }
}

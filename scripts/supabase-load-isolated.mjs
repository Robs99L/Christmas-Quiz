import { TEAMS } from '../public/teams.js';
// Exercise the current quiz RPCs on the real compute instance using temporary,
// isolated tables/functions. Never reset or seed the production quiz tables.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import https from 'node:https';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { loadEnvironment, projectConfig, query, sqlLiteral } from './supabase-management.mjs';
import { applyCandidateMigration } from './supabase-test-copy.mjs';
loadEnvironment();
const { url, key, ref } = projectConfig();
assert(key, 'The public Supabase key is required.');
const sizes = (process.argv[2] || '300,600').split(',').map(Number);
assert(sizes.every(n => Number.isInteger(n) && n >= 1 && n <= 1000), 'Use test sizes from 1 to 1000.');
const reportPath = process.argv[3] || 'qa/supabase-nano-load-report.json';
assert(/^qa\/[a-zA-Z0-9_-]+\.json$/.test(reportPath), 'Save the load report as a JSON file directly inside qa/.');
const suffix = randomBytes(6).toString('hex');
const schema = `quiz_bench_${suffix}`, prefix = `${schema}_`, liveTable = `${prefix}live`;
assert(/^quiz_bench_[a-f0-9]{12}$/.test(schema));
const adminToken = randomBytes(32).toString('hex');
const teams = TEAMS;
const fixture = JSON.parse(await readFile('questions.json', 'utf8'));
const metrics = [], errors = [], observers = [], outcomes = [], retryRecoveries = [];
const connections = Number(process.env.QUIZ_TEST_HTTP_CONNECTIONS || 600);
assert(Number.isInteger(connections) && connections >= 1 && connections <= 600, 'Use 1 to 600 test HTTP connections.');
const rpcRetries = Number(process.env.QUIZ_TEST_RPC_RETRIES || 0);
assert(Number.isInteger(rpcRetries) && rpcRetries >= 0 && rpcRetries <= 2, 'Use 0 to 2 RPC retries, matching the current phone transport.');
const httpTransport = process.env.QUIZ_TEST_HTTP_TRANSPORT || 'https';
assert(['https', 'fetch'].includes(httpTransport), 'Use https or fetch for the load-test HTTP transport.');
const monitorDatabase = process.env.QUIZ_TEST_DATABASE_METRICS === '1';
const databaseSamples = [], databaseSampleErrors = [];
let databaseTimer, databaseSampling;
const httpAgent = new https.Agent({ keepAlive: true, maxSockets: connections, maxFreeSockets: connections });
let installed = false, stopPolls = false, phase = 'setup', protectedBefore;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const fingerprint = table => `(select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,'[]')) from ${table} t)`;
const protectedSql = `select jsonb_build_object('settings',${fingerprint('quiz_private.settings')},'questions',${fingerprint('quiz_private.questions')},'players',${fingerprint('quiz_private.players')},'answers',${fingerprint('quiz_private.answers')},'sessions',${fingerprint('quiz_private.admin_sessions')},'live',${fingerprint('public.quiz_live')}) state`;
const report = { testedAt: new Date().toISOString(), project: ref, computeReportedByUser: null, computeSizeVerified: false, isolation: 'temporary schema and cloned current RPCs on the same project', candidateMigration: process.env.QUIZ_TEST_MIGRATION || null, testDeadlineSeconds: 600, transport: { httpTransport, keepAlive: true, maxConnections: httpTransport === 'https' ? connections : null, rpcRetries, retryDelayMs: [250,500], playerPollDelayMs: [1350,1650] }, scenarios: outcomes, limitations: ['One test machine and public IP; event mobile networks are not simulated.', 'Short load test, not an endurance test or an unlimited-capacity guarantee.', 'The current compute size is not independently verified.'] };
if (rpcRetries) report.limitations.push('RPCs use the current phone retry policy. Request errors include failed attempts; operation failures and latency include all retries. Browser fetch and saved-answer read recovery are not simulated.');
if (httpTransport === 'https' && connections < Math.max(...sizes)) report.limitations.push('HTTP requests queue in the test client; this run does not verify simultaneous HTTP connections from every player.');
if (httpTransport === 'fetch') report.limitations.push('Node fetch uses its default connection pool; browser HTTP/2 and the full browser application are not simulated.');
if (monitorDatabase) report.databaseMonitoring = { samples: databaseSamples, errors: databaseSampleErrors, limitations: ['Counts cover all database client backends, not just the test.', 'CPU and memory utilization are not measured.'] };
const progress = (step, detail = {}) => console.log(JSON.stringify({ step, ...detail }));
function errorSummary(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify(row);
    if (!groups.has(key)) groups.set(key, { ...row, count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()];
}
function httpRequest(path, data, timeout) {
  if (httpTransport === 'fetch') return fetch(`${url}/rest/v1/${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(timeout),
  }).then(async response => ({ status: response.status, payload: await response.json() }));
  return new Promise((resolve, reject) => {
    const body = data === undefined ? null : JSON.stringify(data);
    const req = https.request(`${url}/rest/v1/${path}`, {
      method: body === null ? 'GET' : 'POST', agent: httpAgent,
      headers: { apikey: key, 'Content-Type': 'application/json', ...(body === null ? {} : { 'Content-Length': Buffer.byteLength(body) }) },
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        try { resolve({ status: response.statusCode, payload: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => req.destroy(Object.assign(Error('Request timeout'), { code: 'BENCH_TIMEOUT' })), timeout);
    req.on('error', reject); req.on('close', () => clearTimeout(timer));
    if (body !== null) req.write(body);
    req.end();
  });
}
async function request(path, { data, kind = 'control', timeout = 30000, record = true, retry = false } = {}) {
  const started = performance.now();
  let ok = false;
  try {
    const retries = retry ? rpcRetries : 0;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let status = 0, payload;
      try {
        const response = await httpRequest(path, data, timeout);
        status = response.status; payload = response.payload;
        if (status < 200 || status >= 300 || payload?.error) throw Error('Request rejected');
        ok = true;
        if (record && attempt) retryRecoveries.push({ phase, kind, failedAttempts: attempt });
        return payload;
      } catch (error) {
        if (record) errors.push({ phase, kind, status, applicationStatus: payload?.status || null, code: payload?.code || error.cause?.code || error.code || error.name, message: String(payload?.message || payload?.error || 'Request failed').replaceAll(adminToken, '[redacted]').replaceAll(key, '[redacted]').replace(/\b[a-f0-9]{64}\b/g, '[redacted]').slice(0, 180) });
        // The application retries network/HTTP 5xx failures, but never a
        // database validation rejection or a stale-answer revision.
        if (attempt < retries && (status === 0 || status >= 500)) await pause(250 * (attempt + 1));
        else return null;
      }
    }
    return null;
  } finally {
    if (record) metrics.push({ phase, kind, ms: performance.now() - started, ok });
  }
}
const rpc = (name, data = {}, options = {}) => request(`rpc/${prefix}${name}`, { retry: ['join', 'answer', 'state', 'player_state'].includes(name), ...options, data });
async function action(name, payload = {}) {
  const state = await rpc('admin_action', { p_admin_token: adminToken, p_action: name, p_payload: payload });
  assert(state && !state.error, `Isolated host action failed: ${name}.`);
  return state;
}
const playerArgs = player => ({ p_player_id: player.id, p_player_token: player.token });
async function sampleDatabase() {
  const sql = `select
    (select setting::integer from pg_settings where name='max_connections') as "maxConnections",
    count(*)::integer as "clientConnections",
    count(*) filter(where state='active')::integer as "activeClientConnections",
    count(*) filter(where wait_event_type='Lock')::integer as "clientsWaitingOnLocks"
    from pg_stat_activity where backend_type='client backend' and pid<>pg_backend_pid()`;
  const sampledAt = new Date().toISOString(), sampledPhase = phase;
  try {
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql }), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) { databaseSampleErrors.push({ sampledAt, phase: sampledPhase, httpStatus: response.status }); return; }
    const [sample] = await response.json();
    databaseSamples.push({ sampledAt, phase: sampledPhase, ...sample });
  } catch (error) {
    databaseSampleErrors.push({ sampledAt, phase: sampledPhase, code: error.cause?.code || error.code || error.name });
  }
}
async function startDatabaseMonitoring() {
  if (!monitorDatabase) return;
  await sampleDatabase();
  databaseTimer = setInterval(() => {
    if (!databaseSampling) databaseSampling = sampleDatabase().finally(() => { databaseSampling = null; });
  }, 3000);
}
function summary(rows) {
  const times = rows.map(row => row.ms).sort((a, b) => a - b);
  const percentile = p => Math.round(times[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)] || 0);
  return { requests: rows.length, failures: rows.filter(row => !row.ok).length, p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99), maxMs: percentile(1) };
}
async function waitFor(condition, timeout = 15000) {
  const deadline = performance.now() + timeout;
  while (!condition() && performance.now() < deadline) await pause(100);
  return condition();
}
async function install() {
  [protectedBefore] = await query(protectedSql);
  installed = true;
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
      create table public.${liveTable} (like public.quiz_live including all);
      for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='quiz_private' or (n.nspname='public' and p.proname like 'quiz_%' and p.proname not like 'quiz_bench_%') loop
        definition:=replace(replace(pg_get_functiondef(f.oid),'quiz_private.','${schema}.'),'public.quiz_','public.${prefix}');
        execute definition;
      end loop;
      for f in select p.oid::regprocedure identity from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='${schema}' or (n.nspname='public' and p.proname like '${prefix}%') loop
        execute format('revoke all on function %s from public,anon,authenticated',f.identity);
      end loop;
      for f in select p.oid::regprocedure identity from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.proname like '${prefix}%' loop
        execute format('grant execute on function %s to anon,authenticated',f.identity);
      end loop;
    end;
    $clone$;
    revoke all on all tables in schema ${schema} from public,anon,authenticated;
    insert into ${schema}.settings(id) values(true);
    insert into ${schema}.questions(id,position,body,revealed)
      select q->>'id',position::integer,jsonb_set(q,'{durationSeconds}','600'::jsonb),false
      from jsonb_array_elements(${sqlLiteral(JSON.stringify(fixture.questions))}::jsonb) with ordinality as rows(q,position);
    insert into ${schema}.admin_sessions(token_hash,expires_at) values(${schema}.hash(${sqlLiteral(adminToken)}),clock_timestamp()+interval '1 hour');
    insert into public.${liveTable}(id) values(true);
    alter table public.${liveTable} enable row level security;
    create policy read_live on public.${liveTable} for select to anon,authenticated using(id);
    revoke all on public.${liveTable} from public,anon,authenticated;
    grant select on public.${liveTable} to anon,authenticated;
    alter publication supabase_realtime add table public.${liveTable};
    select ${schema}.publish(true);
    notify pgrst,'reload schema';
    commit;`);
  await applyCandidateMigration(schema, prefix);
  let reachable = false;
  for (let i = 0; i < 30; i++) {
    if (await rpc('state', {}, { record: false })) { reachable = true; break; }
    await pause(500);
  }
  assert(reachable, 'Isolated Data API did not become available.');
  progress('isolated-rpcs-ready');
}
async function startObservers() {
  for (let i = 0; i < 2; i++) {
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const observer = { client, subscribed: false, events: 0, revision: null, timer: null, pending: false, lastState: null };
    const sync = async () => {
      if (observer.pending) return;
      observer.pending = true;
      try { observer.lastState = await rpc('state', {}, { kind: 'screen-state' }); }
      finally { observer.pending = false; }
    };
    observer.channel = client.channel(`${schema}-screen-${i}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: liveTable, filter: 'id=eq.true' }, payload => {
        observer.events++; observer.revision = payload.new.control_revision;
        clearTimeout(observer.timer); observer.timer = setTimeout(sync, 80);
      }).subscribe(status => { observer.subscribed = status === 'SUBSCRIBED'; });
    // Mirror host screens: cheap live counts every second during a question.
    observer.interval = setInterval(() => { if (observer.lastState?.phase === 'question' || !observer.subscribed) sync(); }, 1000);
    observer.fallbackInterval = setInterval(sync, 5000);
    observers.push(observer);
  }
  assert(await waitFor(() => observers.every(observer => observer.subscribed), 15000), 'Realtime observers did not subscribe.');
  progress('two-realtime-screens-connected');
}
async function pollingPlayer(player, observations) {
  await pause(Math.random() * 1000);
  let revision = null;
  while (!stopPolls) {
    const row = await request(`${liveTable}?id=eq.true&select=control_revision`, { kind: 'player-poll', timeout: 15000 });
    if (row?.[0] && row[0].control_revision !== revision) {
      const result = await rpc('player_state', playerArgs(player), { kind: 'player-state' });
      const state = result?.state;
      if (state) {
        // A failed refresh must be retried on the next poll even when the
        // control revision stays unchanged, just like the real transport.
        revision = row[0].control_revision;
        observations.set(player.id, { question: state.questionNumber, phase: state.phase, seenAt: performance.now() });
      }
    }
    if (!stopPolls) await pause(1350 + Math.random() * 300);
  }
}
async function answerWave(players, question, revision, name) {
  const before = metrics.length, started = performance.now();
  const isEstimate = ['number', 'tiebreaker'].includes(question.type);
  const values = players.map((_, i) => isEstimate ? question.correctAnswer + (revision ? 0 : i) : revision ? question.correctAnswer : (question.correctAnswer + 1) % question.options.length);
  const saved = await Promise.all(players.map((player, i) => rpc('answer', { ...playerArgs(player), p_question_id: question.id, p_value: values[i], p_expected_revision: revision }, { kind: name, timeout: 45000 })));
  const elapsedMs = Math.round(performance.now() - started);
  const stats = summary(metrics.slice(before).filter(row => row.kind === name));
  const accepted = saved.filter(Boolean).length;
  progress('answer-acknowledgements', { players: players.length, wave: name, elapsedMs, ...stats, accepted });
  // A lost acknowledgement does not prove the answer was lost. Independently
  // inspect only this disposable copy, including unsuccessful answer waves.
  const expected = players.map((player, i) => ({ id: player.id, value: values[i] }));
  const storageSql = `select count(*)::integer as "storedAnswers",
    count(*) filter(where a.value=e.row->'value')::integer as "expectedValuesStored"
    from ${schema}.answers a join jsonb_array_elements(${sqlLiteral(JSON.stringify(expected))}::jsonb) as e(row)
      on a.player_id=(e.row->>'id')::uuid
    where a.question_id=${sqlLiteral(question.id)}`;
  let stored = { storedAnswers: null, expectedValuesStored: null };
  for (let attempt = 0; attempt < 3; attempt++) {
    try { [stored] = await query(storageSql); break; }
    catch (error) {
      // This read is idempotent. A management-connection failure must neither
      // erase completed answer metrics nor imply that answers were lost.
      if (attempt < 2) await pause(500 * (attempt + 1));
      else stored.storageInspectionError = { code: error.cause?.code || error.code || error.name, httpStatus: Number(error.message?.match(/^Supabase Management API: HTTP (\d+)/)?.[1]) || null };
    }
  }
  progress('answer-wave', { players: players.length, wave: name, elapsedMs, ...stats, ...stored });
  return { name, elapsedMs, ...stats, accepted, ...stored, values, storageSql };
}
async function scenario(size) {
  phase = `${size}-players`;
  await action('reset', { confirm: 'RESET' });
  const startMetric = metrics.length, startError = errors.length, registrationStarted = performance.now(), players = new Array(size);
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < size) {
      const i = next++;
      const player = await rpc('join', { p_name: `Load ${i + 1}`, p_team: teams[i % teams.length], p_join_token: randomBytes(32).toString('hex') }, { kind: 'registration' });
      assert(player?.id, 'Isolated registration failed.'); players[i] = player;
    }
  }));
  const registrationMs = Math.round(performance.now() - registrationStarted);
  progress('registered', { players: size, elapsedMs: registrationMs });
  const observations = new Map();
  stopPolls = false;
  const polling = players.map(player => pollingPlayer(player, observations));
  const result = { players: size, registrationMs, waves: [], functionallyPassed: false, interactiveTargetsMet: false };
  const publicWave = ({ values, storageSql, ...wave }) => wave;
  let waves = [];
  outcomes.push(result);
  try {
    assert(await waitFor(() => observations.size === size, 30000), 'Not every virtual phone obtained the initial state.');
    await pause(8000);
    const started = performance.now(), current = await action('next'), question = current.question;
    const allSawRound = await waitFor(() => [...observations.values()].filter(row => row.question === 1).length === size, 30000);
    const delays = [...observations.values()].filter(row => row.question === 1).map(row => ({ ms: row.seenAt - started, ok: true }));
    const roundPropagation = { ...summary(delays), allPlayersSawRound: allSawRound };
    result.roundPropagation = roundPropagation;
    progress('round-delivered', { players: size, ...roundPropagation });
    waves = [await answerWave(players, question, 0, 'first-answer')];
    result.waves = waves.map(publicWave);
    if (waves[0].accepted < size) {
      progress('scenario-complete', { players: size, functionallyPassed: false, stoppingAfterIncompleteAnswerWave: true });
      return result;
    }
    await pause(1000);
    waves.push(await answerWave(players, question, 1, 'corrected-answer'));
    result.waves = waves.map(publicWave);
    if (waves[1].accepted < size) { progress('stopping-after-incomplete-correction-wave', { players: size }); return result; }
    result.screenAnswerCountsUpdated = await waitFor(() => observers.every(observer => observer.lastState?.questionNumber === 1 && observer.lastState?.answerCount === size), 10000);
    assert(result.screenAnswerCountsUpdated, 'Host screens did not receive live answer counts.');
    await action('lock');
    const revealStarted = performance.now(), revealed = await action('reveal');
    const revealMs = Math.round(performance.now() - revealStarted);
    const expectedPoints = question.type === 'multiple-choice' ? 3 : 5;
    const firstRoundCorrect = revealed.answerCount === size && revealed.players.every(player => player.points === expectedPoints);
    const seenReveal = await waitFor(() => [...observations.values()].filter(row => row.phase === 'reveal').length === size, 30000);
    await pause(1000);
    // Uploaded banks may place their first estimate later than question 2.
    // Exercise that actual estimate instead of silently skipping estimate load.
    let second = await action('next');
    while (second.question.type !== 'number' && second.questionNumber < 12) {
      await action('lock'); await action('reveal'); second = await action('next');
    }
    if (second.question.type === 'number') {
      assert(await waitFor(() => [...observations.values()].filter(row => row.question === second.questionNumber).length === size, 30000), 'Not every virtual phone received the estimate.');
      waves.push(await answerWave(players, second.question, 0, 'estimate-answer'));
      result.waves = waves.map(publicWave);
      await action('lock');
      const estimates = await action('reveal');
      const allRanked = estimates.answerCount === size && estimates.estimateResults.slice(0, 5).map(row => row.points).join(',') === '5,4,3,2,1';
      assert(allRanked, 'Estimate scoring did not retain all answers and correct top-five points.');
    }
    const scenarioMetrics = metrics.slice(startMetric), scenarioErrors = errors.slice(startError);
    const polls = summary(scenarioMetrics.filter(row => row.kind === 'player-poll'));
    const functionallyPassed = waves.every(wave => wave.accepted === size && wave.failures === 0 && wave.expectedValuesStored === size) && firstRoundCorrect && seenReveal && allSawRound;
    const interactiveTargetsMet = roundPropagation.p95Ms <= 3000 && waves.every(wave => wave.p95Ms <= 5000 && wave.elapsedMs <= 10000) && polls.p95Ms <= 2000;
    Object.assign(result, { registration: summary(scenarioMetrics.filter(row => row.kind === 'registration')), revealMs, allLatestAnswersScoredCorrectly: firstRoundCorrect, allPlayersSawReveal: seenReveal, polling: polls, errors: errorSummary(scenarioErrors), functionallyPassed, interactiveTargetsMet });
    progress('scenario-complete', { players: size, functionallyPassed, interactiveTargetsMet, errors: scenarioErrors.length });
  } finally {
    stopPolls = true; await Promise.allSettled(polling);
    // Retry unavailable storage inspections after the simulated phones have
    // stopped polling. Preserve acknowledgement failures even if rows exist.
    for (let i = 0; i < waves.length; i++) {
      if (waves[i].expectedValuesStored !== null) continue;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const [stored] = await query(waves[i].storageSql);
          Object.assign(waves[i], stored); delete waves[i].storageInspectionError;
          result.waves[i] = { ...publicWave(waves[i]), storageVerifiedAfterPollingStopped: true };
          progress('storage-after-polling', { players: size, wave: waves[i].name, ...stored });
          break;
        } catch { if (attempt === 0) await pause(1000); }
      }
    }
    if (result.allLatestAnswersScoredCorrectly && result.allPlayersSawReveal && result.roundPropagation?.allPlayersSawRound) {
      result.functionallyPassed = result.waves.every(wave => wave.accepted === size && wave.failures === 0 && wave.expectedValuesStored === size);
    }
    result.polling = summary(metrics.slice(startMetric).filter(row => row.kind === 'player-poll'));
    result.errors = errorSummary(errors.slice(startError));
  }
  return result;
}
async function cleanup() {
  stopPolls = true;
  clearInterval(databaseTimer); await databaseSampling;
  for (const observer of observers) {
    clearTimeout(observer.timer); clearInterval(observer.interval);
    clearInterval(observer.fallbackInterval);
    await observer.client.removeAllChannels();
  }
  if (installed) {
    await query(`begin;
      do $drop$ declare f record;
      begin
        for f in select p.oid::regprocedure identity from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname like '${prefix}%' loop
          execute format('drop function if exists %s cascade',f.identity);
        end loop;
      end;
      $drop$;
      drop table if exists public.${liveTable};
      drop schema if exists ${schema} cascade;
      notify pgrst,'reload schema';
      commit;`);
    const [after] = await query(protectedSql);
    assert.deepEqual(after, protectedBefore, 'Production quiz state changed during the test.');
    report.temporaryObjectsRemoved = true; report.productionQuizUnchanged = true;
  }
  httpAgent.destroy();
}
let failure;
try {
  await install(); await startDatabaseMonitoring(); await startObservers();
  for (const size of sizes) {
    const result = await scenario(size);
    if (!result.functionallyPassed) { progress('stopping-after-functional-failure'); break; }
    await pause(2000);
  }
  report.realtime = { connectedScreens: observers.filter(observer => observer.subscribed).length, eventsReceived: observers.map(observer => observer.events) };
} catch (error) {
  failure = error;
  // Do not echo remote payloads or dynamically constructed SQL/credentials.
  report.failure = error instanceof assert.AssertionError ? String(error.message).slice(0, 180) : 'Load test could not complete.';
} finally {
  await cleanup();
  report.result = failure ? 'INCOMPLETE' : outcomes.every(outcome => outcome.functionallyPassed) ? 'PASS' : 'FAIL';
  report.requestErrors = errorSummary(errors);
  report.retryRecoveries = errorSummary(retryRecoveries);
  report.interactiveTargets = { questionVisibleP95Ms: 3000, answerP95Ms: 5000, answerWaveMs: 10000, pollingP95Ms: 2000 };
  await mkdir('qa', { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  progress('load-report', { result: report.result, scenarios: outcomes.map(outcome => ({ players: outcome.players, functionallyPassed: outcome.functionallyPassed, interactiveTargetsMet: outcome.interactiveTargetsMet, waves: outcome.waves, polling: outcome.polling })), errorCounts: report.requestErrors, temporaryObjectsRemoved: report.temporaryObjectsRemoved, productionQuizUnchanged: report.productionQuizUnchanged });
}
if (failure || report.result !== 'PASS') process.exitCode = 1;

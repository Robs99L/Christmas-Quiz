// Integration checks against the configured remote database. Refuses a live quiz.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { loadEnvironment, projectConfig, query } from './supabase-management.mjs';
loadEnvironment();
const config = await loadQuestions('questions.json');
const { url, key, ref } = projectConfig();
if (!key) throw new Error('Run setup:supabase first.');
const headers = { apikey: key, 'Content-Type': 'application/json' };
const prefix = `QA ${Date.now()} `;
let adminToken, ownedSession, touched = false;
const cases = [], timings = {};
async function rpc(name, args = {}, expectedError = null) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(45_000) });
  const result = await response.json();
  assert.ok(response.ok, `${name}: HTTP ${response.status}: ${result.message || result.error || ''}`);
  if (expectedError !== null) { assert.equal(result.status, expectedError, `${name}: expected error ${expectedError}`); assert.ok(result.error); }
  else assert.ok(!result.error, `${name}: ${result.error}`);
  return result;
}
const state = () => rpc('quiz_state');
const admin = () => rpc('quiz_admin_state', { p_admin_token: adminToken });
const action = (p_action, p_payload = {}, error = null) => rpc('quiz_admin_action', { p_admin_token: adminToken, p_action, p_payload }, error);
const playerArgs = p => ({ p_player_id: p.id, p_player_token: p.token });
const me = (p, error = null) => rpc('quiz_me', playerArgs(p), error);
const answer = (p, q, value, error = null, expectedRevision = 0) => rpc('quiz_answer', { ...playerArgs(p), p_question_id: q, p_value: value, p_expected_revision: expectedRevision }, error);
async function join(i, team = TEAMS[i % TEAMS.length]) {
  return rpc('quiz_join', { p_name: prefix + i, p_team: team, p_join_token: randomBytes(32).toString('hex') });
}
try {
  const initial = await state();
  assert.equal(initial.phase, 'lobby', 'Refusing to test an active quiz.');
  assert.equal(initial.playerCount, 0, 'Refusing to remove registered players.');
  ownedSession = initial.sessionId;
  await rpc('quiz_admin_state', { p_admin_token: 'forged' }, 401);
  await rpc('quiz_admin_login', { p_password: 'invalid-test-password' }, 401);
  adminToken = (await rpc('quiz_admin_login', { p_password: process.env.QUIZ_ADMIN_PASSWORD })).token;
  const protectedRead = await fetch(`${url}/rest/v1/questions?select=*`, { headers });
  assert.ok([401, 403, 404].includes(protectedRead.status), 'Questions table exposed.');
  const privateRead = await fetch(`${url}/rest/v1/players?select=*`, { headers: { ...headers, 'Accept-Profile': 'quiz_private' } });
  assert.ok([401, 403, 404, 406].includes(privateRead.status), 'Private schema exposed.');
  const forbiddenWrite = await fetch(`${url}/rest/v1/quiz_live?id=eq.true`, { method: 'PATCH', headers, body: JSON.stringify({ snapshot: { fake: true } }) });
  assert.ok([401, 403].includes(forbiddenWrite.status), 'Public live-state writes allowed.');
  cases.push('anonymous writes and private reads blocked; password required');

  const players = [];
  for (let i = 0; i < TEAMS.length + 1; i++) { players.push(await join(i)); touched = true; }
  const joinToken = randomBytes(32).toString('hex');
  const registration = { p_name: prefix + 'retry', p_team: TEAMS[0], p_join_token: joinToken };
  const retry = await rpc('quiz_join', registration); players.push(retry);
  assert.equal((await rpc('quiz_join', registration)).id, retry.id);
  assert.equal((await state()).playerCount, TEAMS.length + 2);
  await me({ ...players[0], token: 'forged' }, 401);
  assert.equal((await me(players[0])).id, players[0].id);
  cases.push('registration retries deduplicate; player tokens and reconnect verified');

  await action('next');
  const q1 = (await state()).question;
  assert.equal(q1.correctAnswer, undefined); assert.equal(q1.explanation, undefined);
  await answer(players[0], q1.id, config.questions[0].correctAnswer);
  await answer(players[0], q1.id, config.questions[0].correctAnswer);
  await answer(players[0], q1.id, 0, null, 1);
  await answer(players[0], q1.id, config.questions[0].correctAnswer, null, 2);
  await answer(players[0], q1.id, 0, 409);
  assert.equal((await me(players[0])).points, 0);
  await action('lock');
  await answer(players[1], q1.id, 1, 409);
  await answer(players[0], q1.id, config.questions[0].correctAnswer);
  await action('reveal'); await action('reveal');
  assert.equal((await me(players[0])).points, 3);
  assert.equal((await state()).question.correctAnswer, config.questions[0].correctAnswer);
  cases.push('answer corrections until locking; stale retry protection; reveal scores latest answer once; solutions concealed');

  await action('next');
  const estimate = config.questions[1];
  const values = [0, 0, -1, 1, -2, 2, -3].map(d => estimate.correctAnswer + d);
  await Promise.all(values.map((value, i) => answer(players[i], estimate.id, value)));
  await answer(players[TEAMS.length], estimate.id, 'not a number', 400);
  await action('lock'); await action('reveal');
  const results = (await state()).estimateResults;
  assert.deepEqual(results.map(r => r.rank), [1, 1, 3, 3, 5, 5, 7]);
  assert.deepEqual(results.map(r => r.points), [5, 5, 3, 3, 1, 1, 0]);
  assert.equal((await me(players[0])).points, 8);
  const team = (await state()).teams.find(t => t.name === TEAMS[0]);
  assert.equal(team.count, 3); assert.equal(team.total, 8); assert.ok(Math.abs(team.average - 8 / 3) < 1e-12);
  cases.push('estimate ties on both sides; rank-five ties; team denominator includes non-answering members');

  await action('next');
  await query("update quiz_private.settings set deadline=clock_timestamp()-interval '1 second' where id;");
  await answer(players[0], config.questions[2].id, 1, 409);
  assert.equal((await state()).phase, 'locked');
  await action('reveal');
  cases.push('database deadline rejects late answers independently of client clocks');

  await action('next');
  const choice = config.questions[3];
  await answer(players[0], choice.id, choice.correctAnswer);
  await answer(players[1], choice.id, (choice.correctAnswer + 1) % choice.options.length);
  await answer(players[2], choice.id, (choice.correctAnswer + 1) % choice.options.length);
  await action('lock'); await action('reveal');
  assert.equal((await me(players[0])).points, 11);
  assert.equal((await me(players[1])).points, 5);
  assert.equal((await me(players[2])).points, 3);
  cases.push('multiple-choice correct and incorrect answers are scored without manual review');
  for (let i = 5; i <= 12; i++) { await action('next'); await action('lock'); await action('reveal'); }
  await action('ranking');
  await action('tiebreaker', {}, 409);
  // Owned QA session: make Polarix's three-player average equal Procurement's 5.
  await query("update quiz_private.players set points=4 where id='" + players[TEAMS.length].id + "'::uuid;");
  await action('tiebreaker');
  assert.deepEqual(new Set((await admin()).finalists), new Set([players[0].id, players[TEAMS.length].id, retry.id, players[1].id]));
  const final = config.questions[12];
  await answer(players[2], final.id, final.correctAnswer, 403);
  await answer(players[0], final.id, final.correctAnswer - 2);
  await answer(players[1], final.id, final.correctAnswer + 2);
  await action('lock'); await action('reveal'); await action('ranking');
  assert.equal((await me(players[0])).result.rank, 1);
  assert.equal((await me(players[1])).result.rank, 1);
  assert.equal((await me(players[0])).points, 11);
  assert.equal((await me(players[1])).points, 5);
  cases.push('all 12 questions; all tied leading-team members qualify; other teams excluded; tied finalists share rank; regular points unchanged');
  await action('reset', { confirm: 'RESET' });
  touched = false; ownedSession = (await state()).sessionId;
  await me(players[0], 401);
  cases.push('reset removes old identities and creates a new session');

  if (process.argv.includes('--load')) {
    const started = Date.now();
    const loadPlayers = new Array(300);
    let next = 0;
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (next < 300) { const i = next++; loadPlayers[i] = await join(i); touched = true; }
    }));
    timings.registration300Ms = Date.now() - started;
    assert.equal((await state()).playerCount, 300);
    await join(300);
    assert.equal((await state()).playerCount, 301);
    await action('next'); await action('lock'); await action('reveal'); await action('next');
    const answerStarted = Date.now();
    await Promise.all(loadPlayers.map((p, i) => answer(p, estimate.id, estimate.correctAnswer + i)));
    timings.concurrentAnswers300Ms = Date.now() - answerStarted;
    assert.equal((await state()).answerCount, 300);
    await action('lock'); await action('reveal');
    assert.deepEqual((await state()).estimateResults.slice(0, 5).map(r => r.points), [5, 4, 3, 2, 1]);
    const totals = (await admin()).players.reduce((sum, p) => sum + p.points, 0);
    assert.equal(totals, 15);
    cases.push('301 registrations accepted without a player cap, 300 concurrent estimates all saved, correct top-five and total points');
  }
  await rpc('quiz_admin_logout', { p_admin_token: adminToken });
  await rpc('quiz_admin_state', { p_admin_token: adminToken }, 401);
  adminToken = (await rpc('quiz_admin_login', { p_password: process.env.QUIZ_ADMIN_PASSWORD })).token;
  cases.push('logout revokes the admin session');
  const report = { result: 'PASS', project: ref, testedAt: new Date().toISOString(), cases, timings };
  await writeFile('qa/supabase-test-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (touched && adminToken) {
    const current = await admin();
    if (current.sessionId === ownedSession && current.players.every(p => p.name.startsWith(prefix))) {
      await action('reset', { confirm: 'RESET' });
      console.log('QA players removed. Supabase left in an empty lobby.');
    } else console.log('Cleanup skipped: another user changed the quiz session.');
  }
  if (adminToken) await rpc('quiz_admin_logout', { p_admin_token: adminToken });
}

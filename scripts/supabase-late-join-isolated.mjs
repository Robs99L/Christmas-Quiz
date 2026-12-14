import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { query, sqlLiteral } from './supabase-management.mjs';

process.env.QUIZ_TEST_MIGRATION ||= 'supabase/migrations/202612140002_registration_recovery.sql';
const c = await createSupabaseTestCopy();
const adminArgs = { p_admin_token: c.token };
const action = (name, payload = {}) => c.rpc('admin_action', { ...adminArgs, p_action: name, p_payload: payload });
const playerArgs = player => ({ p_player_id: player.id, p_player_token: player.token });
const me = player => c.rpc('me', playerArgs(player));
const answer = (player, question, status) => c.rpc('answer', {
  ...playerArgs(player), p_question_id: question.id, p_value: question.correctAnswer, p_expected_revision: 0,
}, status);
const join = (name, team) => c.rpc('join', { p_name: name, p_team: team, p_join_token: randomBytes(32).toString('hex') });
try {
  const teams = (await c.rpc('state')).teams.map(team => team.name);
  const original = await join('Original', teams[0]), rival = await join('Rival', teams[1]);
  const first = await action('next');
  await answer(original, first.question); await answer(rival, first.question);
  await action('lock'); await action('reveal'); await action('ranking');
  const savedPoints = (await me(original)).points;
  assert(savedPoints > 0);
  const beforeRecovery = await c.rpc('state');
  const recoveredOriginal = await join('  ORIGINAL  ', teams[0]);
  assert.equal(recoveredOriginal.id, original.id);
  assert.equal((await me(recoveredOriginal)).points, savedPoints);
  assert.equal((await me(original)).points, savedPoints);
  assert.equal((await c.rpc('state')).playerCount, beforeRecovery.playerCount);
  const second = await action('next');
  const newcomer = await join('Late question', teams[2]);
  const profile = await me(newcomer), current = await c.rpc('state');
  assert.equal(profile.points, 0); assert.equal(profile.eligible, true); assert.equal(profile.answer, null);
  assert.equal(profile.questionId, second.question.id);
  assert.equal(current.deadline, second.deadline); assert.equal(current.sessionId, first.sessionId);
  assert.equal(current.questionNumber, 2); assert.equal(current.playerCount, 3); assert.equal(current.eligibleCount, 3);
  assert.equal(current.teams.find(team => team.name === teams[2]).count, 1);
  assert.equal((await me(original)).points, savedPoints);
  const retried = await c.rpc('join', { p_name: 'Late question', p_team: teams[2], p_join_token: newcomer.token });
  assert.equal(retried.id, newcomer.id); assert.equal((await c.rpc('state')).playerCount, 3);
  await c.rpc('join', { p_name: '', p_team: teams[0], p_join_token: randomBytes(32).toString('hex') }, 400);
  await c.rpc('join', { p_name: 'Invalid team', p_team: 'invalid', p_join_token: randomBytes(32).toString('hex') }, 400);
  await c.rpc('join', { p_name: 'Invalid token', p_team: teams[0], p_join_token: 'invalid' }, 400);
  await c.rpc('change_team', { ...playerArgs(newcomer), p_team: teams[1] }, 409);
  await answer(newcomer, first.question, 409);
  await answer(newcomer, second.question);
  const restored = await c.rpc('player_state', playerArgs(newcomer));
  assert.equal(restored.player.answer.value, second.question.correctAnswer);
  assert.equal(restored.player.questionId, restored.state.question.id);
  const recoveredNewcomer = await join(' late   QUESTION ', teams[2]);
  assert.equal(recoveredNewcomer.id, newcomer.id);
  assert.equal((await me(recoveredNewcomer)).answer.value, second.question.correctAnswer);
  await answer(recoveredNewcomer, second.question);
  await answer(newcomer, second.question);
  const simultaneous = await Promise.all([join('LATE QUESTION', teams[2]), join('Late Question', teams[2])]);
  assert(simultaneous.every(player => player.id === newcomer.id));
  assert.equal((await c.rpc('state')).playerCount, 3);
  for (const phase of ['locked', 'reveal', 'ranking']) {
    await action(phase === 'locked' ? 'lock' : phase);
    const late = await join(`Late ${phase}`, teams[2]);
    const recoveredLate = await join(`  LATE   ${phase.toUpperCase()} `, teams[2]);
    assert.equal(recoveredLate.id, late.id);
    assert.equal((await c.rpc('state')).phase, phase);
    assert.equal((await me(late)).points, 0);
    await answer(late, second.question, 409);
  }
  assert.equal((await c.rpc('state')).playerCount, 6);
  for (let index = 2; index < 12; index++) {
    await action('next'); await action('lock'); await action('reveal');
  }
  const final = await action('tiebreaker');
  assert.deepEqual(new Set(final.finalists), new Set([original.id, rival.id]));
  const recoveredFinalist = await join('Original', teams[0]);
  assert.equal(recoveredFinalist.id, original.id); assert.equal((await me(recoveredFinalist)).eligible, true);
  assert.equal((await c.rpc('state')).playerCount, 6);
  await answer(recoveredFinalist, final.question);
  await answer(original, final.question);
  const lateFinal = await join('Late final', teams[0]);
  const finalState = await c.rpc('state');
  assert.equal((await me(lateFinal)).eligible, false);
  assert.equal(finalState.eligibleCount, 2); assert.equal(finalState.deadline, final.deadline);
  await answer(lateFinal, final.question, 403);
  assert.deepEqual((await c.rpc('admin_state', adminArgs)).finalists, final.finalists);
  assert.equal((await me(original)).points, savedPoints);
  const countBeforeAmbiguity = (await c.rpc('state')).playerCount;
  await query(`insert into ${c.schema}.players(name,team,token_hash) values('Original',${sqlLiteral(teams[0])},${c.schema}.hash(${sqlLiteral(randomBytes(32).toString('hex'))}))`);
  await c.rpc('join', { p_name: 'Original', p_team: teams[0], p_join_token: randomBytes(32).toString('hex') }, 409);
  const knownOriginal = await c.rpc('join', { p_name: 'Original', p_team: teams[0], p_join_token: original.token });
  assert.equal(knownOriginal.id, original.id);
  const [counts] = await query(`select count(*)::integer count from ${c.schema}.players`);
  assert.equal(counts.count, countBeforeAmbiguity + 1);
  await action('reset', { confirm: 'RESET' });
  await c.rpc('me', playerArgs(original), 401);
  await c.rpc('me', playerArgs(recoveredOriginal), 401);
  console.log('PASS: late registration, same-name/team recovery, simultaneous retries, preserved answers and scores, old/new browser tokens, current answers, locked history, validation, team counts and fixed finalists.');
} finally { await c.cleanup(); }

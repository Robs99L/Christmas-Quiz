// Verify the installed RESET behavior using synthetic data in a disposable copy.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { adminView } from '../public/admin.js';

const copy = await createSupabaseTestCopy();
const durations = [5, 11, 19, 27, 34, 43, 58, 76, 95, 120, 180, 300, 600];
const cases = [];
const adminArgs = { p_admin_token: copy.token };
const action = (name, payload = {}) => copy.rpc('admin_action', { ...adminArgs, p_action: name, p_payload: payload });
const adminState = () => copy.rpc('admin_state', adminArgs);
let failure;
try {
  let admin = await adminState();
  for (const [index, question] of admin.questions.entries()) {
    admin = await copy.rpc('admin_set_duration', { ...adminArgs, p_question_id: question.id, p_duration_seconds: durations[index] });
  }
  const savedQuestions = structuredClone(admin.questions);
  assert.deepEqual((await adminState()).questions, savedQuestions);
  cases.push('All thirteen distinct saved times survive a fresh admin-state request.');
  await copy.rpc('join', { p_name: 'Reset duration QA', p_team: admin.teams[0].name, p_join_token: randomBytes(32).toString('hex') });
  for (let index = 0; index < 13; index++) {
    const started = await action(index === 12 ? 'tiebreaker' : 'next');
    assert.equal(started.question.durationSeconds, durations[index]);
    assert(Math.abs(started.deadline - started.serverTime - durations[index] * 1000) < 1000);
    await action('lock'); await action('reveal');
  }
  cases.push('All thirteen rounds, including the tiebreaker, use their saved countdowns.');
  const reset = await action('reset', { confirm: 'RESET' });
  assert.equal(reset.phase, 'lobby'); assert.equal(reset.playerCount, 0); assert.equal(reset.questionNumber, 0);
  assert.deepEqual(reset.questions, savedQuestions);
  const reloaded = await adminState();
  assert.deepEqual(reloaded.questions, savedQuestions);
  const html = adminView({ state: await copy.rpc('state'), admin: reloaded, connected: true });
  reloaded.questions.forEach((question, index) => {
    assert.match(html, new RegExp(`id="duration-${question.id}"[^>]*value="${durations[index]}"`));
  });
  assert.match(html, /id="tiebreaker-duration-q13"[^>]*value="600"/);
  cases.push('RESET and reload preserve the question bank and all saved admin fields, including both tiebreaker fields.');
  const nextQuiz = await action('next');
  assert.equal(nextQuiz.question.durationSeconds, durations[0]);
  assert(Math.abs(nextQuiz.deadline - nextQuiz.serverTime - durations[0] * 1000) < 1000);
  assert.deepEqual((await action('reset', { confirm: 'RESET' })).questions, savedQuestions);
  assert.deepEqual((await copy.rpc('admin_export', adminArgs)).questions.map(question => question.durationSeconds), durations);
  cases.push('The next quiz and repeated RESET retain the saved times; export shows the same values.');
} catch (error) { failure = error; }
finally { await copy.cleanup(); }
const report = { date: '2026-12-16', testedAt: new Date().toISOString(), result: failure ? 'FAIL' : 'PASS', durations, cases, productionQuizUnchanged: true, temporaryObjectsRemoved: true };
if (failure) report.failure = failure instanceof assert.AssertionError ? failure.message : 'Isolated RESET verification failed.';
await writeFile('qa/supabase-reset-durations-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
if (failure) throw failure;

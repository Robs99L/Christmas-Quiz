import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { playerView } from '../public/player.js';

const config = await loadQuestions('questions.json');

test('Lobby registration normalizes names and keeps different teams distinct; the start closes new entries', () => {
  const quiz = new Quiz(structuredClone(config));
  const original = quiz.join('  Ada   Lovelace ', TEAMS[0]);
  assert.equal(quiz.join('ADA LOVELACE', TEAMS[0]).id, original.id);
  const other = quiz.join('Ada Lovelace', TEAMS[1]);
  assert.notEqual(other.id, original.id);
  assert.equal(quiz.snapshot().playerCount, 2);
  quiz.control('next');
  const before = structuredClone(quiz.state);
  assert.throws(() => quiz.join('Ada Lovelace', TEAMS[2]), e => e.status === 409);
  assert.throws(() => quiz.join('New player', TEAMS[0]), e => e.status === 409);
  assert.deepEqual(quiz.state, before);
  assert.equal(quiz.join('ada lovelace', TEAMS[1]).id, other.id);
});

test('The phone keeps the form available for existing players and explains registration closure', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('Ada', TEAMS[0]);
  let html = playerView({ state: quiz.snapshot(), me: null, connected: true });
  assert.match(html, /Register before the quiz starts/);
  assert(!html.includes('Rejoin the quiz'));
  quiz.control('next');
  html = playerView({ state: quiz.snapshot(), me: null, connected: true });
  assert.match(html, /New registrations are closed/);
  assert.match(html, /same full name and team/);
  assert.match(html, /Rejoin the quiz/);
  assert.match(html, /id="join-form"/);
});

test('An expired timer keeps new registration closed; reset reopens it and invalidates old tokens', () => {
  let now = 0;
  const quiz = new Quiz(structuredClone(config), null, () => {}, () => now);
  const original = quiz.join('Ada', TEAMS[0]); quiz.control('next'); now = quiz.state.deadline;
  assert.throws(() => quiz.join('New player', TEAMS[0]), e => e.status === 409);
  assert.equal(quiz.join('ADA', TEAMS[0]).id, original.id);
  quiz.expire(); assert.equal(quiz.state.phase, 'locked');
  assert.throws(() => quiz.join('New player', TEAMS[0]), e => e.status === 409);
  quiz.control('reset', { confirm: 'RESET' });
  assert.throws(() => quiz.authenticate(original.id, original.token), e => e.status === 401);
  const newcomer = quiz.join('New player', TEAMS[0]);
  assert.notEqual(newcomer.sessionId, original.sessionId);
});

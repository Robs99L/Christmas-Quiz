import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
const config = await loadQuestions('questions.json');
function fixture() { let time = 1000; const quiz = new Quiz(structuredClone(config), null, () => {}, () => time); const identity = quiz.join('Ada', TEAMS[0]); return { quiz, identity, player: quiz.authenticate(identity.id, identity.token), setTime: value => { time = value; } }; }

test('Reconnect restores identity; forged tokens and invalid teams are rejected', () => {
  const { quiz, identity, player } = fixture();
  assert.equal(quiz.me(player).name, 'Ada');
  assert.throws(() => quiz.authenticate(identity.id, 'forged'), /expired/);
  assert.throws(() => quiz.join('Ben', 'Other'), /seven teams/);
  quiz.control('next');
  assert.throws(() => quiz.join('Late', TEAMS[0]), /closed/);
  assert.equal(quiz.authenticate(identity.id, identity.token).id, identity.id);
});
test('Answers can be corrected while open, retries are idempotent, and only the latest answer is scored', () => {
  const { quiz, player } = fixture(); quiz.control('next');
  quiz.submit(player, 'q01', 0);
  quiz.submit(player, 'q01', 1, 1); quiz.submit(player, 'q01', 1, 1);
  assert.equal(quiz.snapshot().answerCount, 1);
  assert.equal(quiz.me(player).answer.revision, 2);
  assert.throws(() => quiz.submit(player, 'q01', 0, 0), /saved answer changed/);
  assert.equal(quiz.me(player).points, 0);
  assert.equal(quiz.snapshot().question.correctAnswer, undefined);
  assert.throws(() => quiz.control('next'), /first/);
  quiz.control('lock'); quiz.control('reveal'); quiz.control('reveal');
  assert.throws(() => quiz.submit(player, 'q01', 2, 2), /locked/);
  assert.equal(quiz.me(player).points, 3);
});
test('Server deadline rejects late responses even if the client timer is stale', () => {
  const { quiz, player, setTime } = fixture(); quiz.control('next'); setTime(31_000);
  assert.throws(() => quiz.submit(player, 'q01', 1), /locked/);
  assert.equal(quiz.state.phase, 'locked');
});
test('Legacy text corrections recompute scores without double counting', () => {
  const { quiz, player } = fixture();
  quiz.config.questions[3] = { ...quiz.config.questions[3], type: 'text', correctAnswer: 'Rudolph' };
  for (let i = 0; i < 3; i++) { quiz.control('next'); quiz.control('lock'); quiz.control('reveal'); }
  quiz.control('next'); quiz.submit(player, 'q04', 'Rudolpf'); quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.me(player).points, 0);
  quiz.control('review', { questionId: 'q04', playerId: player.id, correct: true });
  assert.equal(quiz.me(player).points, 5);
  quiz.control('review', { questionId: 'q04', playerId: player.id, correct: true });
  assert.equal(quiz.me(player).points, 5);
  quiz.control('review', { questionId: 'q04', playerId: player.id, correct: null });
  assert.equal(quiz.me(player).points, 0);
});
test('Tiebreaker is separate, restricted to selected finalists, and not part of regular progression', () => {
  const { quiz, player } = fixture(); const other = quiz.join('Ben', TEAMS[1]);
  assert.throws(() => quiz.control('tiebreaker', { finalists: [player.id] }), /question 12/);
  for (let i = 0; i < 12; i++) { quiz.control('next'); if (i === 0) quiz.submit(player, 'q01', 1); quiz.control('lock'); quiz.control('reveal'); }
  assert.throws(() => quiz.control('next'), /twelve/);
  quiz.control('tiebreaker', { finalists: [player.id] });
  assert.throws(() => quiz.submit(quiz.authenticate(other.id, other.token), 'q13', 5), /finalists/);
  quiz.submit(player, 'q13', 384400); quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.me(player).points, 3);
  assert.equal(quiz.me(player).result.rank, 1);
});
test('300 players accepted, 301st rejected; saved state reconnects; reset invalidates IDs', () => {
  const { quiz, identity } = fixture();
  for (let i = 1; i < 300; i++) quiz.join(`Player ${i}`, TEAMS[i % 7]);
  assert.equal(quiz.snapshot().playerCount, 300);
  assert.throws(() => quiz.join('Overflow', TEAMS[0]), /Registration is full/);
  const restored = new Quiz(config, structuredClone(quiz.state));
  assert.equal(restored.authenticate(identity.id, identity.token).name, 'Ada');
  assert.throws(() => quiz.control('reset', { confirm: 'no' }), /RESET/);
  quiz.control('reset', { confirm: 'RESET' });
  assert.equal(quiz.snapshot().playerCount, 0);
  assert.throws(() => quiz.authenticate(identity.id, identity.token), /expired/);
});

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
  assert.throws(() => quiz.join('Ben', 'Other'), /valid team/);
  quiz.control('next');
  const late = quiz.join('Late', TEAMS[0]);
  assert.equal(quiz.authenticate(late.id, late.token).name, 'Late');
  assert.equal(quiz.authenticate(identity.id, identity.token).id, identity.id);
});
test('Late registration starts at zero, preserves the current round and accepts only open answers', () => {
  const { quiz, player, setTime } = fixture();
  quiz.control('next'); quiz.submit(player, 'q01', quiz.question.correctAnswer);
  quiz.control('lock'); quiz.control('reveal'); quiz.control('ranking'); quiz.control('next');
  const deadline = quiz.state.deadline, sessionId = quiz.state.sessionId;
  const late = quiz.join('Late', TEAMS[0]), latePlayer = quiz.authenticate(late.id, late.token);
  assert.equal(quiz.me(latePlayer).points, 0);
  assert.equal(quiz.me(latePlayer).eligible, true);
  assert.equal(quiz.state.deadline, deadline);
  assert.equal(quiz.state.sessionId, sessionId);
  assert.equal(quiz.snapshot().questionNumber, 2);
  assert.equal(quiz.snapshot().eligibleCount, 2);
  const team = quiz.snapshot().teams.find(t => t.name === TEAMS[0]);
  assert.equal(team.count, 2); assert.equal(team.total, 3); assert.equal(team.average, 1.5);
  assert.throws(() => quiz.submit(latePlayer, 'q01', 1), /locked/);
  quiz.submit(latePlayer, 'q02', quiz.question.correctAnswer);
  assert.equal(quiz.me(latePlayer).answer.value, quiz.question.correctAnswer);
  quiz.control('lock');
  for (const phase of ['locked', 'reveal', 'ranking']) {
    if (phase !== 'locked') quiz.control(phase);
    const newcomer = quiz.join(`Late ${phase}`, TEAMS[1]);
    assert.equal(quiz.state.phase, phase);
    assert.throws(() => quiz.submit(quiz.authenticate(newcomer.id, newcomer.token), 'q02', 0), /locked/);
  }
  quiz.control('next'); setTime(quiz.state.deadline + 1);
  const expired = quiz.join('Late after deadline', TEAMS[1]);
  assert.throws(() => quiz.submit(quiz.authenticate(expired.id, expired.token), 'q03', 0), /locked/);
  const restored = new Quiz(config, structuredClone(quiz.state));
  assert.equal(restored.me(restored.authenticate(late.id, late.token)).points, quiz.me(latePlayer).points);
  assert.throws(() => quiz.join('', TEAMS[0]), /name/);
  assert.throws(() => quiz.join('Invalid', 'Other'), /valid team/);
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
test('Re-registration restores the same participant, answers and points while all browser tokens remain valid', () => {
  const { quiz, identity, player } = fixture();
  quiz.control('next'); quiz.submit(player, 'q01', quiz.question.correctAnswer);
  for (const phase of ['question', 'locked', 'reveal', 'ranking']) {
    if (phase !== 'question') quiz.control(phase === 'locked' ? 'lock' : phase);
    const before = quiz.snapshot(), joinedAt = player.joinedAt;
    const recovered = quiz.join('  ADA  ', TEAMS[0]);
    assert.equal(recovered.id, identity.id);
    assert.deepEqual(quiz.snapshot(), before);
    assert.equal(player.joinedAt, joinedAt);
    assert.equal(quiz.authenticate(identity.id, identity.token), player);
    assert.equal(quiz.authenticate(recovered.id, recovered.token), player);
    assert.equal(quiz.me(player).answer.value, 1);
    assert.equal(quiz.me(player).points, ['reveal', 'ranking'].includes(phase) ? 3 : 0);
    const restored = new Quiz(config, structuredClone(quiz.state), () => {}, quiz.now);
    assert.equal(restored.authenticate(identity.id, identity.token).id, identity.id);
    assert.equal(restored.authenticate(recovered.id, recovered.token).id, identity.id);
  }
  const differentTeam = quiz.join('Ada', TEAMS[1]);
  assert.notEqual(differentTeam.id, identity.id); assert.equal(quiz.snapshot().playerCount, 2);
  const fullName = quiz.join('Ada Lovelace', TEAMS[0]);
  assert.equal(quiz.join('  ada   LOVELACE ', TEAMS[0]).id, fullName.id);
  quiz.state.players.push({ ...player, id: 'legacy-duplicate', tokenHash: 'ab'.repeat(32), accessTokenHashes: [] });
  assert.throws(() => quiz.join('Ada', TEAMS[0]), /More than one/);
  assert.equal(quiz.state.players.length, 4);
  quiz.control('reset', { confirm: 'RESET' });
  assert.throws(() => quiz.authenticate(identity.id, identity.token), /expired/);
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
test('Tiebreaker includes every member of the tied leading teams and preserves regular points', () => {
  const { quiz, player } = fixture(); const teammate = quiz.join('Ann', TEAMS[0]);
  const rival = quiz.join('Ben', TEAMS[1]); const other = quiz.join('Cleo', TEAMS[2]);
  const rivalPlayer = quiz.authenticate(rival.id, rival.token);
  assert.throws(() => quiz.control('tiebreaker', { finalists: [player.id] }), /question 12/);
  for (let i = 0; i < 12; i++) {
    quiz.control('next');
    if (i === 0 || i === 2) quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
    if (i === 0) quiz.submit(rivalPlayer, quiz.question.id, quiz.question.correctAnswer);
    quiz.control('lock'); quiz.control('reveal');
  }
  assert.throws(() => quiz.control('next'), /twelve/);
  // A client cannot exclude a teammate or include a player from a lower team.
  quiz.control('tiebreaker', { finalists: [player.id, other.id] });
  assert.deepEqual(new Set(quiz.state.finalists), new Set([player.id, teammate.id, rival.id]));
  assert.equal(quiz.snapshot().eligibleCount, 3);
  assert.equal(quiz.me(quiz.authenticate(teammate.id, teammate.token)).eligible, true);
  const lateFinal = quiz.join('Late finalist', TEAMS[0]);
  assert.equal(quiz.me(quiz.authenticate(lateFinal.id, lateFinal.token)).eligible, false);
  assert.equal(quiz.snapshot().eligibleCount, 3);
  assert.throws(() => quiz.submit(quiz.authenticate(lateFinal.id, lateFinal.token), 'q13', 5), /finalists/);
  assert.throws(() => quiz.submit(quiz.authenticate(other.id, other.token), 'q13', 5), /finalists/);
  quiz.submit(player, 'q13', 384400); quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.me(player).points, 6);
  assert.equal(quiz.me(player).result.rank, 1);
});
test('Registrations exceed 300 without a player cap; saved state reconnects and reset invalidates IDs', () => {
  const { quiz, identity } = fixture();
  for (let i = 1; i < 600; i++) quiz.join(`Player ${i}`, TEAMS[i % TEAMS.length]);
  assert.equal(quiz.snapshot().playerCount, 600);
  assert.equal(quiz.adminSnapshot().teams.reduce((sum, team) => sum + team.count, 0), 600);
  const restored = new Quiz(config, structuredClone(quiz.state));
  assert.equal(restored.authenticate(identity.id, identity.token).name, 'Ada');
  assert.throws(() => quiz.control('reset', { confirm: 'no' }), /RESET/);
  quiz.control('reset', { confirm: 'RESET' });
  assert.equal(quiz.snapshot().playerCount, 0);
  assert.throws(() => quiz.authenticate(identity.id, identity.token), /expired/);
});

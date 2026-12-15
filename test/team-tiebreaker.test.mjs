import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { tiebreakerPanel } from '../public/tiebreaker-view.js';
import { playerView } from '../public/player.js';

const config = await loadQuestions('questions.json');
function completeRegular(quiz, scoreLeader = false) {
  for (let i = 0; i < 12; i++) {
    quiz.control('next');
    if (scoreLeader && i === 0) quiz.submit(quiz.state.players[0], quiz.question.id, quiz.question.correctAnswer);
    quiz.control('lock'); quiz.control('reveal');
  }
}

test('All teams can participate even with a clear leader, and the client cannot restrict eligibility', () => {
  const quiz = new Quiz(structuredClone(config));
  const identities = [quiz.join('Ada', TEAMS[0]), quiz.join('Ben', TEAMS[1]), quiz.join('Cleo', TEAMS[2])];
  completeRegular(quiz, true);
  assert.equal(quiz.ranking.teams[0].average, 3);
  assert.match(tiebreakerPanel(quiz.adminSnapshot(), true), /All 3 registered players from all teams/);
  assert(!tiebreakerPanel(quiz.adminSnapshot(), true).includes('data-action="start-tiebreaker" disabled'));
  quiz.control('tiebreaker', { finalists: [identities[0].id] });
  assert.deepEqual(new Set(quiz.state.finalists), new Set(identities.map(player => player.id)));
  const baseline = structuredClone(quiz.snapshot().regularRankings);
  for (const player of quiz.state.players) {
    assert(quiz.me(player).eligible);
    quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
  }
  quiz.control('lock'); quiz.control('reveal');
  assert.deepEqual(quiz.ranking.players.map(p => p.points), [8, 5, 5]);
  assert.deepEqual(quiz.snapshot().regularRankings, baseline);
});

test('Shared first place permits the final from reveal and ranking, including the lower-ranked team', () => {
  for (const phase of ['reveal', 'ranking']) {
    const quiz = new Quiz(structuredClone(config));
    const identities = [quiz.join('Ada', TEAMS[0]), quiz.join('Ben', TEAMS[1]), quiz.join('Cleo', TEAMS[2])];
    for (let i = 0; i < 12; i++) {
      quiz.control('next');
      if (i === 0) {
        for (const player of quiz.state.players.slice(0, 2)) quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
      }
      quiz.control('lock'); quiz.control('reveal');
    }
    if (phase === 'ranking') quiz.control('ranking');
    assert.deepEqual(quiz.ranking.teams.filter(team => team.count).map(team => [team.average, team.rank]), [[3, 1], [3, 1], [0, 3]]);
    const panel = tiebreakerPanel(quiz.adminSnapshot(), true);
    assert.match(panel, /whether one team leads or teams share first place/);
    assert(!panel.includes('data-action="start-tiebreaker" disabled'));
    quiz.control('tiebreaker');
    assert.equal(quiz.snapshot().eligibleCount, 3);
    assert.deepEqual(new Set(quiz.state.finalists), new Set(identities.map(player => player.id)));
    const lowerRanked = quiz.authenticate(identities[2].id, identities[2].token);
    assert(quiz.me(lowerRanked).eligible);
    quiz.submit(lowerRanked, quiz.question.id, quiz.question.correctAnswer);
    quiz.control('lock'); quiz.control('reveal');
    assert.equal(quiz.ranking.teams[0].name, TEAMS[2]);
    assert.equal(quiz.ranking.teams[0].total, 5);
  }
});

test('A preregistered player can reconnect and edit the estimate, preserving the frozen baseline', () => {
  let now = 0;
  const quiz = new Quiz(structuredClone(config), null, () => {}, () => now);
  quiz.join('Ada', TEAMS[0]); quiz.join('Returning player', TEAMS[1]); completeRegular(quiz); quiz.control('tiebreaker');
  const baseline = structuredClone(quiz.snapshot().regularRankings);
  const identity = quiz.join(' returning PLAYER ', TEAMS[1]), player = quiz.authenticate(identity.id, identity.token);
  assert.equal(quiz.snapshot().eligibleCount, 2);
  assert(quiz.me(player).eligible);
  assert.match(playerView({ state: quiz.snapshot(), me: quiz.me(player), connected: true }), /Submit answer/);
  quiz.submit(player, quiz.question.id, quiz.question.correctAnswer + 1);
  quiz.submit(player, quiz.question.id, quiz.question.correctAnswer, 1);
  assert.equal(quiz.me(player).points, 0);
  assert.throws(() => quiz.submit(player, quiz.question.id, 42, 1), e => e.status === 409);
  now = quiz.state.deadline;
  assert.throws(() => quiz.submit(player, quiz.question.id, 42, 2), e => e.status === 409);
  quiz.control('reveal');
  assert.equal(quiz.me(player).points, 5);
  assert.equal(quiz.state.answers[quiz.question.id].length, 1);
  assert.deepEqual(quiz.snapshot().regularRankings, baseline);
});

test('One populated team can start; no registered players cannot start', () => {
  for (const count of [0, 1]) {
    const quiz = new Quiz(structuredClone(config));
    if (count) quiz.join('Ada', TEAMS[0]);
    completeRegular(quiz);
    if (count) quiz.control('tiebreaker');
    else {
      const before = structuredClone(quiz.state);
      assert.throws(() => quiz.control('tiebreaker'), e => e.status === 409);
      assert.deepEqual(quiz.state, before);
      assert.match(tiebreakerPanel(quiz.adminSnapshot(), true), /data-action="start-tiebreaker" disabled/);
    }
  }
});

test('Final start stays disabled before question twelve is revealed and while disconnected', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('Ada', TEAMS[0]);
  assert.throws(() => quiz.control('tiebreaker'), e => e.status === 409);
  assert.match(tiebreakerPanel(quiz.adminSnapshot(), true), /data-action="start-tiebreaker" disabled/);
  completeRegular(quiz);
  assert.match(tiebreakerPanel(quiz.adminSnapshot(), false), /data-action="start-tiebreaker" disabled/);
  quiz.control('tiebreaker');
  assert.throws(() => quiz.control('tiebreaker'), e => e.status === 409);
});

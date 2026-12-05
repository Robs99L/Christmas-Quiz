import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createRanking } from '../server/scoring.mjs';
import { teamFinalists } from '../public/team-finalists.js';
import { tiebreakerPanel } from '../public/tiebreaker-view.js';

const config = await loadQuestions('questions.json');
function completeRegular(quiz) {
  for (let i = 0; i < 12; i++) { quiz.control('next'); quiz.control('lock'); quiz.control('reveal'); }
}

test('Every tied first-place team qualifies, including zero-score ties, while empty teams do not', () => {
  const quiz = new Quiz(structuredClone(config));
  const players = [quiz.join('Ada', TEAMS[0]), quiz.join('Ben', TEAMS[1]), quiz.join('Cleo', TEAMS[2]), quiz.join('Dan', TEAMS[2])];
  completeRegular(quiz);
  const panel = tiebreakerPanel(quiz.adminSnapshot(), true);
  assert.match(panel, /All 4 players/);
  assert(!panel.includes('type="checkbox"'));
  assert(!panel.includes('select-finalists'));
  assert(!panel.includes('data-action="start-tiebreaker" disabled'));
  quiz.control('tiebreaker');
  assert.deepEqual(new Set(quiz.state.finalists), new Set(players.map(player => player.id)));
  assert.equal(quiz.snapshot().eligibleCount, 4);
  const restored = new Quiz(quiz.config, structuredClone(quiz.state));
  for (const identity of players) assert(restored.me(restored.authenticate(identity.id, identity.token)).eligible);
});

test('A clear team winner, one populated team or no players cannot start a final', () => {
  for (const count of [0, 1, 2]) {
    const quiz = new Quiz(structuredClone(config));
    for (let i = 0; i < count; i++) quiz.join(`Player ${i}`, TEAMS[i]);
    for (let i = 0; i < 12; i++) {
      quiz.control('next');
      if (count === 2 && i === 0) quiz.submit(quiz.state.players[0], quiz.question.id, quiz.question.correctAnswer);
      quiz.control('lock'); quiz.control('reveal');
    }
    const before = structuredClone(quiz.state);
    assert.throws(() => quiz.control('tiebreaker', { finalists: quiz.state.players.map(player => player.id) }), error => error.status === 409);
    assert.deepEqual(quiz.state, before);
    assert.match(tiebreakerPanel(quiz.adminSnapshot(), true), /data-action="start-tiebreaker" disabled/);
  }
});

test('Finalists follow actual average ranks, even when displayed rounded averages look tied', () => {
  const players = [
    { id: 'a', name: 'Ada', team: TEAMS[0] },
    { id: 'b', name: 'Ben', team: TEAMS[0] },
    { id: 'c', name: 'Cleo', team: TEAMS[1] },
  ];
  const tied = createRanking(players, { a: 6, c: 3 }, TEAMS);
  assert.deepEqual(teamFinalists(tied).players.map(player => player.id).sort(), ['a', 'b', 'c']);
  const rounded = { ...tied, teams: tied.teams.map(team => ({ ...team, average: 3, rank: team.name === TEAMS[0] ? 1 : 2 })) };
  assert.deepEqual(teamFinalists(rounded).players, []);
});

test('The final start stays disabled before question 12 is revealed and while disconnected', () => {
  const quiz = new Quiz(structuredClone(config));
  quiz.join('Ada', TEAMS[0]); quiz.join('Ben', TEAMS[1]);
  assert.match(tiebreakerPanel(quiz.adminSnapshot(), true), /data-action="start-tiebreaker" disabled/);
  completeRegular(quiz);
  assert.match(tiebreakerPanel(quiz.adminSnapshot(), false), /data-action="start-tiebreaker" disabled/);
});

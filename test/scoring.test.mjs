import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankEstimates, scoreQuestion, createRanking } from '../server/scoring.mjs';
import { validateQuestions, publicQuestion, loadQuestions, TEAMS } from '../server/questions.mjs';

test('Multiple Choice awards 3 points; text awards 5 and handles accepted spellings', () => {
  assert.deepEqual(scoreQuestion({ type: 'multiple-choice', correctAnswer: 1 }, [{ value: 1 }, { value: 0 }]).map(a => a.points), [3, 0]);
  const q = { type: 'text', correctAnswer: 'Rudolph', acceptedAnswers: ['Rudolf'] };
  assert.deepEqual(scoreQuestion(q, [{ value: '  RUDOLF ' }, { value: 'Rudolpf' }, { value: 'Rudolpf', override: true }, { value: 'Rudolph', override: false }]).map(a => a.points), [5, 0, 5, 0]);
});
test('Estimates rank by distance, share ties, skip occupied positions, include rank-five ties', () => {
  const answers = [100, 100, 99, 101, 98, 102, 97].map((value, i) => ({ playerId: String(i), value }));
  const results = rankEstimates(answers, 100);
  assert.deepEqual(results.map(r => r.rank), [1, 1, 3, 3, 5, 5, 7]);
  assert.deepEqual(results.map(r => r.points), [5, 5, 3, 3, 1, 1, 0]);
});
test('Tiebreaker awards the same estimate points as every number question', () => {
  assert.deepEqual(scoreQuestion({ type: 'tiebreaker', correctAnswer: 100 }, [{ playerId: 'a', value: 100 }, { playerId: 'b', value: 102 }]).map(a => [a.rank, a.points]), [[1, 5], [2, 4]]);
});
test('Team ranking uses all registered members, not only answering members', () => {
  const ranking = createRanking([{ id: 'a', name: 'A', team: TEAMS[0] }, { id: 'b', name: 'B', team: TEAMS[0] }, { id: 'c', name: 'C', team: TEAMS[1] }], { a: 5, c: 3 }, TEAMS);
  assert.equal(ranking.teams[0].name, TEAMS[1]);
  assert.equal(ranking.teams.find(t => t.name === TEAMS[0]).average, 2.5);
  assert.equal(ranking.teams.find(t => t.name === TEAMS[0]).total, 5);
});

test('Unrounded averages determine ranks; equal averages share places, empty teams have none', () => {
  const players = [{id:'a',name:'A',team:TEAMS[0]},{id:'b',name:'B',team:TEAMS[1]},{id:'c',name:'C',team:TEAMS[2]}];
  const ranking = createRanking(players,{a:1.001,b:1,c:1},TEAMS);
  assert.deepEqual(ranking.teams.slice(0,3).map(t=>t.rank),[1,2,2]);
  assert(ranking.teams.slice(3).every(t=>t.rank===null));
  const shared = createRanking(players,{a:5,b:5,c:3},TEAMS);
  assert.deepEqual(shared.teams.slice(0,3).map(t=>t.rank),[1,1,3]);
});
test('Question bank requires 12 questions plus a final; public question conceals solutions', async () => {
  const config = await loadQuestions('questions.json');
  assert.equal(config.questions.length, 13);
  const q = config.questions[0];
  assert.equal(publicQuestion(q).correctAnswer, undefined);
  assert.equal(publicQuestion(q).explanation, undefined);
  assert.equal(publicQuestion(q, true).correctAnswer, 1);
  assert.throws(() => validateQuestions({ ...config, questions: config.questions.slice(1) }));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuizServer } from '../server/index.mjs';
import { createResultsWorkbook } from '../public/export-workbook.js';

const config = await loadQuestions('questions.json');

test('Sustainability preserves team changes and identity, contributes to averages and qualifies its whole team for the final', async () => {
  const quiz = new Quiz(structuredClone(config));
  const member = quiz.join('Sustainability scorer', TEAMS[0]);
  const player = quiz.authenticate(member.id, member.token);
  const changed = quiz.changeTeam(player, 'Sustainability');
  assert.equal(changed.id, member.id);
  const waiting = quiz.join('Sustainability waiting member', 'Sustainability');
  const rival = quiz.join('Rival scorer', TEAMS[0]);
  const rivalWaiting = quiz.join('Rival waiting member', TEAMS[0]);
  const rivalPlayer = quiz.authenticate(rival.id, rival.token);
  assert.equal(quiz.snapshot().teams.length, 8);
  assert.equal(quiz.snapshot().teams.find(team => team.name === 'Sustainability').count, 2);
  const restored = new Quiz(quiz.config, structuredClone(quiz.state));
  assert.equal(restored.authenticate(member.id, member.token).team, 'Sustainability');

  for (let index = 0; index < 12; index++) {
    quiz.control('next');
    if (index === 0) {
      quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
      quiz.submit(rivalPlayer, quiz.question.id, quiz.question.correctAnswer);
    }
    quiz.control('lock'); quiz.control('reveal');
  }
  const team = quiz.snapshot().teams.find(team => team.name === 'Sustainability');
  assert.equal(team.total, 3);
  assert.equal(team.average, 1.5);
  assert.equal(team.rank, 1);
  quiz.control('tiebreaker');
  assert.deepEqual(new Set(quiz.state.finalists), new Set([member.id, waiting.id, rival.id, rivalWaiting.id]));
  quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
  quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.me(player).points, 3);

  const workbook = createResultsWorkbook(quiz.exportSnapshot(), ExcelJS.Workbook);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const rows = loaded.getWorksheet('Teams').getSheetValues().slice(2);
  const exported = rows.find(row => row[2] === 'Sustainability');
  assert.equal(rows.length, 8);
  assert.equal(exported[3], 2);
  assert.equal(exported[4], 1.5);
  assert.equal(exported[5], 3);
});

test('HTTP registration and team corrections accept Sustainability and continue rejecting invalid teams', async () => {
  const app = await createQuizServer({ password: 'sustainability-http-test' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const joined = await post('/api/join', { name: 'New team member', team: 'Sustainability' });
    assert.equal(joined.status, 201);
    const identity = await joined.json();
    const auth = { 'X-Player-Id': identity.id, 'X-Player-Token': identity.token };
    assert.equal((await post('/api/team', { team: TEAMS[0] }, auth)).status, 200);
    const corrected = await post('/api/team', { team: 'Sustainability' }, auth);
    assert.equal(corrected.status, 200);
    assert.equal((await corrected.json()).id, identity.id);
    assert.equal((await post('/api/team', { team: 'Invalid' }, auth)).status, 400);
    const state = await fetch(base + '/api/state').then(response => response.json());
    assert.equal(state.teams.length, 8);
    assert.equal(state.teams.find(team => team.name === 'Sustainability').count, 1);
  } finally { await app.close(); }
});

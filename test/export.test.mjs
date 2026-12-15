import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createResultsWorkbook, resultsFilename } from '../public/export-workbook.js';
import { createQuizServer } from '../server/index.mjs';

const config = await loadQuestions('questions.json');
const now = () => Date.UTC(2026, 11, 1, 20, 30);
function completeQuiz() {
  const quiz = new Quiz(structuredClone(config), null, () => {}, now);
  // Existing answer archives retain compatibility with former text questions.
  quiz.config.questions[3] = { ...quiz.config.questions[3], type: 'text', correctAnswer: 'Rudolph', acceptedAnswers: ['Rudolf'] };
  quiz.config.questions[8] = { ...quiz.config.questions[8], type: 'text', correctAnswer: 'Advent', acceptedAnswers: ['Advent season'] };
  const identities = [quiz.join('Alex', TEAMS[0]), quiz.join('Alex Smith', TEAMS[0]), quiz.join('=1+1', TEAMS[1])];
  const players = identities.map(id => quiz.authenticate(id.id, id.token));
  for (let i = 0; i < 12; i++) {
    quiz.control('next');
    const q = quiz.question;
    if (q.type === 'multiple-choice') {
      quiz.submit(players[0], q.id, q.correctAnswer);
      quiz.submit(players[1], q.id, (q.correctAnswer + 1) % q.options.length);
    } else if (q.type === 'number') {
      quiz.submit(players[0], q.id, q.correctAnswer - 0.25);
      quiz.submit(players[1], q.id, q.correctAnswer + 0.25);
    } else {
      quiz.submit(players[0], q.id, q.id === 'q04' ? 'Rudolpf' : q.acceptedAnswers[0]);
      quiz.submit(players[1], q.id, '=1+1');
    }
    quiz.control('lock'); quiz.control('reveal');
    if (q.id === 'q04') {
      quiz.control('review', { questionId: q.id, playerId: players[0].id, correct: true });
      quiz.control('review', { questionId: q.id, playerId: players[1].id, correct: false });
    }
  }
  // Recreate an archived final from the former manual-selection format.
  quiz.start(12, identities.slice(0, 2).map(id => id.id));
  quiz.submit(players[0], quiz.question.id, quiz.question.correctAnswer - 3);
  quiz.submit(players[1], quiz.question.id, quiz.question.correctAnswer + 3);
  quiz.control('lock'); quiz.control('reveal');
  return { quiz, players };
}
function cell(sheet, row, header) {
  return row.getCell(sheet.getRow(1).values.indexOf(header));
}
function details(sheet, id, question) {
  let found;
  sheet.eachRow((row, index) => {
    if (index > 1 && cell(sheet, row, 'Player ID').value === id && cell(sheet, row, 'Question ID').value === question) found = row;
  });
  assert(found, 'Answer detail row missing');
  return header => cell(sheet, found, header).value;
}

test('Excel round-trip preserves answer history, manual corrections, ties, identities and numeric scores', async () => {
  const { quiz, players } = completeQuiz();
  const before = structuredClone(quiz.state);
  const data = quiz.exportSnapshot();
  assert.deepEqual(quiz.state, before);
  assert(!/tokenHash|password|adminToken/.test(JSON.stringify(data)));
  assert.equal(data.answers.length, 26);
  assert.equal(data.players.find(p => p.id === players[0].id).points, 53);
  assert.equal(data.players.find(p => p.id === players[1].id).points, 25);
  const workbook = createResultsWorkbook(data, ExcelJS.Workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);
  assert.deepEqual(loaded.worksheets.map(sheet => sheet.name), ['Overview', 'Teams', 'Players', 'Answers', 'Questions']);
  const sheet = loaded.getWorksheet('Answers');
  assert.equal(sheet.rowCount, 1 + 3 * 13);
  assert(sheet.autoFilter);
  assert.equal(sheet.views[0].xSplit, 3);
  assert.equal(sheet.views[0].ySplit, 1);
  const mc = details(sheet, players[0].id, 'q01');
  assert.equal(mc('Answer'), config.questions[0].options[config.questions[0].correctAnswer]);
  assert.equal(mc('Option number'), config.questions[0].correctAnswer + 1);
  assert.equal(mc('Correct?'), 'Yes'); assert.equal(mc('Points'), 3);
  const text = details(sheet, players[0].id, 'q04');
  assert.equal(text('Answer'), 'Rudolpf'); assert.equal(text('Manual review'), 'Marked correct');
  assert.equal(text('Correct?'), 'Yes'); assert.equal(text('Points'), 5);
  const wrong = details(sheet, players[1].id, 'q04');
  assert.equal(wrong('Answer'), '=1+1'); assert.equal(wrong('Manual review'), 'Marked incorrect');
  assert.equal(wrong('Correct?'), 'No'); assert.equal(wrong('Points'), 0);
  for (const player of players.slice(0, 2)) {
    const estimate = details(sheet, player.id, 'q02');
    assert.equal(estimate('Absolute difference'), 0.25); assert.equal(estimate('Estimate / final rank'), 1);
    assert.equal(estimate('Points'), 5); assert.equal(estimate('Correct?'), '');
    const final = details(sheet, player.id, 'q13');
    assert.equal(final('Status'), 'Final ranking'); assert.equal(final('Estimate / final rank'), 1);
    assert.equal(final('Points'), 5);
  }
  assert.equal(details(sheet, players[2].id, 'q01')('Status'), 'No answer');
  assert.equal(details(sheet, players[2].id, 'q13')('Status'), 'No answer');
  assert.equal(details(sheet, players[0].id, 'q01')('Submitted at (UTC)').toISOString(), new Date(now()).toISOString());
  const teamSheet = loaded.getWorksheet('Teams');
  assert.equal(cell(teamSheet, teamSheet.getRow(2), 'Average points').value, 39);
  assert.equal(cell(teamSheet, teamSheet.getRow(2), 'Total points').value, 78);
  const playerSheet = loaded.getWorksheet('Players');
  assert.equal(cell(playerSheet, playerSheet.getRow(2), 'Total points').value, 53);
  assert.equal(cell(playerSheet, playerSheet.getRow(2), 'Q04 points').value, 5);
  assert.equal(cell(playerSheet, playerSheet.getRow(2), 'Tiebreaker points').value, 5);
  assert.equal(cell(playerSheet, playerSheet.getRow(4), 'Player').value, '=1+1');
  assert.equal(cell(playerSheet, playerSheet.getRow(4), 'Player').type, ExcelJS.ValueType.String);
  assert.equal(loaded.getWorksheet('Questions').rowCount, 14);
  assert.match(resultsFilename(data), /^OPS-PXP-Quiz-Results-.*\.xlsx$/);
});

test('Excel includes unscored and unasked questions without presenting them as wrong or scored', async () => {
  const quiz = new Quiz(config, null, () => {}, now);
  const identity = quiz.join('Ada', TEAMS[0]);
  quiz.control('next'); quiz.submit(quiz.authenticate(identity.id, identity.token), 'q01', 1);
  const workbook = createResultsWorkbook(quiz.exportSnapshot(), ExcelJS.Workbook);
  const sheet = workbook.getWorksheet('Answers');
  const pending = details(sheet, identity.id, 'q01');
  assert.equal(pending('Status'), 'Awaiting reveal'); assert.equal(pending('Correct?'), '');
  assert.equal(pending('Points'), null); assert.equal(details(sheet, identity.id, 'q02')('Status'), 'Not asked');
  assert.equal(workbook.getWorksheet('Players').getRow(2).getCell('q01').value, null);
  const empty = createResultsWorkbook(new Quiz(config, null, () => {}, now).exportSnapshot(), ExcelJS.Workbook);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await empty.xlsx.writeBuffer());
  assert.equal(loaded.getWorksheet('Players').rowCount, 1);
  assert.equal(loaded.getWorksheet('Answers').rowCount, 1);
});

test('Excel handles all 300 players and every question', async () => {
  const quiz = new Quiz(config, null, () => {}, now);
  for (let i = 0; i < 300; i++) quiz.join(`Player ${i + 1}`, TEAMS[i % TEAMS.length]);
  const workbook = createResultsWorkbook(quiz.exportSnapshot(), ExcelJS.Workbook);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(loaded.getWorksheet('Answers').rowCount, 3901);
  assert.equal(loaded.getWorksheet('Players').rowCount, 301);
  assert.equal(loaded.getWorksheet('Teams').rowCount, TEAMS.length + 1);
});

test('Local export API requires a current host session and returns all answers without credentials', async () => {
  const app = await createQuizServer({ password: 'test-export-password' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/admin/export')).status, 401);
    const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-export-password' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const identity = app.quiz.join('Ada', TEAMS[0]);
    const player = app.quiz.authenticate(identity.id, identity.token);
    app.quiz.control('next'); app.quiz.submit(player, 'q01', 1); app.quiz.control('lock'); app.quiz.control('reveal');
    app.quiz.control('next'); app.quiz.submit(player, 'q02', 24);
    const before = structuredClone(app.quiz.state);
    const response = await fetch(base + '/api/admin/export', { headers: { Cookie: cookie } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.equal(data.answers.length, 2); assert.equal(data.answers[0].questionId, 'q01');
    assert.equal(data.questions.length, 13); assert.equal(data.players[0].points, 3);
    assert(!JSON.stringify(data).includes(identity.token)); assert(!JSON.stringify(data).includes('tokenHash'));
    assert.deepEqual(app.quiz.state, before);
    await fetch(base + '/api/admin/logout', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await fetch(base + '/api/admin/export', { headers: { Cookie: cookie } })).status, 401);
  } finally { await app.close(); }
});

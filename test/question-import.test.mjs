import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuestionTemplate, parseQuestionWorkbook, templateFilename } from '../public/question-workbook.js';
import { Quiz } from '../server/quiz.mjs';
import { createQuizServer } from '../server/index.mjs';

const config = await loadQuestions('questions.json');
const template = () => createQuestionTemplate(config, ExcelJS.Workbook);
const sheet = workbook => workbook.getWorksheet('Questions');
function fails(edit, match) {
  const workbook = template(); edit(sheet(workbook));
  assert.throws(() => parseQuestionWorkbook(workbook), match);
}

test('Template uses separate option columns and preserves all questions and solutions', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await template().xlsx.writeBuffer());
  const expected = { title: config.title, questions: config.questions.map(({ id, type, prompt, options, correctAnswer }) => ({ id, type, prompt, durationSeconds: 30, ...(options ? { options } : {}), correctAnswer })) };
  assert.deepEqual(parseQuestionWorkbook(workbook, config.title), expected);
  assert.equal(workbook.worksheets.length, 1);
  assert.equal(sheet(workbook).columnCount, 9);
  assert.deepEqual(sheet(workbook).getRow(1).values.slice(1), ['Type', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F', 'Correct answer']);
  assert.equal(sheet(workbook).getCell('A2').dataValidation.type, 'list');
  assert.equal(sheet(workbook).views[0].xSplit, 2);
  const supplied = new ExcelJS.Workbook();
  await supplied.xlsx.load(await readFile('public/assets/' + templateFilename));
  assert.deepEqual(parseQuestionWorkbook(supplied, config.title), expected);
  assert.equal(sheet(supplied).columnCount, 9);
});

test('Excel row order controls the quiz; separate option columns may move and hold numbers', () => {
  const workbook = template(), questions = sheet(workbook);
  questions.getCell('I2').value = 'b';
  questions.getCell('C2').value = 12;
  questions.getCell('D2').value = 24;
  questions.getCell('I3').value = -12.75;
  questions.getCell('I5').value = 'b';
  const first = questions.getRow(2).values.slice(), third = questions.getRow(4).values.slice();
  questions.getRow(2).values = third; questions.getRow(4).values = first;
  for (let row = 1; row <= 14; row++) {
    const a = questions.getRow(row).getCell(1), b = questions.getRow(row).getCell(2), value = a.value;
    a.value = b.value; b.value = value;
    const c = questions.getRow(row).getCell(3), i = questions.getRow(row).getCell(9), option = c.value;
    c.value = i.value; i.value = option;
  }
  const result = parseQuestionWorkbook(workbook);
  assert.equal(result.questions[0].prompt, config.questions[2].prompt);
  assert.equal(result.questions[0].id, 'q01');
  assert.equal(result.questions[2].correctAnswer, 1);
  assert.deepEqual(result.questions[2].options, ['12', '24', '25', '31']);
  assert.equal(result.questions[1].correctAnswer, -12.75);
  assert.equal(result.questions[3].correctAnswer, 1);
  assert.equal(result.questions[3].acceptedAnswers, undefined);
  assert.equal(result.questions[12].type, 'tiebreaker');
});

test('Workbook validation reports row-specific errors and rejects malformed banks', () => {
  fails(s => { s.getCell('I2').value = 'F'; }, /Row 2.*existing option/);
  fails(s => { for (const column of 'DEF') s.getCell(`${column}2`).value = ''; }, /Row 2.*2–6 answer options/);
  fails(s => { s.getCell('D2').value = ''; }, /Row 2.*without gaps/);
  fails(s => { s.getCell('C3').value = 'Unexpected option'; }, /Row 3.*Clear Option/);
  fails(s => { s.getCell('I3').value = '40,075'; }, /Row 3.*numeric value/);
  fails(s => { s.getCell('A14').value = 'Estimate'; }, /Row 14.*question 13/);
  fails(s => { s.getCell('A2').value = 'Tiebreaker'; }, /Row 2.*Questions 1/);
  fails(s => { s.getCell('A2').value = 'Text answer'; }, /Row 2.*Free-text/);
  fails(s => { s.getCell('B2').value = 'x'.repeat(501); }, /Row 2.*500/);
  fails(s => { s.getCell('F2').value = 'x'.repeat(501); }, /Row 2.*Option D.*500/);
  fails(s => { s.getCell('I2').value = { formula: '"B"', result: 'B' }; }, /Row 2.*instead of formulas/);
  fails(s => { s.getCell('E2').value = { formula: '25', result: 25 }; }, /Row 2.*instead of formulas/);
  fails(s => { s.getCell('I3').value = Number.MAX_SAFE_INTEGER + 1; }, /Row 3.*supported range/);
  fails(s => { s.getRow(14).values = []; }, /exactly 13/);
  fails(s => { s.addRow({ type: 'Estimate', prompt: 'Extra question', correctAnswer: 10 }); }, /exactly 13/);
  fails(s => { s.getCell('A1').value = 'Changed header'; }, /Missing column: Type/);
  fails(s => { s.getCell('A1').value = 'Question'; }, /Duplicate column heading/);
  fails(s => { s.getCell('H1').value = 'Changed header'; }, /Missing column: Option F/);
  const sixOptions = template();
  for (const [i, column] of [...'CDEFGH'].entries()) sheet(sixOptions).getCell(`${column}2`).value = ['A | B', 'two', 'three', 'four', 'five', 'six'][i];
  sheet(sixOptions).getCell('I2').value = 'F';
  const six = parseQuestionWorkbook(sixOptions).questions[0];
  assert.equal(six.options.length, 6); assert.equal(six.options[0], 'A | B'); assert.equal(six.correctAnswer, 5);
  const withBlankRow = template(); sheet(withBlankRow).insertRow(2, []);
  assert.equal(parseQuestionWorkbook(withBlankRow).questions[12].type, 'tiebreaker');
  const wrongSheet = template(); wrongSheet.getWorksheet('Questions').name = 'Other';
  assert.throws(() => parseQuestionWorkbook(wrongSheet), /sheet named Questions/);
});

test('Excel accepts long answer options without truncation and scores the saved selection', async () => {
  const workbook = template(), questions = sheet(workbook);
  // Reproduce the supplied workbook's 201-character correct option in Excel row 12.
  questions.getRow(12).values = ['Multiple choice', 'Which experiment happened?', 'Option one', 'Option two', 'Option three', 'x'.repeat(201), 'Option five', '', 'D'];
  questions.getCell('G2').value = 'Option five';
  questions.getCell('H2').value = 'y'.repeat(500);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const bank = parseQuestionWorkbook(loaded);
  assert.equal(bank.questions[10].options[3], 'x'.repeat(201));
  assert.equal(bank.questions[10].correctAnswer, 3);
  assert.equal(bank.questions[0].options[5], 'y'.repeat(500));
  const quiz = new Quiz(config);
  const identity = quiz.join('Excel QA player', TEAMS[0]);
  const player = quiz.authenticate(identity.id, identity.token);
  quiz.importQuestions(bank);
  for (let round = 0; round < 11; round++) {
    quiz.control('next');
    if (round === 10) quiz.submit(player, 'q11', 3);
    quiz.control('lock'); quiz.control('reveal');
  }
  assert.equal(quiz.config.questions[10].options[3], 'x'.repeat(201));
  assert.equal(quiz.me(player).points, 3);
  assert.equal(quiz.exportSnapshot().questions[10].options[3], 'x'.repeat(201));
});

test('Import validation leaves players and the bank intact on failure and blocks an active quiz', () => {
  const quiz = new Quiz(config);
  const identity = quiz.join('Ada', TEAMS[0]);
  const original = structuredClone(quiz.config), originalState = structuredClone(quiz.state);
  const invalid = structuredClone(config); invalid.questions[0].correctAnswer = 100;
  assert.throws(() => quiz.importQuestions(invalid), /existing option/);
  assert.deepEqual(quiz.config, original); assert.deepEqual(quiz.state, originalState);
  const textBank = structuredClone(config); textBank.questions[0] = { ...textBank.questions[0], type: 'text', correctAnswer: 'Legacy answer' };
  assert.throws(() => quiz.importQuestions(textBank), /Free-text/);
  assert.deepEqual(quiz.config, original); assert.deepEqual(quiz.state, originalState);
  const next = structuredClone(config); next.questions[0].prompt = 'Imported question';
  quiz.importQuestions(next);
  assert.equal(quiz.authenticate(identity.id, identity.token).name, 'Ada');
  assert.equal(quiz.snapshot().question, null); assert.equal(quiz.state.sessionId, identity.sessionId);
  quiz.control('next');
  assert.equal(quiz.question.prompt, 'Imported question');
  assert.throws(() => quiz.importQuestions(config), error => error.status === 409);
});

test('HTTP import requires the host and persists uploaded questions across restart and reset', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rb-question-import-'));
  let app = await createQuizServer({ password: 'test-import-password', dataDir: directory });
  const listen = async () => { await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${app.server.address().port}`; };
  let base = await listen();
  const login = async () => {
    const response = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-import-password' }) });
    return response.headers.get('set-cookie').split(';')[0];
  };
  const send = (data, cookie) => fetch(base + '/api/admin/import-questions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify({ config: data }) });
  try {
    assert.equal((await send(config)).status, 401);
    const cookie = await login();
    const invalid = structuredClone(config); invalid.questions.pop();
    assert.equal((await send(invalid, cookie)).status, 400);
    const identity = app.quiz.join('Ada', TEAMS[0]);
    const upload = structuredClone(config); upload.questions[0].prompt = 'Persisted Excel question';
    upload.questions[0].options[1] = 'x'.repeat(500);
    const response = await send(upload, cookie);
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).questions[0].prompt, 'Persisted Excel question');
    await app.close(); app = await createQuizServer({ password: 'test-import-password', dataDir: directory }); base = await listen();
    assert.equal(app.quiz.config.questions[0].prompt, 'Persisted Excel question');
    assert.equal(app.quiz.config.questions[0].options[1], 'x'.repeat(500));
    assert.equal(app.quiz.authenticate(identity.id, identity.token).team, TEAMS[0]);
    app.quiz.control('next');
    assert.equal(app.quiz.snapshot().question.correctAnswer, undefined);
    assert.equal((await send(config, await login())).status, 409);
    app.quiz.control('reset', { confirm: 'RESET' });
    await app.close(); app = await createQuizServer({ password: 'test-import-password', dataDir: directory }); base = await listen();
    assert.equal(app.quiz.config.questions[0].prompt, 'Persisted Excel question');
    assert.equal(app.quiz.snapshot().playerCount, 0);
    const file = await fetch(base + '/assets/' + templateFilename);
    assert.equal(file.status, 200); assert.match(file.headers.get('content-type'), /spreadsheetml/);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

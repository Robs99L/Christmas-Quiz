import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuestionTemplate, parseQuestionWorkbook, templateFilename } from '../public/question-workbook.js';
import { validateQuestionBank } from '../public/question-validation.js';
import { Quiz } from '../server/quiz.mjs';
import { createQuizServer } from '../server/index.mjs';

const config = await loadQuestions('questions.json');
const template = () => createQuestionTemplate(config, ExcelJS.Workbook);
const sheet = workbook => workbook.getWorksheet('Questions');
function fails(edit, match) {
  const workbook = template(); edit(sheet(workbook));
  assert.throws(() => parseQuestionWorkbook(workbook), match);
}

test('Supplied Excel template round-trips all 13 demo questions, options, variants and numeric values', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await template().xlsx.writeBuffer());
  assert.deepEqual(parseQuestionWorkbook(workbook, config.title), validateQuestionBank(config));
  assert(workbook.getWorksheet('Instructions'));
  assert.equal(sheet(workbook).getCell('B2').dataValidation.type, 'list');
  assert.equal(sheet(workbook).views[0].xSplit, 2);
  const supplied = new ExcelJS.Workbook();
  await supplied.xlsx.load(await readFile('public/assets/' + templateFilename));
  assert.deepEqual(parseQuestionWorkbook(supplied, config.title), validateQuestionBank(config));
});

test('Excel import accepts reordered rows/columns, lower-case option letters and decimal estimates', () => {
  const workbook = template(), questions = sheet(workbook);
  const first = questions.getRow(2).values.slice(), last = questions.getRow(14).values.slice();
  questions.getRow(2).values = last; questions.getRow(14).values = first;
  questions.getCell('L14').value = 'b';
  questions.getCell('L3').value = -12.75;
  questions.getCell('M5').value = 'Rudolf\nRudolph the reindeer';
  for (let row = 1; row <= 14; row++) {
    const a = questions.getRow(row).getCell(1), c = questions.getRow(row).getCell(3), value = a.value;
    a.value = c.value; c.value = value;
  }
  const result = parseQuestionWorkbook(workbook);
  assert.equal(result.questions[0].correctAnswer, 1);
  assert.equal(result.questions[1].correctAnswer, -12.75);
  assert.deepEqual(result.questions[3].acceptedAnswers, ['Rudolf', 'Rudolph the reindeer']);
  assert.equal(result.questions[12].type, 'tiebreaker');
});

test('Workbook validation reports row-specific errors and rejects malformed banks', () => {
  fails(s => { s.getCell('L2').value = 'F'; }, /Row 2.*existing option/);
  fails(s => { s.getCell('G2').value = ''; }, /Row 2.*without gaps/);
  fails(s => { s.getCell('F3').value = 'Unexpected option'; }, /Row 3.*Clear Option/);
  fails(s => { s.getCell('L3').value = '40,075'; }, /Row 3.*numeric value/);
  fails(s => { s.getCell('E2').value = 4; }, /Row 2.*5 to 600/);
  fails(s => { s.getCell('E2').value = 30.5; }, /Row 2.*whole/);
  fails(s => { s.getCell('A3').value = 1; }, /Row 3.*exactly once/);
  fails(s => { s.getCell('B14').value = 'Estimate'; }, /Row 14.*question 13/);
  fails(s => { s.getCell('B2').value = 'Tiebreaker'; }, /Row 2.*Questions 1/);
  fails(s => { s.getCell('C2').value = 'x'.repeat(501); }, /Row 2.*500/);
  fails(s => { s.getCell('L2').value = { formula: '"B"', result: 'B' }; }, /Row 2.*instead of formulas/);
  fails(s => { s.getCell('L3').value = Number.MAX_SAFE_INTEGER + 1; }, /Row 3.*supported range/);
  fails(s => { s.getCell('M2').value = 'Not valid for MC'; }, /Row 2.*only allowed for Text/);
  fails(s => { s.getRow(14).values = []; }, /exactly 13/);
  fails(s => { s.getCell('A1').value = 'Changed header'; }, /Missing column: Question no/);
  const wrongSheet = template(); wrongSheet.getWorksheet('Questions').name = 'Other';
  assert.throws(() => parseQuestionWorkbook(wrongSheet), /sheet named Questions/);
});

test('Import validation leaves players and the bank intact on failure and blocks an active quiz', () => {
  const quiz = new Quiz(config);
  const identity = quiz.join('Ada', TEAMS[0]);
  const original = structuredClone(quiz.config), originalState = structuredClone(quiz.state);
  const invalid = structuredClone(config); invalid.questions[0].correctAnswer = 100;
  assert.throws(() => quiz.importQuestions(invalid), /existing option/);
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
    const response = await send(upload, cookie);
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).questions[0].prompt, 'Persisted Excel question');
    await app.close(); app = await createQuizServer({ password: 'test-import-password', dataDir: directory }); base = await listen();
    assert.equal(app.quiz.config.questions[0].prompt, 'Persisted Excel question');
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

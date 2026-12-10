import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuizServer } from '../server/index.mjs';
import { editableQuestion, questionFromForm } from '../public/question-editor.js';

const config = await loadQuestions('questions.json');

test('Editing an imported question preserves the bank, players and session, and scores the edited solution', () => {
  const quiz = new Quiz(structuredClone(config));
  quiz.importQuestions(config);
  const identity = quiz.join('Ada', TEAMS[0]), player = quiz.authenticate(identity.id, identity.token);
  const original = editableQuestion(quiz.adminSnapshot().questions[0]);
  const edited = { ...original, prompt: 'Edited question?', options: ['First', 'Second', 'Third'], correctAnswer: 2, durationSeconds: 55 };
  const snapshot = quiz.updateQuestion(original.id, edited, original);
  assert.equal(snapshot.questions[0].prompt, edited.prompt);
  assert.deepEqual(quiz.config.questions.slice(1), config.questions.slice(1));
  assert.equal(quiz.state.sessionId, identity.sessionId);
  assert.equal(quiz.state.questionSource, 'admin');
  assert.equal(quiz.authenticate(identity.id, identity.token).team, TEAMS[0]);
  quiz.control('next');
  assert.equal(quiz.snapshot().question.correctAnswer, undefined);
  assert.equal(quiz.question.durationSeconds, 55);
  quiz.submit(player, original.id, 2);
  quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.me(player).points, 3);
  const upcoming = structuredClone(quiz.config.questions[1]);
  quiz.updateQuestion(upcoming.id, { ...upcoming, correctAnswer: 123.5 }, upcoming);
  assert.equal(quiz.me(player).points, 3);
});

test('Invalid, stale and started-question edits are rejected without changing the bank or answers', () => {
  const quiz = new Quiz(structuredClone(config));
  const original = structuredClone(quiz.config.questions[0]);
  for (const edited of [{ ...original, correctAnswer: 6 }, { ...original, options: ['A', ''] }, { ...original, durationSeconds: 1 }, { ...original, type: 'tiebreaker', correctAnswer: 5 }, { ...original, type: 'text', correctAnswer: 'A' }, { ...original, id: 'q02' }]) {
    assert.throws(() => quiz.updateQuestion(original.id, edited, original), error => error.status === 400);
    assert.deepEqual(quiz.config, config);
  }
  const changed = { ...original, prompt: 'Saved by another host' };
  quiz.updateQuestion(original.id, changed, original);
  assert.throws(() => quiz.updateQuestion(original.id, original, original), error => error.status === 409);
  assert.deepEqual(quiz.config.questions[0], changed);
  quiz.control('next');
  assert.throws(() => quiz.updateQuestion(changed.id, original, changed), error => error.status === 409);
  const final = structuredClone(quiz.config.questions[12]);
  assert.throws(() => quiz.updateQuestion(final.id, { ...final, type: 'number' }, final), error => error.status === 400);
  const upcoming = structuredClone(quiz.config.questions[1]);
  quiz.setDuration(upcoming.id, 60);
  assert.throws(() => quiz.updateQuestion(upcoming.id, upcoming, upcoming), error => error.status === 409);
});

test('Editor parses decimal commas, rejects blank numeric answers and option gaps, and removes obsolete type fields', () => {
  const original = config.questions[0];
  const form = new Map([['type', 'number'], ['prompt', 'Estimate?'], ['durationSeconds', '45'], ['correctNumber', '-12,5'], ['unit', 'kg']]);
  const question = questionFromForm(form, original);
  assert.equal(question.correctAnswer, -12.5); assert.equal(question.unit, 'kg'); assert.equal(question.options, undefined);
  form.set('correctNumber', ''); assert.throws(() => questionFromForm(form, original), /numeric correct answer/);
  form.set('type', 'multiple-choice'); form.set('correctOption', '2');
  form.set('optionA', 'First'); form.set('optionC', 'Third');
  assert.throws(() => questionFromForm(form, original), /Option B/);
  form.set('optionB', 'Second');
  assert.deepEqual(questionFromForm(form, original).options, ['First', 'Second', 'Third']);
});

test('HTTP question editing requires authentication and persists after restart and reset', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rb-question-editor-'));
  let app = await createQuizServer({ password: 'question-edit-test-password', dataDir: directory });
  let base;
  const listen = async () => { await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${app.server.address().port}`; };
  const original = structuredClone(config.questions[0]);
  const edited = { ...original, prompt: 'Persisted manual edit', correctAnswer: 0 };
  const send = cookie => fetch(base + '/api/admin/question', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify({ questionId: original.id, question: edited, expectedQuestion: original }) });
  try {
    await listen();
    assert.equal((await send()).status, 401);
    const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'question-edit-test-password' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const identity = app.quiz.join('Ada', TEAMS[0]);
    assert.equal((await send(cookie)).status, 200);
    assert.equal((await send(cookie)).status, 409);
    await app.close(); app = await createQuizServer({ password: 'question-edit-test-password', dataDir: directory }); await listen();
    assert.equal(app.quiz.config.questions[0].prompt, edited.prompt);
    assert.equal(app.quiz.authenticate(identity.id, identity.token).name, 'Ada');
    app.quiz.control('reset', { confirm: 'RESET' });
    await app.close(); app = await createQuizServer({ password: 'question-edit-test-password', dataDir: directory }); await listen();
    assert.equal(app.quiz.config.questions[0].prompt, edited.prompt);
    assert.equal(app.quiz.config.questions[0].correctAnswer, 0);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

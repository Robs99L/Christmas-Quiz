import assert from 'node:assert/strict';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { editableQuestion } from '../public/question-editor.js';

process.env.QUIZ_TEST_MIGRATION ||= 'supabase/migrations/202612100001_question_editing.sql';
const context = await createSupabaseTestCopy();
const adminArgs = { p_admin_token: context.token };
try {
  let admin = await context.rpc('admin_state', adminArgs);
  const original = editableQuestion(admin.questions[0]);
  const edited = { ...original, type: 'multiple-choice', prompt: 'Manually edited question?', options: ['First', 'Second', 'Third'], correctAnswer: 2, durationSeconds: 45 };
  const args = { ...adminArgs, p_question_id: original.id, p_question: edited, p_expected_question: original };
  await context.rpc('admin_update_question', { ...args, p_admin_token: 'invalid' }, 401);
  await context.rpc('admin_update_question', { ...args, p_question: { ...edited, correctAnswer: 9 } }, 400);
  const player = await context.rpc('join', { p_name: 'Editor QA', p_team: 'Polarix', p_join_token: context.token });
  admin = await context.rpc('admin_update_question', args);
  assert.deepEqual(editableQuestion(admin.questions[0]), edited);
  assert.equal(admin.playerCount, 1);
  assert.equal(admin.sessionId, player.sessionId);
  await context.rpc('admin_update_question', args, 409);
  admin = await context.rpc('admin_action', { ...adminArgs, p_action: 'next', p_payload: {} });
  assert.equal(admin.question.prompt, edited.prompt);
  assert.equal((await context.rpc('state')).question.correctAnswer, undefined);
  await context.rpc('admin_update_question', { ...args, p_expected_question: edited }, 409);
  const upcoming = editableQuestion(admin.questions[1]);
  const estimate = { id: upcoming.id, type: 'number', prompt: 'How much?', durationSeconds: 50, correctAnswer: -12.5, unit: 'kg' };
  admin = await context.rpc('admin_update_question', { ...adminArgs, p_question_id: upcoming.id, p_question: estimate, p_expected_question: upcoming });
  assert.deepEqual(editableQuestion(admin.questions[1]), estimate);
  const final = editableQuestion(admin.questions[12]);
  await context.rpc('admin_update_question', { ...adminArgs, p_question_id: final.id, p_question: { ...final, type: 'number' }, p_expected_question: final }, 400);
  admin = await context.rpc('admin_action', { ...adminArgs, p_action: 'reset', p_payload: { confirm: 'RESET' } });
  assert.deepEqual(editableQuestion(admin.questions[0]), edited);
  assert.deepEqual(editableQuestion(admin.questions[1]), estimate);
  console.log('PASS: isolated Supabase question editing, authentication, validation, stale drafts, started-round protection, type changes, player preservation and reset persistence.');
} finally { await context.cleanup(); }

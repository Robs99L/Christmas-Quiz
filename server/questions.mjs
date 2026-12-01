import { readFile } from 'node:fs/promises';

export const TEAMS = Object.freeze([
  'Polarix', 'OPS-Procurement', 'OPS-Production', 'OPS-Supply Chain',
  'OPS-Services', 'OPS-Operations Efficiency', 'OPS-IE&P',
]);

export function validateQuestions(config) {
  if (!config || typeof config.title !== 'string' || !Array.isArray(config.questions)) throw new Error('questions.json: title and questions are required.');
  const questions = config.questions;
  if (questions.length !== 13 || questions.slice(0, 12).some(q => q.type === 'tiebreaker') || questions[12]?.type !== 'tiebreaker') {
    throw new Error('questions.json must contain 12 regular questions and a tiebreaker at position 13.');
  }
  const ids = new Set();
  for (const q of questions) {
    if (!q || typeof q.id !== 'string' || !q.id || ids.has(q.id)) throw new Error('Each question needs a unique id.');
    ids.add(q.id);
    if (!['multiple-choice', 'text', 'number', 'tiebreaker'].includes(q.type)) throw new Error(`${q.id}: Unknown question type.`);
    if (typeof q.prompt !== 'string' || !q.prompt.trim() || !Number.isInteger(q.durationSeconds) || q.durationSeconds < 5 || q.durationSeconds > 600) throw new Error(`${q.id}: Invalid question text or time limit (5–600 seconds).`);
    if (q.type === 'multiple-choice' && (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6 || q.options.some(o => typeof o !== 'string' || !o.trim()) || !Number.isInteger(q.correctAnswer) || q.correctAnswer < 0 || q.correctAnswer >= q.options.length)) throw new Error(`${q.id}: Invalid options or correct answer index.`);
    if (['number', 'tiebreaker'].includes(q.type) && !Number.isFinite(q.correctAnswer)) throw new Error(`${q.id}: correctAnswer must be a finite number.`);
    if (q.type === 'text' && (typeof q.correctAnswer !== 'string' || !q.correctAnswer.trim() || (q.acceptedAnswers !== undefined && (!Array.isArray(q.acceptedAnswers) || q.acceptedAnswers.some(a => typeof a !== 'string'))))) throw new Error(`${q.id}: Invalid text answer or acceptedAnswers.`);
  }
  return config;
}

export async function loadQuestions(path) {
  return validateQuestions(JSON.parse(await readFile(path, 'utf8')));
}

export function publicQuestion(q, revealed = false) {
  if (!q) return null;
  const { correctAnswer, acceptedAnswers, explanation, ...safe } = q;
  return revealed ? { ...safe, correctAnswer, explanation } : safe;
}

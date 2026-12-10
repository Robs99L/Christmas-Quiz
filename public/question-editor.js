import { validateQuestion, maxAnswerOptionLength } from './question-validation.js';
import { escape, questionTypeLabel } from './ui.js';

export function editableQuestion(question) {
  const { position, revealed, answered, ...content } = question;
  return structuredClone(content);
}

export function questionFromForm(data, original) {
  const type = String(data.get('type'));
  const question = {
    id: original.id, type, prompt: String(data.get('prompt') || ''),
    durationSeconds: Number(data.get('durationSeconds')),
    category: String(data.get('category') || ''), explanation: String(data.get('explanation') || ''),
  };
  if (type === 'multiple-choice') {
    const options = Array.from('ABCDEF', letter => String(data.get(`option${letter}`) || '').trim());
    while (options.length && !options.at(-1)) options.pop();
    question.options = options;
    question.correctAnswer = Number(data.get('correctOption'));
  } else {
    const answer = String(data.get('correctNumber') || '').trim();
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(answer)) throw Error('Enter a numeric correct answer without thousands separators, e.g. 1234.5.');
    question.correctAnswer = Number(answer.replace(',', '.'));
    question.unit = String(data.get('unit') || '');
  }
  return validateQuestion(question);
}

export function questionEditorView(editor, admin, connected) {
  if (!editor) return '';
  const q = editor.original, id = `edit-${q.id}`, type = editor.type;
  const current = admin.questions.find(question => question.id === q.id);
  const canSave = connected && editor.index >= admin.questionNumber && current && !current.revealed && editor.status !== 'saving';
  const input = (name, label, value, attributes = '') => `<div class="question-editor-field"><label class="field-label" for="${id}-${name}">${label}</label><input class="field" id="${id}-${name}" name="${name}" value="${escape(value ?? '')}" ${attributes} data-persist></div>`;
  const textarea = (name, label, value, limit, required = false) => `<div class="question-editor-field"><label class="field-label" for="${id}-${name}">${label}</label><textarea class="field" id="${id}-${name}" name="${name}" rows="3" maxlength="${limit}" ${required ? 'required' : ''} data-persist>${escape(value || '')}</textarea></div>`;
  const answerFields = type === 'multiple-choice' ? `<p class="muted">Fill 2–6 options from A onwards without gaps. Leave unused options blank.</p><div class="question-editor-grid">${Array.from('ABCDEF', (letter, index) => textarea(`option${letter}`, `Option ${letter}`, q.options?.[index], maxAnswerOptionLength, index < 2)).join('')}</div><div class="question-editor-field"><label class="field-label" for="${id}-correctOption">Correct answer</label><select class="field" id="${id}-correctOption" name="correctOption" data-persist>${Array.from('ABCDEF', (letter, index) => `<option value="${index}" ${q.type === 'multiple-choice' && q.correctAnswer === index ? 'selected' : ''}>Option ${letter}</option>`).join('')}</select></div>` : `<div class="question-editor-grid">${input('correctNumber', 'Correct answer', q.type === 'multiple-choice' ? '' : q.correctAnswer, 'inputmode="decimal" required')}${input('unit', 'Unit (optional)', q.unit, 'maxlength="40"')}</div>`;
  return `<form class="question-editor" id="question-editor-form"><div class="question-editor-heading"><h3>Edit ${editor.index === 12 ? 'tiebreaker' : `question ${editor.index + 1}`}</h3><button class="text-button" type="button" data-action="cancel-question-edit" ${editor.status === 'saving' ? 'disabled' : ''}>Cancel</button></div><div class="question-editor-grid"><div class="question-editor-field"><label class="field-label" for="${id}-type">Question type</label><select class="field" id="${id}-type" name="type" data-question-type data-persist>${(editor.index === 12 ? ['tiebreaker'] : ['multiple-choice', 'number']).map(kind => `<option value="${kind}" ${type === kind ? 'selected' : ''}>${questionTypeLabel(kind)}</option>`).join('')}</select></div>${input('durationSeconds', 'Answer time (seconds)', q.durationSeconds, 'type="number" min="5" max="600" step="1" required')}</div>${textarea('prompt', 'Question', q.prompt, 500, true)}${answerFields}${input('category', 'Category (optional)', q.category, 'maxlength="80"')}${textarea('explanation', 'Explanation shown after reveal (optional)', q.explanation, 2000)}${!canSave && editor.status !== 'saving' ? '<p class="notice">This question can only be saved before it starts and while connected.</p>' : ''}<p class="form-error" id="question-edit-error" role="alert" ${editor.error ? '' : 'hidden'}>${escape(editor.error || '')}</p><button class="button button-primary" type="submit" ${canSave ? '' : 'disabled'}>${editor.status === 'saving' ? '<span class="spinner"></span> Saving...' : 'Save question'}</button></form>`;
}

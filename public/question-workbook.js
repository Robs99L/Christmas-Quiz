import { QUIZ_TITLE } from './quiz-title.js';
import { validateQuestionBank, validateQuestion, maxAnswerOptionLength } from './question-validation.js';

export const questionColumns = [
  ['type', 'Type', 22], ['prompt', 'Question', 65],
  ...'ABCDEF'.split('').map(letter => ['option' + letter, 'Option ' + letter, 30]),
  ['correctAnswer', 'Correct answer', 38],
];
export const defaultQuestionDurationSeconds = 30;
const labels = { 'multiple-choice': 'Multiple choice', number: 'Estimate', tiebreaker: 'Tiebreaker' };
const types = new Map(Object.entries(labels).flatMap(([key, label]) => [[key, key], [label.toLowerCase(), key]]));
export const templateFilename = 'OPS-PXP-Quiz-Question-Template.xlsx';

export function createQuestionTemplate(config, Workbook) {
  config = validateQuestionBank(config);
  const workbook = new Workbook();
  workbook.creator = QUIZ_TITLE;
  workbook.title = 'Quiz question upload template';
  const sheet = workbook.addWorksheet('Questions', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  sheet.columns = questionColumns.map(([key, header, width]) => ({ key, header, width }));
  sheet.addRows(config.questions.map(q => ({
    type: labels[q.type], prompt: q.prompt,
    ...Object.fromEntries('ABCDEF'.split('').map((letter, i) => ['option' + letter, q.options?.[i] ?? ''])),
    correctAnswer: q.type === 'multiple-choice' ? 'ABCDEF'[q.correctAnswer] : q.correctAnswer,
  })));
  sheet.getCell('A1').note = 'Choose the question type. Row order is the question order: 12 regular questions, then the separate Tiebreaker.';
  sheet.getCell('B1').note = 'Enter your question. Set answer times in the Admin view after importing; the default is 30 seconds.';
  for (const column of 'CDEFGH') sheet.getCell(`${column}1`).note = `Multiple choice: enter one answer option per column, with at most ${maxAnswerOptionLength} characters each. Fill 2–6 options from Option A onwards without gaps. Leave unused options blank. Leave all option columns blank for other types.`;
  sheet.getCell('I1').note = 'Multiple choice: enter the correct letter A–F. Estimate or Tiebreaker: enter an Excel numeric value. Use values, not formulas.';
  for (let row = 2; row <= 14; row++) {
    sheet.getCell(`A${row}`).dataValidation = { type: 'list', allowBlank: false, formulae: [row === 14 ? '"Tiebreaker"' : '"Multiple choice,Estimate"'], showErrorMessage: true, errorTitle: 'Choose a question type', error: row === 14 ? 'Question 13 must use Tiebreaker.' : 'Choose Multiple choice or Estimate.' };
  }
  sheet.eachRow((row, index) => {
    row.height = index === 1 ? 32 : 90;
    row.eachCell({ includeEmpty: true }, cell => {
      cell.alignment = { vertical: 'top', wrapText: true };
      cell.font = { name: 'Calibri', size: 11, ...(index === 1 ? { bold: true, color: { argb: 'FFFFFFFF' } } : {}) };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index === 1 ? 'FF174D3D' : index === 14 ? 'FFF5ECD9' : index % 2 === 0 ? 'FFF0F4EC' : 'FFFFFFFF' } };
    });
  });
  return workbook;
}

export class QuestionWorkbookError extends Error {
  constructor(errors) { super(errors.join('\n')); this.errors = errors; }
}
function value(cell) {
  const input = cell.value;
  if (input == null) return '';
  if (typeof input === 'object') {
    if ('formula' in input || 'sharedFormula' in input) throw Error('Use values instead of formulas.');
    if (Array.isArray(input.richText)) return input.richText.map(part => part.text).join('').trim();
    if ('hyperlink' in input && typeof input.text === 'string') return input.text.trim();
    throw Error('This cell must contain text or a number.');
  }
  if (typeof input === 'string') return input.trim();
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  throw Error('This cell must contain text or a number.');
}
const text = input => typeof input === 'string' ? input : String(input);
function number(input) {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  if (typeof input === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(input)) return Number(input);
  throw Error('Enter an Excel numeric value, without separators stored as text.');
}

export function parseQuestionWorkbook(workbook, title = QUIZ_TITLE) {
  const sheet = workbook.getWorksheet('Questions');
  if (!sheet) throw new QuestionWorkbookError(['The workbook needs a sheet named Questions. Use the supplied template.']);
  if (sheet.rowCount > 1000 || sheet.columnCount > 100) throw new QuestionWorkbookError(['Use the template with 13 question rows. Remove extra rows and columns.']);
  const header = new Map(), errors = [];
  sheet.getRow(1).eachCell((cell, column) => {
    const heading = text(value(cell)).toLowerCase();
    if (header.has(heading)) errors.push(`Duplicate column heading: ${heading}.`);
    header.set(heading, column);
  });
  for (const [, label] of questionColumns) if (!header.has(label.toLowerCase())) errors.push(`Missing column: ${label}.`);
  if (errors.length) throw new QuestionWorkbookError(errors);
  const questions = [];
  let position = 0;
  for (let row = 2; row <= sheet.rowCount; row++) {
    try {
      const fields = Object.fromEntries(questionColumns.map(([key, label]) => [key, value(sheet.getRow(row).getCell(header.get(label.toLowerCase())))]));
      if (Object.values(fields).every(input => input === '')) continue;
      position++;
      const type = types.get(text(fields.type).toLowerCase());
      if (!type) throw Error('Choose Multiple choice, Estimate or Tiebreaker. Free-text questions are not supported for this quiz.');
      if ((position === 13) !== (type === 'tiebreaker')) throw Error('Only question 13 must use Tiebreaker. Questions 1–12 must use a regular type.');
      const q = { id: 'q' + String(position).padStart(2, '0'), type, prompt: text(fields.prompt), durationSeconds: defaultQuestionDurationSeconds };
      const options = 'ABCDEF'.split('').map(letter => fields['option' + letter]);
      if (type === 'multiple-choice') {
        const last = options.findLastIndex(option => option !== '');
        if (last < 1 || options.slice(0, last + 1).some(option => option === '')) throw Error('Fill 2–6 answer options from Option A onwards, without gaps.');
        q.options = options.slice(0, last + 1).map(text);
        const letter = text(fields.correctAnswer).toUpperCase();
        if (!/^[A-F]$/.test(letter) || 'ABCDEF'.indexOf(letter) >= q.options.length) throw Error('Correct answer must be the letter of an existing option, e.g. B.');
        q.correctAnswer = 'ABCDEF'.indexOf(letter);
      } else {
        if (options.some(option => option !== '')) throw Error('Clear Option A–F for estimation questions.');
        q.correctAnswer = number(fields.correctAnswer);
      }
      validateQuestion(q, position - 1);
      questions.push(q);
    } catch (error) { errors.push(`Row ${row}: ${error.message}`); }
  }
  if (questions.length !== 13) errors.push('Provide exactly 13 valid questions: 12 regular questions followed by the tiebreaker.');
  if (errors.length) throw new QuestionWorkbookError(errors);
  return validateQuestionBank({ title, questions });
}

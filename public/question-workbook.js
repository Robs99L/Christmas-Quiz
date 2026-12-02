import { validateQuestionBank, validateQuestion } from './question-validation.js';

export const questionColumns = [
  ['position', 'Question no.', 15], ['type', 'Type', 22], ['prompt', 'Question', 65], ['category', 'Category', 30],
  ['durationSeconds', 'Time limit (seconds)', 22],
  ...'ABCDEF'.split('').map(letter => ['option' + letter, 'Option ' + letter, 30]),
  ['correctAnswer', 'Correct answer', 38], ['acceptedAnswers', 'Accepted text alternatives', 55], ['unit', 'Unit', 18], ['explanation', 'Explanation', 70],
];
const labels = { 'multiple-choice': 'Multiple choice', text: 'Text answer', number: 'Estimate', tiebreaker: 'Tiebreaker' };
const types = new Map(Object.entries(labels).flatMap(([key, label]) => [[key, key], [label.toLowerCase(), key]]));
export const templateFilename = 'OPS-PXP-Quiz-Question-Template.xlsx';

export function createQuestionTemplate(config, Workbook) {
  config = validateQuestionBank(config);
  const workbook = new Workbook();
  workbook.creator = 'OPS & PXP Christmas Quiz';
  workbook.title = 'Quiz question upload template';
  const guide = workbook.addWorksheet('Instructions', { views: [{ state: 'frozen', ySplit: 1 }] });
  guide.columns = [{ header: 'Field / step', key: 'field', width: 30 }, { header: 'Instructions', key: 'help', width: 110 }];
  guide.addRows([
    ['Start here', 'Edit the 13 demo rows on the Questions sheet. Replace all demo questions and answers before your event. Keep the sheet name and column headings.'],
    ['Upload', 'Sign in at /admin, choose your .xlsx file under Question upload, review the preview, then select Import 13 questions.'],
    ['When to import', 'Import before starting question 1. Registered players and their teams are preserved. After starting, export results and reset the quiz before replacing questions.'],
    ['Question no.', 'Use every whole number from 1 to 13 exactly once. Rows may be reordered; the importer sorts by this number. Questions 1–12 are regular questions; question 13 is the separate tiebreaker.'],
    ['Type', 'Choose Multiple choice, Text answer, Estimate, or Tiebreaker from the dropdown. Only question 13 may use Tiebreaker.'],
    ['Question', 'Required. Enter 1–500 characters.'],
    ['Category', 'Optional text, at most 80 characters.'],
    ['Time limit (seconds)', 'Required whole number from 5 to 600. Enter an Excel numeric value.'],
    ['Options A–F', 'Multiple choice only: fill 2–6 options from A onwards, without gaps. Each option may contain at most 200 characters. Clear these cells for other question types.'],
    ['Correct answer: choice', 'Enter the letter of the correct option, e.g. B. Do not enter an option number or the option text.'],
    ['Correct answer: text', 'Enter the correct answer, at most 200 characters. Letter case and extra spaces are ignored when scoring. Other typos can be approved by the host.'],
    ['Accepted text alternatives', 'Optional for Text answer only. Separate acceptable answers with | or a line break (Alt+Enter). Up to 20 alternatives, each at most 200 characters. Example: Rudolf | Rudolph the reindeer'],
    ['Correct answer: estimate', 'Enter a real Excel numeric value, e.g. 40075 or 12.5. Numeric formatting is fine. Do not store thousands separators as text. Negative values and decimals are supported.'],
    ['Unit', 'Optional for Estimate and Tiebreaker only, at most 40 characters, e.g. km or seconds.'],
    ['Explanation', 'Optional text shown with the answer reveal, at most 2,000 characters.'],
    ['Formulas / file format', 'Use values, not formulas. Save as .xlsx, at most 2 MB. Macros and .xls files are not supported.'],
    ['Points', 'Multiple choice: 3 points. Text answer: 5 points. Estimates: ranks 1–5 award 5–1 points, with shared ranks for ties. The tiebreaker does not add regular points.'],
    ['Example rows', 'All rows in this template are dummy Christmas quiz content. You may change the types of questions 1–12. Question 13 must remain Tiebreaker.'],
  ].map(([field, help]) => ({ field, help })));
  const sheet = workbook.addWorksheet('Questions', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  sheet.columns = questionColumns.map(([key, header, width]) => ({ key, header, width }));
  sheet.addRows(config.questions.map((q, index) => ({
    position: index + 1, ...q, type: labels[q.type],
    ...Object.fromEntries('ABCDEF'.split('').map((letter, i) => ['option' + letter, q.options?.[i] ?? ''])),
    correctAnswer: q.type === 'multiple-choice' ? 'ABCDEF'[q.correctAnswer] : q.correctAnswer,
    acceptedAnswers: (q.acceptedAnswers || []).join(' | '),
  })));
  sheet.autoFilter = 'A1:O14';
  for (let row = 2; row <= 14; row++) {
    sheet.getCell(`B${row}`).dataValidation = { type: 'list', allowBlank: false, formulae: [row === 14 ? '"Tiebreaker"' : '"Multiple choice,Text answer,Estimate"'], showErrorMessage: true, errorTitle: 'Choose a question type', error: row === 14 ? 'Question 13 must use Tiebreaker.' : 'Choose Multiple choice, Text answer or Estimate.' };
    for (const [column, lower, upper] of [['A', 1, 13], ['E', 5, 600]]) sheet.getCell(`${column}${row}`).dataValidation = { type: 'whole', operator: 'between', allowBlank: false, formulae: [lower, upper], showErrorMessage: true, errorTitle: 'Whole number required', error: `Enter a whole number from ${lower} to ${upper}.` };
  }
  for (const page of [guide, sheet]) {
    page.eachRow((row, index) => {
      row.height = index === 1 ? 32 : page === guide ? 44 : 60;
      row.eachCell({ includeEmpty: true }, cell => {
        cell.alignment = { vertical: 'top', wrapText: true };
        cell.font = { name: 'Calibri', size: 11, ...(index === 1 ? { bold: true, color: { argb: 'FFFFFFFF' } } : {}) };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index === 1 ? 'FF174D3D' : page === sheet && index === 14 ? 'FFF5ECD9' : index % 2 === 0 ? 'FFF0F4EC' : 'FFFFFFFF' } };
      });
    });
  }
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

export function parseQuestionWorkbook(workbook, title = 'OPS & PXP Christmas Quiz 2026') {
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
  const questions = [], positions = new Set();
  for (let row = 2; row <= sheet.rowCount; row++) {
    try {
      const fields = Object.fromEntries(questionColumns.map(([key, label]) => [key, value(sheet.getRow(row).getCell(header.get(label.toLowerCase())))]));
      if (Object.values(fields).every(input => input === '')) continue;
      const position = number(fields.position);
      if (!Number.isInteger(position) || position < 1 || position > 13 || positions.has(position)) throw Error('Use each question number from 1 to 13 exactly once.');
      positions.add(position);
      const type = types.get(text(fields.type).toLowerCase());
      if (!type) throw Error('Choose Multiple choice, Text answer, Estimate or Tiebreaker.');
      if ((position === 13) !== (type === 'tiebreaker')) throw Error('Only question 13 must use Tiebreaker. Questions 1–12 must use a regular type.');
      const q = { id: 'q' + String(position).padStart(2, '0'), type, prompt: text(fields.prompt), durationSeconds: number(fields.durationSeconds) };
      for (const field of ['category', 'unit', 'explanation']) if (fields[field] !== '') q[field] = text(fields[field]);
      const options = 'ABCDEF'.split('').map(letter => fields['option' + letter]);
      if (type === 'multiple-choice') {
        const last = options.findLastIndex(option => option !== '');
        if (last < 1 || options.slice(0, last + 1).some(option => option === '')) throw Error('Fill 2–6 answer options from A onwards, without gaps.');
        q.options = options.slice(0, last + 1).map(text);
        const letter = text(fields.correctAnswer).toUpperCase();
        if (!/^[A-F]$/.test(letter) || 'ABCDEF'.indexOf(letter) > last) throw Error('Correct answer must be the letter of an existing option, e.g. B.');
        q.correctAnswer = 'ABCDEF'.indexOf(letter);
      } else {
        if (options.some(option => option !== '')) throw Error('Clear Option A–F for text and estimation questions.');
        q.correctAnswer = type === 'text' ? text(fields.correctAnswer) : number(fields.correctAnswer);
      }
      if (fields.acceptedAnswers !== '') {
        if (type !== 'text') throw Error('Accepted text alternatives are only allowed for Text answer.');
        q.acceptedAnswers = text(fields.acceptedAnswers).split(/\r?\n|\|/).map(answer => answer.trim()).filter(Boolean);
      }
      if (q.unit && !['number', 'tiebreaker'].includes(type)) throw Error('Unit is only allowed for Estimate and Tiebreaker.');
      validateQuestion(q, position - 1);
      questions.push({ position, ...q });
    } catch (error) { errors.push(`Row ${row}: ${error.message}`); }
  }
  if (questions.length !== 13) errors.push('Provide exactly 13 valid questions, numbered 1–13.');
  if (errors.length) throw new QuestionWorkbookError(errors);
  return validateQuestionBank({ title, questions: questions.sort((a,b) => a.position - b.position) });
}

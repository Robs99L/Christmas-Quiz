import { Workbook } from './vendor/excel.js';
import { parseQuestionWorkbook, QuestionWorkbookError } from './question-workbook.js';

export async function readQuestionFile(file, title) {
  if (!file || !/\.xlsx$/i.test(file.name)) throw new QuestionWorkbookError(['Choose an .xlsx file using the question template.']);
  if (file.size > 2 * 1024 * 1024) throw new QuestionWorkbookError(['The workbook must be no larger than 2 MB.']);
  const workbook = new Workbook();
  try { await workbook.xlsx.load(await file.arrayBuffer()); }
  catch { throw new QuestionWorkbookError(['The file could not be read as an Excel workbook. Save it as .xlsx and try again.']); }
  return parseQuestionWorkbook(workbook, title);
}

import { mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';
import { loadQuestions } from '../server/questions.mjs';
import { createQuestionTemplate, templateFilename } from '../public/question-workbook.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export async function createTemplate() {
  const config = await loadQuestions(resolve(root, 'questions.json'));
  const directory = resolve(root, 'public/assets');
  await mkdir(directory, { recursive: true });
  await createQuestionTemplate(config, ExcelJS.Workbook).xlsx.writeFile(resolve(directory, templateFilename));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await createTemplate();
  console.log(`Question template created: public/assets/${templateFilename}`);
}

import { readdir, readFile } from 'node:fs/promises';
import { SourceTextModule } from 'node:vm';
import { loadQuestions } from '../server/questions.mjs';
const files = [];
async function collect(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await collect(`${path}/${entry.name}`);
    else if (/\.(mjs|js)$/.test(entry.name)) files.push(`${path}/${entry.name}`);
  }
}
for (const directory of ['server', 'public', 'scripts', 'test']) await collect(directory);
for (const file of files) {
  new SourceTextModule(await readFile(file, 'utf8'), { identifier: file });
}
await loadQuestions('questions.json');
console.log(`${files.length} JavaScript files and questions.json checked successfully.`);

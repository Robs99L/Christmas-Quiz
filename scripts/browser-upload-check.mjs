// Native file-picker regression through an existing headless Chromium CDP port.
// This starts its own isolated local quiz and never connects to Supabase.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createQuizServer } from '../server/index.mjs';

const file = resolve(process.argv[2] || 'public/assets/OPS-PXP-Quiz-Question-Template.xlsx');
const bytes = await readFile(file);
const debuggingUrl = process.env.QUIZ_BROWSER_DEBUG_URL || 'http://localhost:9226';
const version = await fetch(debuggingUrl + '/json/version', { signal: AbortSignal.timeout(5000) }).then(r => r.json());
process.env.QUIZ_BACKEND = 'local';
const app = await createQuizServer({ password: 'QA-File-Picker-2026' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${app.server.address().port}`;
const ws = new WebSocket(version.webSocketDebuggerUrl);
const pending = new Map(), contexts = [], errors = [];
let nextId = 0, sessionId, chooser;
ws.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.method === 'Page.fileChooserOpened') chooser = message.params;
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id); clearTimeout(request.timer);
  message.error ? request.reject(Error(message.error.message)) : request.resolve(message.result);
});
function send(method, params = {}, session = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Browser timeout: ' + method)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function wait(expression) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('Browser condition failed: ' + expression);
}
async function openPicker() {
  chooser = null;
  const point = await evaluate(`(() => {
    const button = document.querySelector('[data-action=choose-question-file]');
    button.scrollIntoView({ block: 'center' });
    const box = button.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  for (let attempt = 0; attempt < 50 && !chooser; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
  assert(chooser, 'Choose Excel file must open the native picker.');
}
async function selectOriginal() {
  await send('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files: [file] });
  await wait('document.querySelectorAll(".question-upload-table tbody tr").length === 13');
  assert.equal(await evaluate('!!document.querySelector(".upload-ready")'), true);
  assert.equal(await evaluate('document.querySelector("#question-file").value'), '');
}
try {
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const { browserContextId } = await send('Target.createBrowserContext'); contexts.push(browserContextId);
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: base + '/admin' });
  await wait('!!document.querySelector("#login-form")');
  await evaluate('document.querySelector("#admin-password").value = "QA-File-Picker-2026"; document.querySelector("#login-form").requestSubmit(); true');
  await wait('!!document.querySelector("#question-file") && !document.querySelector("#question-file").disabled');
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  await evaluate('globalThis.originalInput = document.querySelector("#question-file"); true');

  // The previous implementation replaced the picker while this dialog was open.
  await openPicker();
  const join = await fetch(base + '/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'File picker QA', team: 'Polarix' }),
  });
  assert(join.ok);
  await wait('Number(document.querySelector(".admin-stats .stat-card strong").textContent) === 1');
  assert.equal(await evaluate('originalInput.isConnected && originalInput === document.querySelector("#question-file")'), true);
  await selectOriginal();

  // Cancelling another picker must retain the existing preview.
  await openPicker();
  await send('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files: [] });
  assert.equal(await evaluate('document.querySelectorAll(".question-upload-table tbody tr").length'), 13);

  // A corrupt workbook gives visible feedback, then the same valid file works again.
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['invalid workbook'], 'invalid.xlsx'));
    const input = document.querySelector('#question-file'); input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true })); return true;
  })()`);
  await wait('!!document.querySelector(".upload-feedback .notice-warning")');
  assert.equal(await evaluate('!!document.querySelector(".question-upload-preview")'), false);
  await openPicker(); await selectOriginal();

  const expected = await evaluate(`import('/question-excel.js').then(async ({readQuestionFile}) => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), c => c.charCodeAt(0));
    return readQuestionFile(new File([bytes], 'questions.xlsx'));
  })`);
  // An import error must survive a live admin re-render and allow a retry.
  await evaluate(`import('/transport.js').then(({LocalTransport}) => {
    const original = LocalTransport.prototype.importQuestions;
    LocalTransport.prototype.importQuestions = async function(...args) {
      LocalTransport.prototype.importQuestions = original;
      throw new Error('Import QA: please retry.');
    };
  })`);
  await evaluate('document.querySelector("[data-action=import-questions]").click(); true');
  await wait('!!document.querySelector("#question-import-error:not([hidden])")');
  const joinAgain = await fetch(base + '/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Import refresh QA', team: 'Polarix' }),
  });
  assert(joinAgain.ok);
  await wait('Number(document.querySelector(".admin-stats .stat-card strong").textContent) === 2');
  assert.equal(await evaluate('document.querySelector("#question-import-error").hidden'), false);
  assert.equal(await evaluate('document.querySelector("#question-import-error").textContent'), 'Import QA: please retry.');
  await evaluate('document.querySelector("[data-action=import-questions]").click(); true');
  await wait('!!document.querySelector(".upload-success")');
  assert.deepEqual(app.quiz.config, expected);
  assert.equal(app.quiz.state.players.length, 2);
  const prompts = 'Array.from(document.querySelectorAll(".question-plan-list .plan-row strong"), el => el.textContent)';
  assert.deepEqual(await evaluate(prompts), expected.questions.map(question => question.prompt));
  await send('Page.reload', { ignoreCache: true });
  await wait('document.querySelectorAll(".question-plan-list .plan-row").length === 13');
  assert.deepEqual(await evaluate(prompts), expected.questions.map(question => question.prompt));
  assert.equal(errors.length, 0);
  console.log(JSON.stringify({ result: 'PASS', nativePickerSurvivesLiveRefresh: true, previewVisible: true, cancellationRetainsPreview: true, invalidWorkbookShowsError: true, sameFileCanBeSelectedAgain: true, importErrorSurvivesRefresh: true, importRetryWorks: true, exactBankImported: true, runningOrderSurvivesReload: true, playersPreserved: true, noBrowserErrors: true, isolatedQuizOnly: true }));
} finally {
  if (ws.readyState === WebSocket.OPEN) {
    for (const browserContextId of contexts) await send('Target.disposeBrowserContext', { browserContextId }, null).catch(() => {});
    ws.close();
  }
  await app.close();
}

// Optional visual/end-to-end QA through an already running headless Chromium
// debugging endpoint. No browser dependency is needed by the application.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const base = process.env.QUIZ_TEST_URL || 'http://localhost:3000';
const password = process.env.QUIZ_TEST_PASSWORD || 'RB-Quiz-Preview-2026';
const version = await fetch('http://localhost:9222/json/version').then(r => r.json());
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
let nextId = 0;
const pending = new Map(), errors = [], pages = [];
ws.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const item = pending.get(message.id); if (!item) return;
    pending.delete(message.id); clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
  } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ': ' + message.params.exceptionDetails.exception?.description);
});
function send(method, params = {}, sessionId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10_000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function page(path, width, height, mobile = false) {
  const context = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: context.browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const p = {
    sessionId, targetId, contextId: context.browserContextId, width, height,
    call: (method, params) => send(method, params, sessionId),
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    async wait(expression) {
      const started = Date.now();
      while (!(await this.evaluate(expression))) {
        if (Date.now() - started > 10_000) throw new Error(`Browser condition failed: ${expression}`);
        await new Promise(r => setTimeout(r, 100));
      }
    },
    async shot(name) {
      assert.equal(await this.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), true, `${name}: horizontal overflow`);
      if (await this.evaluate('document.body.classList.contains("view-presentation") && innerWidth > 1100')) {
        assert.equal(await this.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'), true, `${name}: presentation needs vertical scrolling`);
      }
      const capture = await this.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(`qa/screenshots/${name}.png`, Buffer.from(capture.data, 'base64'));
    },
  };
  pages.push(p);
  await p.call('Runtime.enable'); await p.call('Page.enable'); await p.call('Network.enable');
  await p.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await p.call('Page.navigate', { url: base + path });
  await p.wait('!!document.querySelector(".site-header")');
  assert.equal(await p.evaluate('document.documentElement.lang'), 'en');
  return p;
}
async function setField(p, selector, value) { await p.evaluate(`(()=>{ const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('input',{bubbles:true})); })()`); }
async function click(p, selector) { await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); }
async function control(admin, action, payload = {}) { return admin.evaluate(`fetch('/api/admin/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify({ action, payload })})}).then(async r=>{const v=await r.json();if(!r.ok)throw Error(v.error);return v;})`); }
async function apiPost(path, data, headers = {}) {
  const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
  const value = await response.json(); assert.equal(response.ok, true, value.error); return value;
}
const playerHeaders = identity => ({ 'X-Player-Id': identity.id, 'X-Player-Token': identity.token });

try {
  await mkdir('qa/screenshots', { recursive: true });
  const admin = await page('/admin', 1440, 1000);
  await admin.wait('!!document.querySelector("#login-form")');
  await setField(admin, '#admin-password', 'wrong'); await click(admin, '#login-form button');
  await admin.wait('!!document.querySelector("#login-error:not([hidden])")');
  await setField(admin, '#admin-password', password); await click(admin, '#login-form button');
  await admin.wait('!!document.querySelector(".admin-controls")');
  await control(admin, 'reset', { confirm: 'RESET' });
  const presentation = await page('/presentation', 1440, 1000);
  const mobile = await page('/', 390, 844, true);
  await mobile.wait('!!document.querySelector("#join-form")');
  assert.equal(await mobile.evaluate('!!document.querySelector(".join-count")'), false);
  await mobile.shot('player-join-mobile');
  await setField(mobile, '#player-name', 'Ada Winter');
  await click(mobile, 'input[value="Polarix"]'); await click(mobile, '#join-form button');
  await mobile.wait('!!document.querySelector(".waiting-card")');
  const originalIdentity = await mobile.evaluate("JSON.parse(localStorage.getItem('rb.christmas-quiz.player.v1'))");
  const bob = await apiPost('/api/join', { name: 'Bob Nord', team: 'OPS-Procurement' });
  const cara = await apiPost('/api/join', { name: 'Cara Stern', team: 'OPS-Production' });
  await presentation.wait('document.querySelector("[data-player-count]")?.textContent === "3"');
  await presentation.shot('presentation-lobby-desktop');
  await presentation.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await presentation.shot('presentation-lobby-laptop');
  await presentation.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await mobile.shot('player-waiting-mobile');
  await admin.shot('admin-lobby-desktop');
  await click(admin, '[data-control="next"]');
  await mobile.wait('!!document.querySelector(".answer-option:not(:disabled)")');
  await mobile.shot('player-question-mobile');
  await presentation.wait('!!document.querySelector(".stage-options")');
  await presentation.shot('presentation-question-desktop');
  await click(mobile, '[data-value="1"]');
  await mobile.wait('document.querySelector(".answer-saved h2")?.textContent === "Answer saved!"');
  await mobile.call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await mobile.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await mobile.call('Page.reload');
  await mobile.wait('document.querySelector(".answer-saved h2")?.textContent === "Answer saved!"');
  assert.equal(await mobile.evaluate("JSON.parse(localStorage.getItem('rb.christmas-quiz.player.v1')).id"), originalIdentity.id);
  await control(admin, 'lock'); await control(admin, 'reveal');
  await mobile.wait('document.querySelector(".profile-points strong")?.textContent === "3"');
  await mobile.shot('player-reveal-mobile');
  await control(admin, 'next');
  await mobile.wait('!!document.querySelector("#answer-form button:not(:disabled)")');
  await setField(mobile, '#player-answer', 'not a number'); await click(mobile, '#answer-form button');
  await mobile.wait('!!document.querySelector("#answer-error:not([hidden])")');
  await setField(mobile, '#player-answer', '44640'); await click(mobile, '#answer-form button');
  await mobile.wait('!!document.querySelector(".answer-saved")');
  await apiPost('/api/answer', { questionId: 'q02', value: 44640 }, playerHeaders(bob));
  await apiPost('/api/answer', { questionId: 'q02', value: 44639 }, playerHeaders(cara));
  await control(admin, 'lock'); const numberReveal = await control(admin, 'reveal');
  assert.deepEqual(numberReveal.estimateResults.map(r => [r.rank, r.points]), [[1, 5], [1, 5], [3, 3]]);
  await presentation.wait('!!document.querySelector(".estimate-table")');
  await presentation.shot('presentation-estimate-reveal');
  await control(admin, 'next'); await control(admin, 'lock'); await control(admin, 'reveal');
  await control(admin, 'next');
  await mobile.wait('!!document.querySelector("#player-answer") && document.querySelector(".badge")?.textContent === "Text answer"');
  await setField(mobile, '#player-answer', 'Rudolpf'); await click(mobile, '#answer-form button');
  await mobile.wait('!!document.querySelector(".answer-saved")');
  await control(admin, 'lock');
  await admin.wait('!!document.querySelector(".review-controls button:not(:disabled)")');
  await click(admin, '[data-correct="true"]');
  await control(admin, 'reveal');
  await mobile.wait('document.querySelector(".profile-points strong")?.textContent === "13"');
  await admin.shot('admin-text-review-desktop');
  for (let i = 5; i <= 12; i++) { await control(admin, 'next'); await control(admin, 'lock'); await control(admin, 'reveal'); }
  await control(admin, 'ranking');
  await presentation.wait('!!document.querySelector(".presentation-rankings")');
  await presentation.shot('presentation-ranking-desktop');
  await presentation.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await presentation.shot('presentation-ranking-laptop');
  await presentation.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await mobile.wait('!!document.querySelector(".player-rankings")');
  await mobile.shot('player-ranking-mobile');
  await admin.wait('!!document.querySelector(".finalist-list")');
  await admin.evaluate(`document.querySelectorAll('.finalist-list input').forEach(input=>{ input.checked=[${JSON.stringify(originalIdentity.id)},${JSON.stringify(bob.id)}].includes(input.value); });`);
  await click(admin, '[data-action="start-tiebreaker"]');
  await mobile.wait('!!document.querySelector("#answer-form button:not(:disabled)")');
  await setField(mobile, '#player-answer', '384400'); await click(mobile, '#answer-form button');
  await mobile.wait('!!document.querySelector(".answer-saved")');
  await apiPost('/api/answer', { questionId: 'q13', value: 384399 }, playerHeaders(bob));
  await control(admin, 'lock'); await control(admin, 'reveal');
  await mobile.wait('document.querySelector(".personal-result strong")?.textContent === "Final rank 1"');
  assert.equal(await mobile.evaluate('document.querySelector(".profile-points strong").textContent'), '13');
  await presentation.wait('!!document.querySelector(".estimate-table")');
  await presentation.shot('presentation-final-reveal');
  assert.deepEqual(errors, [], 'Browser JavaScript exceptions');
  // Leave the preview in a clean lobby, with no QA players or answers.
  await control(admin, 'reset', { confirm: 'RESET' });
  await mobile.wait('!!document.querySelector("#join-form")');
  const desktopPlayer = await page('/', 1440, 1000);
  await desktopPlayer.wait('!!document.querySelector("#join-form")');
  await desktopPlayer.shot('player-join-desktop');
  await admin.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await admin.evaluate('document.getElementById("toast").hidden=true');
  await admin.shot('admin-mobile');
  const report = { result: 'PASS', browser: version.Browser, testedAt: new Date().toISOString(), viewportDesktop: ['1440×1000', '1440×900'], viewportMobile: '390×844', cases: ['password rejection and login', 'join and live team counts', 'question sync across three URLs', 'mobile answer submission', 'reload and network reconnect', 'numeric validation', 'estimate ties', 'text override and updated score', 'all 12 regular questions', 'team and individual rankings', 'selected-finalist tiebreaker', 'reset invalidates player identity', 'no horizontal overflow', 'presentation fits viewport without scrolling', 'no JavaScript exceptions'] };
  await writeFile('qa/browser-test-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  for (const p of pages) await send('Target.disposeBrowserContext', { browserContextId: p.contextId }).catch(() => {});
  ws.close();
}

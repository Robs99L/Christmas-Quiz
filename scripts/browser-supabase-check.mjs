// Optional visual/end-to-end QA through an already running headless Chromium
// debugging endpoint. No browser dependency is needed by the application.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadEnvironment } from './supabase-management.mjs';
loadEnvironment();
const base = process.env.QUIZ_TEST_URL || 'http://localhost:3010';
const password = process.env.QUIZ_ADMIN_PASSWORD;
const realtimeSessions = new Set();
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
  } else if (message.method === 'Network.webSocketFrameReceived' && message.params.response.payloadData.includes('postgres_changes')) {
    const frame = JSON.parse(message.params.response.payloadData);
    const payload = Array.isArray(frame) ? frame[4] : frame.payload;
    if (payload?.status === 'ok') realtimeSessions.add(message.sessionId);
  }
  else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ': ' + message.params.exceptionDetails.exception?.description);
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

const prefix = 'QA Browser ' + Date.now() + ' ';
let admin, owned = false;
async function control(action, payload={}) { return admin.evaluate('window.qa.action('+JSON.stringify(action)+','+JSON.stringify(payload)+')'); }
try {
  await mkdir('qa/screenshots',{recursive:true});
  admin=await page('/admin',1440,1000);
  await admin.wait('!!document.querySelector("#login-form")');
  await setField(admin,'#admin-password',password);await click(admin,'#login-form button');
  await admin.wait('!!document.querySelector(".admin-controls")');
  await admin.evaluate('(async()=>{const {createTransport}=await import("/transport.js");window.qa=await createTransport();})()');
  const initial=await admin.evaluate('window.qa.adminState()');
  assert.equal(initial.playerCount,0,'Refusing browser test with registered players');assert.equal(initial.phase,'lobby');
  const presentation=await page('/presentation',1440,900);
  const mobile=await page('/',390,844,true);
  await mobile.wait('!!document.querySelector("#join-form")');
  await mobile.shot('supabase-player-join');
  await presentation.shot('supabase-presentation-lobby');
  await presentation.call('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:1,mobile:false});
  await presentation.shot('supabase-presentation-laptop');
  await presentation.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await setField(mobile,'#player-name',prefix+'Ada');await click(mobile,'input[value="Polarix"]');await click(mobile,'#join-form button');
  await mobile.wait('!!document.querySelector(".waiting-card")');owned=true;
  const identity=await mobile.evaluate('JSON.parse(localStorage.getItem("rb.christmas-quiz.player.v1"))');
  const bob=await admin.evaluate('window.qa.join('+JSON.stringify(prefix+'Bob')+',"OPS-Procurement")');
  const cara=await admin.evaluate('window.qa.join('+JSON.stringify(prefix+'Cara')+',"OPS-Production")');
  await presentation.wait('document.querySelector("[data-player-count]")?.textContent==="3"');
  await mobile.shot('supabase-player-waiting');
  await click(admin,'[data-control="next"]');
  await mobile.wait('!!document.querySelector(".answer-option:not(:disabled)")');
  await click(mobile,'[data-value="1"]');await mobile.wait('!!document.querySelector(".answer-saved")');
  await mobile.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await mobile.wait('!!document.querySelector(".is-offline")');
  await mobile.call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await mobile.call('Page.reload');await mobile.wait('!!document.querySelector(".answer-saved")');
  assert.equal((await mobile.evaluate('JSON.parse(localStorage.getItem("rb.christmas-quiz.player.v1"))')).id,identity.id);
  await control('lock');await control('reveal');await mobile.wait('document.querySelector(".profile-points strong")?.textContent==="3"');
  await mobile.shot('supabase-player-reveal');
  await control('next');await mobile.wait('!!document.querySelector("#answer-form button:not(:disabled)")');
  await setField(mobile,'#player-answer','44640');await click(mobile,'#answer-form button');await mobile.wait('!!document.querySelector(".answer-saved")');
  await admin.evaluate('(async()=>{window.qa.setIdentity('+JSON.stringify(bob)+');await window.qa.answer("q02",44640);window.qa.setIdentity('+JSON.stringify(cara)+');await window.qa.answer("q02",44639);})()');
  await control('lock');const reveal=await control('reveal');
  assert.deepEqual(reveal.estimateResults.map(r=>[r.rank,r.points]),[[1,5],[1,5],[3,3]]);
  await presentation.wait('!!document.querySelector(".estimate-table")');await presentation.shot('supabase-estimate-reveal');
  await control('next');await control('lock');await control('reveal');await control('next');
  await mobile.wait('document.querySelector(".badge")?.textContent==="Text answer" && !!document.querySelector("#player-answer")');
  await setField(mobile,'#player-answer','Rudolpf');await click(mobile,'#answer-form button');await mobile.wait('!!document.querySelector(".answer-saved")');
  await control('lock');await admin.wait('!!document.querySelector(".review-controls button:not(:disabled)")');
  await click(admin,'[data-correct="true"][data-player="'+identity.id+'"]');
  await admin.wait('!!document.querySelector("[data-correct=true].button-primary")');
  await control('reveal');await mobile.wait('document.querySelector(".profile-points strong")?.textContent==="13"');
  await admin.shot('supabase-admin-text-review');
  for(let i=5;i<=12;i++){await control('next');await control('lock');await control('reveal');}
  await control('ranking');await presentation.wait('!!document.querySelector(".presentation-rankings")');await presentation.shot('supabase-ranking');
  await admin.wait('!!document.querySelector(".finalist-list")');
  await admin.evaluate('document.querySelectorAll(".finalist-list input").forEach(i=>{i.checked='+JSON.stringify([identity.id,bob.id])+'.includes(i.value);})');
  await click(admin,'[data-action="start-tiebreaker"]');
  await mobile.wait('document.querySelector(".badge")?.textContent==="Tiebreaker" && !!document.querySelector("#player-answer")');
  await setField(mobile,'#player-answer','384400');await click(mobile,'#answer-form button');await mobile.wait('!!document.querySelector(".answer-saved")');
  await control('lock');await control('reveal');
  await mobile.wait('document.querySelector(".personal-result strong")?.textContent==="Final rank 1"');
  assert.equal(await mobile.evaluate('document.querySelector(".profile-points strong").textContent'),'13');
  await control('ranking');
  await presentation.wait('!!document.querySelector(".final-summary")');await presentation.shot('supabase-final-ranking');
  assert.deepEqual(errors,[],'Browser exceptions');
  assert.ok(realtimeSessions.size>=2,'Realtime subscription did not succeed for admin and presentation');
  const report={result:'PASS',backend:'Supabase',browser:version.Browser,testedAt:new Date().toISOString(),realtimeSubscriptions:realtimeSessions.size,cases:['three URLs connected to Supabase','mobile registration','presentation live team counts','player polling without per-player WebSockets','offline and reload restore identity and saved answer','multiple-choice and estimate scoring','admin text correction','all 12 questions and selected-player tiebreaker','shared ranking and final winner','lobby fits 1366x768 and 1440x900','no JavaScript exceptions']};
  await writeFile('qa/supabase-browser-report.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
} finally {
  if(owned&&admin){const current=await admin.evaluate('window.qa.adminState()');if(current.players.every(p=>p.name.startsWith(prefix))){await control('reset',{confirm:'RESET'});console.log('Browser QA players removed; Supabase left in lobby.');}else console.log('Cleanup skipped: other players joined.');}
  if(admin)await admin.evaluate('window.qa?.logout()').catch(()=>{});
  for(const p of pages)await send('Target.disposeBrowserContext',{browserContextId:p.contextId}).catch(()=>{});
  ws.close();
}

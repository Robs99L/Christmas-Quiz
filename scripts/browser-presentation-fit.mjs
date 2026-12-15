// Isolated visual regression checks against the actual frontend and CSS.
// Requires a dedicated headless Chromium debugging endpoint on port 9226.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createQuizServer } from '../server/index.mjs';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { phaseLabel } from '../public/ui.js';

process.env.QUIZ_BACKEND = 'local';
const version = await fetch(`${process.env.QUIZ_BROWSER_DEBUG_URL || 'http://localhost:9226'}/json/version`).then(r => r.json());
const app = await createQuizServer();
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${app.server.address().port}`;
const ws = new WebSocket(version.webSocketDebuggerUrl);
let nextId = 0, browserContextId;
const pending = new Map(), browserErrors = [], results = [];
ws.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.text);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id); clearTimeout(request.timer);
  if (message.error) request.reject(Error(message.error.message));
  else request.resolve(message.result);
});
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`Browser timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(sessionId, expression) {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
async function wait(sessionId, expression) {
  for (let i = 0; i < 100; i++) {
    if (await evaluate(sessionId, expression)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(`Browser condition failed: ${expression}`);
}
const bank = await loadQuestions('questions.json');
const quiz = new Quiz(structuredClone(bank));
for (let i = 0; i < 16; i++) quiz.join(`Participant ${i + 1}`, TEAMS[i % TEAMS.length]);
const cases = [];
for (let i = 0; i < 13; i++) {
  quiz.control(i === 12 ? 'tiebreaker' : 'next');
  cases.push({ name: quiz.question.id, state: quiz.snapshot() });
  for (const player of quiz.state.players) quiz.submit(player, quiz.question.id, quiz.question.correctAnswer);
  quiz.control('lock'); cases.push({ name: quiz.question.id, state: quiz.snapshot() });
  quiz.control('reveal'); cases.push({ name: quiz.question.id, state: quiz.snapshot() });
  if (i === 11 || i === 12) {
    quiz.control('ranking'); cases.push({ name: quiz.question.id, state: quiz.snapshot() });
  }
}
const text = length => 'A complete answer with details about the Christmas quiz and every team. '.repeat(50).slice(0, length);
for (const count of [2, 4, 6]) {
  for (const phase of ['question', 'locked', 'reveal']) {
    const state = structuredClone(cases[0].state);
    state.phase = phase;
    state.question = { ...bank.questions[0], prompt: text(500), category: text(80), options: Array.from({ length: count }, (_, i) => `${i + 1}: ${text(497)}`), correctAnswer: count - 1, explanation: text(2000) };
    cases.push({ name: `maximum-${count}-options`, state });
  }
}
for (const type of ['text', 'number']) {
  for (const phase of ['question', 'locked', 'reveal']) {
    const state = structuredClone(cases.find(c => c.state.question.type === 'number' && c.state.phase === 'reveal').state);
    state.phase = phase;
    state.question = { id: `maximum-${type}`, type, prompt: text(500), durationSeconds: 60, category: text(80), unit: text(40), explanation: text(2000), correctAnswer: type === 'text' ? text(200) : Number.MAX_SAFE_INTEGER };
    state.estimateResults = type === 'number' && phase === 'reveal' ? state.estimateResults.map(result => ({ ...result, name: text(64), value: Number.MAX_SAFE_INTEGER, difference: Number.MAX_SAFE_INTEGER })) : [];
    cases.push({ name: `maximum-${type}`, state });
  }
}
for (const phase of ['question', 'reveal']) {
  const state = structuredClone(cases[0].state);
  state.phase = phase;
  state.question = { ...bank.questions[0], prompt: 'W'.repeat(500), options: Array(6).fill('W'.repeat(500)), explanation: 'W'.repeat(2000) };
  cases.push({ name: 'unbroken-text', state });
}

try {
  if (ws.readyState !== WebSocket.OPEN) await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  ({ browserContextId } = await send('Target.createBrowserContext'));
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url: `${base}/presentation` }, sessionId);
  await wait(sessionId, '!!document.querySelector(".connection.is-live")');
  await evaluate(sessionId, `document.fonts.ready.then(async()=>{ window.qaPresentation = await import('/presentation.js'); window.qaFit = await import('/presentation-fit.js'); })`);
  await mkdir('qa/screenshots', { recursive: true });
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [1024, 600], [800, 900], [390, 844]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    for (const item of cases) {
      // Ranking frames on phones have a separate layout; this test covers all
      // question frames there and also checks projector rankings for regression.
      if (width <= 800 && (item.state.phase === 'ranking' || item.state.tiebreakerResults)) continue;
      const metrics = await evaluate(sessionId, `(()=>{
        const state = ${JSON.stringify(item.state)};
        const root = document.querySelector('#app');
        root.innerHTML = qaPresentation.presentationView({ state, connected: true });
        root.querySelectorAll('[data-seconds]').forEach(el=>el.textContent='30');
        qaFit.fitPresentation(root);
        const stage = root.querySelector('.question-stage');
        const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        const inside = (r,b) => r.left >= b.left-1 && r.top >= b.top-1 && r.right <= b.right+1 && r.bottom <= b.bottom+1;
        const clipped = [];
        const inspectText = () => {
          if (!stage) return;
          for (const el of root.querySelectorAll('.question-stage > h1,.stage-option > strong,.question-stage .solution p,.question-stage .solution h2,.question-category,.stage-input-hint strong,.stage-input-hint p,.stage-bottom,.table-scroll td,.table-scroll th,.team-ranking .team-name > strong,.team-ranking .team-score > strong')) {
            if (!el.getClientRects().length) continue;
            const range = document.createRange(); range.selectNodeContents(el);
            const bounds = el.closest('.team-row,.stage-option,td,th')?.getBoundingClientRect() || stage.getBoundingClientRect();
            if ([...range.getClientRects()].some(r => !inside(r,bounds) || !inside(r,viewport))) clipped.push((el.className || el.tagName)+': '+el.textContent.slice(0,60));
          }
        };
        inspectText();
        const groups = [...root.querySelectorAll('[data-estimate-pages],[data-explanation-pages]')];
        qaPresentation.updatePresentationPages(document.createElement('div'),0);
        const totalPages = Math.max(1,...groups.map(group=>group.children.length));
        for(let i=0;i<totalPages;i++) {
          qaPresentation.updatePresentationPages(root,i*10000);
          inspectText();
          if(stage && stage.scrollHeight>stage.clientHeight+1) clipped.push('paged stage');
        }
        qaPresentation.updatePresentationPages(root,0);
        const explanation = root.querySelector('[data-explanation-pages]')?.textContent;
        const estimateCount = root.querySelectorAll('[data-estimate-page] tbody tr').length;
        const scrolling = [...root.querySelectorAll('.question-stage,.stage-options,.table-scroll')].filter(el => el.scrollHeight > el.clientHeight+1 || el.scrollWidth > el.clientWidth+1).map(el=>el.className);
        const panelsVisible = [...root.querySelectorAll('.panel')].every(el => inside(el.getBoundingClientRect(),viewport));
        const options = [...root.querySelectorAll('.stage-option > strong')].map(el=>el.textContent);
        const hiddenContent = [...root.querySelectorAll('.question-stage > h1,.stage-option > strong')].filter(el => !el.getClientRects().length || getComputedStyle(el).visibility==='hidden' || getComputedStyle(el).opacity==='0').map(el=>el.textContent);
        const prompt = root.querySelector('.question-stage > h1')?.textContent;
        scrollTo(100,100);
        const moved = scrollX + scrollY;
        return { prompt, options, explanation, estimateCount, totalPages, clipped, scrolling, panelsVisible, moved, hiddenContent, scale: stage ? Number(stage.style.getPropertyValue('--question-scale')) : null,
          fontSize: root.querySelector('.stage-option > strong') ? parseFloat(getComputedStyle(root.querySelector('.stage-option > strong')).fontSize) : null,
          horizontalOverflow: document.documentElement.scrollWidth > innerWidth+1,
          verticalOverflow: document.documentElement.scrollHeight > innerHeight+1 };
      })()`);
      const {prompt,options,explanation,...layout} = metrics;
      const result = { width, height, question: item.name, phase: item.state.phase, ...layout };
      results.push(result);
      const label = `${item.name}/${item.state.phase} at ${width}x${height}`;
      if (metrics.prompt !== undefined) {
        assert.equal(metrics.prompt, item.state.question.prompt, label);
        assert.deepEqual(metrics.options, item.state.question.options || [], label);
      }
      if (metrics.explanation !== undefined) assert.equal(metrics.explanation, item.state.question.explanation, `${label}: full explanation`);
      if (metrics.estimateCount) assert.equal(metrics.estimateCount,item.state.estimateResults.length,`${label}: all estimates`);
      assert.deepEqual(metrics.clipped, [], `${label}: clipped text`);
      assert.deepEqual(metrics.hiddenContent, [], `${label}: hidden question or answer option`);
      assert.deepEqual(metrics.scrolling, [], `${label}: scrollable question region`);
      assert(metrics.panelsVisible, `${label}: panel outside viewport`);
      assert(!metrics.horizontalOverflow && !metrics.verticalOverflow && !metrics.moved, `${label}: page requires scrolling`);
      if (width === 1280 && ['q01', 'q02', 'maximum-6-options'].includes(item.name) && item.state.phase === 'reveal') {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
        await writeFile(`qa/screenshots/presentation-fit-${item.name}-${width}x${height}.png`, Buffer.from(shot.data, 'base64'));
      }
    }
  }
  // Resize an existing long question through the real application's resize
  // listener, without calling the fitting helper from the test.
  const state = cases.find(c => c.name === 'maximum-6-options' && c.state.phase === 'reveal').state;
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await evaluate(sessionId, `document.querySelector('#app').innerHTML=qaPresentation.presentationView({state:${JSON.stringify(state)},connected:true});qaFit.fitPresentation(document.querySelector('#app'));true`);
  for (const [width,height] of [[1280,720],[1024,600],[1920,1080]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    await wait(sessionId, '(()=>{const s=document.querySelector(".question-stage");return s&&s.scrollHeight<=s.clientHeight+1})()');
  }
  // Exercise real backend broadcasts and the application's automatic fit, with
  // no direct presentation rendering or fitting calls from the test.
  const liveResults = [];
  for (const [width,height] of [[1366,768],[1024,600]]) {
    app.quiz.control('reset',{confirm:'RESET'});
    for (let i=0;i<16;i++) app.quiz.join(`Live participant ${i+1}`,TEAMS[i%TEAMS.length]);
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false},sessionId);
    await send('Page.reload',{ignoreCache:true},sessionId);
    await wait(sessionId,'!!document.querySelector(".connection.is-live")');
    await evaluate(sessionId,'document.fonts.ready');
    for (let round=0;round<13;round++) {
      app.quiz.control(round===12?'tiebreaker':'next');
      for (const phase of ['question','locked','reveal']) {
        if (phase==='locked') {
          for (const player of app.quiz.state.players) app.quiz.submit(player,app.quiz.question.id,app.quiz.question.correctAnswer);
          app.quiz.control('lock');
        } else if (phase==='reveal') app.quiz.control('reveal');
        const finalResults=round===12&&phase==='reveal';
        const prompt=app.quiz.question.prompt;
        await wait(sessionId,finalResults?'!!document.querySelector(".tiebreaker-results--presentation")':`document.querySelector('.question-stage > h1')?.textContent===${JSON.stringify(prompt)}&&document.querySelector('.stage-bottom')?.textContent.includes(${JSON.stringify(phaseLabel(phase))})`);
        const metrics=await evaluate(sessionId,`(()=>{
          const root=document.querySelector('#app'),stage=root.querySelector('.question-stage'),clipped=[],hidden=[];
          const inside=(r,b)=>r.left>=b.left-1&&r.top>=b.top-1&&r.right<=b.right+1&&r.bottom<=b.bottom+1;
          const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
          for(const el of root.querySelectorAll('.question-stage > h1,.stage-option > strong,.solution p,.solution h2,.question-category,.stage-input-hint strong,.stage-input-hint p,.stage-bottom,.table-scroll td,.table-scroll th')) {
            if(!el.getClientRects().length){if(el.matches('.question-stage > h1,.stage-option > strong'))hidden.push(el.textContent);continue;}
            const range=document.createRange();range.selectNodeContents(el);
            const bounds=el.closest('.stage-option,td,th')?.getBoundingClientRect()||stage.getBoundingClientRect();
            if([...range.getClientRects()].some(r=>!inside(r,bounds)||!inside(r,viewport)))clipped.push(el.textContent.slice(0,60));
          }
          const scrolling=[...root.querySelectorAll('.question-stage,.stage-options,.table-scroll')].filter(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1).map(el=>el.className);
          scrollTo(100,100);
          return{prompt:stage?.querySelector('h1')?.textContent,options:[...root.querySelectorAll('.stage-option > strong')].map(el=>el.textContent),clipped,hidden,scrolling,panelsVisible:[...root.querySelectorAll('.panel')].every(el=>inside(el.getBoundingClientRect(),viewport)),pageOverflow:document.documentElement.scrollHeight>innerHeight+1||document.documentElement.scrollWidth>innerWidth+1,moved:scrollX+scrollY};
        })()`);
        const label=`Live ${app.quiz.question.id}/${phase} at ${width}x${height}`;
        if(!finalResults){assert.equal(metrics.prompt,prompt,label);assert.deepEqual(metrics.options,app.quiz.question.options||[],label);}
        assert.deepEqual(metrics.clipped,[],`${label}: clipped text`);
        assert.deepEqual(metrics.hidden,[],`${label}: hidden text`);
        assert.deepEqual(metrics.scrolling,[],`${label}: scrollable question region`);
        assert(metrics.panelsVisible&&!metrics.pageOverflow&&!metrics.moved,`${label}: scrolling or offscreen panels`);
        liveResults.push({width,height,question:app.quiz.question.id,phase,...metrics});
        if(phase==='reveal') {
          const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId);
          await writeFile(`qa/screenshots/presentation-live-${app.quiz.question.id}-${width}x${height}.png`,Buffer.from(shot.data,'base64'));
        }
      }
    }
  }
  assert.deepEqual(browserErrors, []);
  const report = { result: 'PASS', cases: results.length, liveCases: liveResults.length, resizeChecks: 3, browserErrors, results, liveResults };
  await writeFile('qa/presentation-fit-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, cases: report.cases, liveCases: report.liveCases, resizeChecks: report.resizeChecks, browserErrors }, null, 2));
} finally {
  if (browserContextId) await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  ws.close(); app.server.closeAllConnections(); await app.close();
}

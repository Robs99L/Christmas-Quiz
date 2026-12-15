// Exercise the current frontend, redirecting every quiz request to a disposable backend.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { createQuizServer } from '../server/index.mjs';
import { parseQuestionWorkbook } from '../public/question-workbook.js';
import ExcelJS from 'exceljs';
import { teamLabel } from '../public/ui.js';

process.env.QUIZ_TEST_MIGRATION ||= 'supabase/migrations/202612150001_all_player_tiebreaker.sql,supabase/migrations/202612150002_registration_before_start.sql,supabase/migrations/202612150003_pa_group_functions_team.sql';
const c=await createSupabaseTestCopy();
process.env.QUIZ_BACKEND='supabase';
const app=process.env.QUIZ_TEST_URL ? null : await createQuizServer();
if(app)await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
const base=process.env.QUIZ_TEST_URL || `http://127.0.0.1:${app.server.address().port}`;
const file=process.argv[2] || 'public/assets/OPS-PXP-Quiz-Question-Template.xlsx';
const version=await fetch('http://localhost:9226/json/version').then(r=>r.json());
const ws=new WebSocket(version.webSocketDebuggerUrl), pending=new Map(),pages=[],errors=[],cases=[];
let nextId=0,downloadCount=0;
ws.addEventListener('message',event=>{
  const m=JSON.parse(event.data),r=pending.get(m.id);
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);
  if(m.method==='Browser.downloadProgress' && m.params.state==='completed')downloadCount++;
  if(r){pending.delete(m.id);clearTimeout(r.timer);m.error?r.reject(Error(m.error.message)):r.resolve(m.result);}
});
function send(method,params={},sessionId){return new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser timeout: '+method));},20000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});}
async function page(path,width,height,backendOffline=false){
  const {browserContextId}=await send('Target.createBrowserContext');
  const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const p={contextId:browserContextId,sessionId,call:(method,params)=>send(method,params,sessionId),
    async evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;},
    async wait(expression){for(let i=0;i<250;i++){if(await this.evaluate(expression))return;await new Promise(r=>setTimeout(r,100));}throw Error('Browser condition failed: '+expression);},
    async fit(name){assert.equal(await this.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),true,name+': horizontal overflow');if(path==='/presentation')assert.equal(await this.evaluate('document.documentElement.scrollHeight<=innerHeight+1'),true,name+': vertical overflow');const shot=await this.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile('qa/screenshots/full-'+name+'.png',Buffer.from(shot.data,'base64'));}
  };
  pages.push(p);await p.call('Runtime.enable');await p.call('Page.enable');await p.call('Network.enable');await p.call('DOM.enable');
  // The real frontend and its transport run unchanged. Only the test browser's
  // networking is redirected; no production registration or admin action is sent.
  await p.call('Page.addScriptToEvaluateOnNewDocument',{source:`{
    const root=${JSON.stringify(c.url+'/rest/v1/')},prefix=${JSON.stringify(c.prefix)};
    globalThis.testBackendOffline=${backendOffline};
    const originalFetch=globalThis.fetch;
    globalThis.fetch=function(resource,options){
      const url=typeof resource==='string'?resource:resource.url;
      if(url?.startsWith(root)){
        if(globalThis.testBackendOffline) return Promise.reject(new TypeError('Simulated backend outage.'));
        const mapped=url.replace('/rpc/quiz_','/rpc/'+prefix).replace('/quiz_live?','/'+prefix+'live?');
        if(mapped===url)throw Error('Unmapped quiz request blocked by test.');
        globalThis.mappedQuizCalls=(globalThis.mappedQuizCalls||0)+1;
        return originalFetch.call(this,resource instanceof Request?new Request(mapped,resource):mapped,options);
      }
      return originalFetch.call(this,resource,options);
    };
    const originalSend=WebSocket.prototype.send;
    WebSocket.prototype.send=function(data){return originalSend.call(this,typeof data==='string'?data.replaceAll('"table":"quiz_live"','"table":"'+prefix+'live"'):data);};
    const originalUrl=URL.createObjectURL;
    URL.createObjectURL=function(blob){globalThis.lastDownloadBlob=blob;return originalUrl.call(this,blob);};
  }`});
  await p.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
  await p.call('Page.navigate',{url:base+path});await p.wait(backendOffline?'!!document.querySelector(".site-header")':'!!document.querySelector(".connection.is-live")');
  return p;
}
async function click(p,selector){await p.wait(`!!document.querySelector(${JSON.stringify(selector+':not(:disabled)')})`);await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).click();true`);}
const adminArgs=()=>({p_admin_token:c.token});
const action=(name,payload={})=>c.rpc('admin_action',{...adminArgs(),p_action:name,p_payload:payload});
const playerArgs=p=>({p_player_id:p.id,p_player_token:p.token});
const answer=(p,q,value,revision=0)=>c.rpc('answer',{...playerArgs(p),p_question_id:q.id,p_value:value,p_expected_revision:revision});
const passed=name=>{cases.push(name);console.log(JSON.stringify({passed:name}));};
let failure;
try{
  await mkdir('qa/screenshots/downloads',{recursive:true});
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  if(!process.argv.includes('--startup-offline-only')){
  const host=await page('/admin',1440,1000),presentation=await page('/presentation',1280,720),mobile=await page('/',390,844);
  await host.wait('!!document.querySelector("#login-form")');
  await host.evaluate(`document.querySelector('#admin-password').value=${JSON.stringify(c.password)};document.querySelector('#login-form').requestSubmit();true`);
  await host.wait('!!document.querySelector(".admin-controls")');
  await presentation.wait('!!document.querySelector(".qr-image")?.naturalWidth');
  await presentation.fit('lobby-1280');await mobile.fit('player-join');
  assert.equal(await mobile.evaluate("!!document.querySelector('a[href=\"/presentation\"]')"),false);
  if(file){
    const {root}=await host.call('DOM.getDocument');const {nodeId}=await host.call('DOM.querySelector',{nodeId:root.nodeId,selector:'#question-file'});
    await host.call('DOM.setFileInputFiles',{nodeId,files:[resolve(file)]});
    await host.wait('document.querySelectorAll(".question-upload-table tbody tr").length===13');
    await click(host,'[data-action=import-questions]');await host.wait('!!document.querySelector(".upload-success")');
    const stored=await c.rpc('admin_state',adminArgs());
    const importedBook=new ExcelJS.Workbook();await importedBook.xlsx.readFile(file);
    c.config=parseQuestionWorkbook(importedBook);
    assert.deepEqual(stored.questions.map(q=>q.prompt),c.config.questions.map(q=>q.prompt));
    await host.call('Page.reload');await host.wait('document.querySelectorAll(".plan-row").length===13');
  }
  passed('Three current views, host login, QR, Excel import and persistent running order');
  await host.evaluate('document.querySelector("#duration-q01").value="300";document.querySelector("form[data-question-id=q01]").requestSubmit();true');
  await host.wait('document.querySelector("#duration-q01").value==="300" && !document.querySelector("[data-control=next]").disabled');
  await mobile.evaluate('document.querySelector("#player-name").value="Browser player";document.querySelector("input[value=Polarix]").checked=true;document.querySelector("#join-form").requestSubmit();true');
  await mobile.wait('!!document.querySelector(".waiting-card")');
  const player=await mobile.evaluate('JSON.parse(localStorage.getItem("rb.christmas-quiz.player.v1"))');
  await mobile.evaluate('document.querySelector("#toast").hidden=true;document.querySelector("#change-team").value="OPS-Production";document.querySelector("#team-change-form").requestSubmit();true');
  await mobile.wait('!document.querySelector("#toast").hidden && document.querySelector("#toast").textContent==="Your team has been updated."');
  assert.equal((await c.rpc('me',playerArgs(player))).team,'OPS-Production');
  await mobile.evaluate('document.querySelector("#toast").hidden=true;document.querySelector("#change-team").value="Polarix";document.querySelector("#team-change-form").requestSubmit();true');
  await mobile.wait('!document.querySelector("#toast").hidden && document.querySelector("#toast").textContent==="Your team has been updated."');
  const bob=await c.rpc('join',{p_name:'Browser opponent',p_team:'OPS-Procurement',p_join_token:randomBytes(32).toString('hex')});
  for(const team of ['Polarix','PA & Group Functions'])await c.rpc('join',{p_name:'Waiting '+team,p_team:team,p_join_token:randomBytes(32).toString('hex')});
  await presentation.wait('Array.from(document.querySelectorAll(".lobby-teams .team-score > strong")).reduce((s,e)=>s+Number(e.textContent),0)===4');
  passed('Mobile registration, team correction and live team counts');
  await click(host,'[data-control=next]');
  await mobile.wait('!!document.querySelector(".answer-option:not(:disabled)")');
  await c.rpc('join',{p_name:'Unregistered late player',p_team:'PA & Group Functions',p_join_token:randomBytes(32).toString('hex')},409);
  const q01=c.config.questions[0],incorrect=(q01.correctAnswer+1)%q01.options.length;
  await mobile.wait('!!document.querySelector(".answer-option:not(:disabled)")');
  await click(mobile,`[data-value="${incorrect}"]`);await mobile.wait('!!document.querySelector(".answer-saved")');
  await click(mobile,`[data-value="${q01.correctAnswer}"]`);
  await mobile.wait(`document.querySelector('[data-value="${q01.correctAnswer}"]').getAttribute('aria-pressed')==='true'`);
  await answer(bob,q01,q01.correctAnswer);
  await mobile.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await mobile.wait('!!document.querySelector(".is-offline")');
  await mobile.call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await mobile.call('Page.reload');await mobile.wait('!!document.querySelector(".answer-saved")');
  assert.equal(await mobile.evaluate('JSON.parse(localStorage.getItem("rb.christmas-quiz.player.v1")).id'),player.id);
  await click(host,'[data-control=lock]');await host.wait('!document.querySelector("[data-control=reveal]").disabled');
  await click(host,'[data-control=reveal]');await mobile.wait('document.querySelector(".profile-points strong")?.textContent==="3"');
  await presentation.wait('!!document.querySelector(".reveal-summary")');await presentation.fit('mc-reveal');
  passed('Answer correction, saved-answer reconnect after offline/reload, admin lock and reveal');
  for(let index=1;index<12;index++){
    const started=await action('next'),q=started.question;
    if(q.type==='multiple-choice'){
      await answer(player,q,q.correctAnswer);await answer(bob,q,q.correctAnswer);
      if(q.options.some(o=>o.length>100)){
        await presentation.wait('!!document.querySelector(".presentation-question-layout--long-options")');
        await presentation.fit('long-options-1280');
        assert.equal(await presentation.evaluate('Array.from(document.querySelectorAll(".stage-option")).every(e=>e.getBoundingClientRect().bottom<=innerHeight && e.scrollHeight<=e.clientHeight+1)'),true);
      }
    }else{
      await mobile.wait('!!document.querySelector("#player-answer:not(:disabled)")');
      await mobile.evaluate(`document.querySelector('#player-answer').value=${JSON.stringify(String(q.correctAnswer-4))};document.querySelector('#answer-form').requestSubmit();true`);
      await mobile.wait('!!document.querySelector(".answer-saved")');
      await mobile.evaluate(`document.querySelector('#player-answer').value=${JSON.stringify(String(q.correctAnswer-1))};document.querySelector('#answer-form').requestSubmit();true`);
      await mobile.wait(`document.querySelector('.saved-value')?.textContent.trim()===${JSON.stringify([String(q.correctAnswer-1),q.unit].filter(Boolean).join(' '))}`);
      await answer(bob,q,q.correctAnswer+1);
    }
    await action('lock');await action('reveal');
    if(q.type==='number'){await presentation.wait('!!document.querySelector(".estimate-table")');await presentation.fit('estimate-reveal');}
  }
  await action('ranking');await presentation.wait('!!document.querySelector(".presentation-rankings")');await presentation.fit('ranking-1280');
  await presentation.call('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});await presentation.fit('ranking-1920');
  const baseline=await c.rpc('admin_state',adminArgs());
  await host.wait('!!document.querySelector("[data-action=start-tiebreaker]:not(:disabled)")');
  await click(host,'[data-action=start-tiebreaker]');await mobile.wait('!!document.querySelector("#player-answer:not(:disabled)")');
  const final=c.config.questions[12];
  await mobile.evaluate(`document.querySelector('#player-answer').value=${JSON.stringify(String(final.correctAnswer))};document.querySelector('#answer-form').requestSubmit();true`);
  await mobile.wait('!!document.querySelector(".answer-saved")');await answer(bob,final,final.correctAnswer+1);
  await action('lock');await action('reveal');await action('ranking');
  await presentation.wait('!!document.querySelector(".tiebreaker-results--presentation")');await presentation.fit('final');
  const finalState=await c.rpc('admin_state',adminArgs());
  assert.equal(finalState.eligibleCount,4);
  assert.deepEqual(finalState.regularRankings.teams,baseline.teams);
  for(const participant of finalState.players){
    const previous=baseline.players.find(p=>p.id===participant.id).points;
    const bonus=finalState.tiebreakerResults.players.find(p=>p.playerId===participant.id)?.points||0;
    assert.equal(participant.points,previous+bonus);
  }
  await presentation.wait(`JSON.stringify([...document.querySelectorAll('.tiebreaker-team-row')].map(r=>r.querySelector('.team-name strong').textContent))===${JSON.stringify(JSON.stringify(finalState.teams.map(t=>teamLabel(t.name))))}`);
  await action('presentation-ranking',{view:'regular'});await presentation.wait('!!document.querySelector(".presentation-rankings")');
  await action('presentation-ranking',{view:'tiebreaker'});await presentation.wait('!!document.querySelector(".tiebreaker-results--presentation")');
  await action('reveal');assert.deepEqual((await c.rpc('admin_state',adminArgs())).players,finalState.players);
  passed('All twelve rounds, estimates, long answer options, average ranking and all-player additive tiebreaker');
  await send('Browser.setDownloadBehavior',{behavior:'allow',browserContextId:host.contextId,downloadPath:resolve('qa/screenshots/downloads'),eventsEnabled:true});
  await click(host,'[data-action=export-results]');await host.wait('!!globalThis.lastDownloadBlob');
  const workbook=await host.evaluate(`(async()=>{
    const {Workbook}=await import('/vendor/excel.js');const w=new Workbook();await w.xlsx.load(await lastDownloadBlob.arrayBuffer());
    const records=name=>{const s=w.getWorksheet(name),heads=s.getRow(1).values.slice(1);return Array.from({length:s.rowCount-1},(_,i)=>Object.fromEntries(heads.map((h,j)=>[h,s.getRow(i+2).getCell(j+1).value])));};
    return {sheets:w.worksheets.map(s=>s.name),players:w.getWorksheet('Players').rowCount-1,answers:w.getWorksheet('Answers').rowCount-1,questions:w.getWorksheet('Questions').rowCount-1,teamScores:records('Teams').map(r=>[r.Team,r.Rank,r['Total points'],r['Average points']]),playerScores:records('Players').map(r=>[r['Player ID'],r['Total points'],r['Tiebreaker points']])};
  })()`);
  const exported=await c.rpc('admin_export',adminArgs());
  assert.deepEqual(workbook,{sheets:['Overview','Teams','Players','Answers','Questions'],players:4,answers:52,questions:13,
    teamScores:exported.teams.map(t=>[teamLabel(t.name),t.rank,t.total,t.average]),
    playerScores:exported.players.map(p=>[p.id,p.points,exported.answers.find(a=>a.playerId===p.id&&a.questionId===final.id)?.points||0])});
  for(let i=0;i<100 && !downloadCount;i++)await new Promise(r=>setTimeout(r,100));assert(downloadCount>0);
  passed('Admin Excel download: five sheets, all answer rows, cumulative team averages and separate tiebreaker points match the backend');
  await host.evaluate('document.querySelector("#reset-confirm").value="RESET";document.querySelector("#reset-form").requestSubmit();true');
  await mobile.wait('!!document.querySelector("#join-form")');
  await presentation.wait('!!document.querySelector(".presentation-lobby")');
  assert.equal((await c.rpc('state')).playerCount,0);
  await host.evaluate('document.querySelector("#duration-q01").value="5";document.querySelector("form[data-question-id=q01]").requestSubmit();true');
  await host.wait('!document.querySelector("[data-control=next]").disabled');
  await mobile.evaluate('document.querySelector("#player-name").value="Timer player";document.querySelector("input[value=Polarix]").checked=true;document.querySelector("#join-form").requestSubmit();true');
  await mobile.wait('!!document.querySelector(".waiting-card")');await click(host,'[data-control=next]');
  await mobile.wait('!!document.querySelector(".answer-option:not(:disabled)")');
  await mobile.wait('!!document.querySelector(".answer-option:disabled") && !document.querySelector(".answer-option:not(:disabled)")');
  assert.equal((await c.rpc('state')).phase,'locked');
  passed('Admin reset, automatic return to registration and natural timer expiry');
  assert(await mobile.evaluate('mappedQuizCalls>0'));
  }
  const offline=await page('/',390,844,true);
  await offline.wait('!!document.querySelector(".is-offline")');
  assert.equal(await offline.evaluate('!!document.querySelector("#join-form button:not(:disabled)")'),false);
  await offline.evaluate('document.querySelector("#player-name").value="Offline draft";globalThis.testBackendOffline=false;window.dispatchEvent(new Event("online"));true');
  await offline.wait('!!document.querySelector(".connection.is-live")');
  assert.equal(await offline.evaluate('document.querySelector("#player-name").value'),'Offline draft');
  passed('Backend unavailable on first load: offline screen, automatic reconnect and preserved input');
  assert.equal(errors.length,0);
}catch(error){failure=error;}
finally{
  for(const p of pages)await send('Target.disposeBrowserContext',{browserContextId:p.contextId}).catch(()=>{});
  ws.close();await c.cleanup();
  if(app)await app.close();
}
const report={result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),frontend:base,backend:'Disposable Supabase copy',cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true,noBrowserErrors:errors.length===0};
if(failure)report.failure=failure instanceof assert.AssertionError?failure.message:'Browser check failed.';
await writeFile('qa/browser-functional-report.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
if(failure)throw failure;

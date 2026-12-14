import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createQuizServer } from '../server/index.mjs';
import { TEAMS } from '../public/teams.js';

process.env.QUIZ_BACKEND='local';
const app=await createQuizServer({password:'Presentation-Ranking-Browser-QA',broadcastMs:5});
for(let i=0;i<10;i++)app.quiz.join(`Presentation participant ${i}`,TEAMS[i%8]);
for(let i=0;i<12;i++){app.quiz.control('next');app.quiz.control('lock');app.quiz.control('reveal');}
app.quiz.control('ranking');app.quiz.control('tiebreaker');
app.quiz.state.players.forEach((p,i)=>app.quiz.submit(p,app.quiz.question.id,app.quiz.question.correctAnswer+i));
app.quiz.join('Late participant',TEAMS[0]);
app.quiz.control('lock');app.quiz.control('reveal');app.quiz.control('ranking');
const before=structuredClone(app.quiz.state);
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${app.server.address().port}`;
const version=await fetch(process.env.QUIZ_BROWSER_DEBUG_URL||'http://localhost:9226/json/version').then(r=>r.json());
const ws=new WebSocket(version.webSocketDebuggerUrl),pending=new Map(),errors=[],results=[];
let nextId=0,browserContextId;
ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
function send(sessionId,method,params={}){return new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error(method));},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});}
async function evaluate(sessionId,expression){const r=await send(sessionId,'Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function wait(sessionId,expression){for(let i=0;i<100;i++){if(await evaluate(sessionId,expression))return;await new Promise(r=>setTimeout(r,50));}throw Error('Browser condition: '+expression);}
async function open(path){const{targetId}=await send(null,'Target.createTarget',{url:'about:blank',browserContextId});const{sessionId}=await send(null,'Target.attachToTarget',{targetId,flatten:true});await send(sessionId,'Runtime.enable');await send(sessionId,'Page.enable');await send(sessionId,'Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await send(sessionId,'Page.navigate',{url:base+path});return sessionId;}
async function click(sessionId,selector){const point=await evaluate(sessionId,`(()=>{const button=document.querySelector(${JSON.stringify(selector)});button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);await send(sessionId,'Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await send(sessionId,'Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});}
try{
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  ({browserContextId}=await send(null,'Target.createBrowserContext'));
  const admin=await open('/admin');await wait(admin,'!!document.querySelector("#login-form")');
  await evaluate(admin,'document.querySelector("#admin-password").value="Presentation-Ranking-Browser-QA";document.querySelector("#login-form").requestSubmit();true');
  await wait(admin,'!!document.querySelector("[data-ranking=tiebreaker][aria-pressed=true]:not(:disabled)")');
  const screens=await Promise.all([open('/presentation'),open('/presentation')]);
  for(const screen of screens)await wait(screen,'!!document.querySelector(".overall-winner-name")');
  await click(admin,'[data-ranking=regular]');
  for(const screen of screens)await wait(screen,'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Final regular quiz ranking"');
  assert.deepEqual(app.quiz.state,{...before,presentationRanking:'regular'});
  await send(screens[1],'Page.reload',{ignoreCache:true});await wait(screens[1],'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Final regular quiz ranking"');
  await send(admin,'Page.reload',{ignoreCache:true});await wait(admin,'!!document.querySelector("[data-ranking=regular][aria-pressed=true]:not(:disabled)")');
  for(const[width,height]of [[1920,1080],[1440,900],[1366,768],[1024,768],[800,900],[390,844]]){
    await send(screens[0],'Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    for(const view of ['regular','tiebreaker']){
      await click(admin,`[data-ranking=${view}]`);
      for(const screen of screens)await wait(screen,view==='regular'?'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Final regular quiz ranking"':'!!document.querySelector(".overall-winner-name")');
      await wait(admin,`!!document.querySelector('[data-ranking=${view}][aria-pressed=true]:not(:disabled)')`);
      const metrics=await evaluate(screens[0],`(()=>{const panel=document.querySelector(${JSON.stringify(view==='regular'?'.team-ranking':'.tiebreaker-team-panel')});function rects(el){const r=document.createRange();r.selectNodeContents(el);return[...r.getClientRects()];}const gaps=[...panel.querySelectorAll('.team-row')].map(row=>{const a=rects(row.querySelector('.rank-number')),b=rects(row.querySelector('.team-name strong'));return Math.min(...b.map(r=>r.left))-Math.max(...a.map(r=>r.right));});return{teamCount:panel.querySelectorAll('.team-row').length,minRankGap:Math.min(...gaps),horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,regularPlayerCount:document.querySelector('.presentation-section-title .light-badge')?.textContent||null};})()`);
      results.push({width,height,view,...metrics});assert.equal(metrics.teamCount,8);assert(metrics.minRankGap>=4);assert(!metrics.horizontalOverflow);if(view==='regular')assert(metrics.regularPlayerCount.startsWith('10 players'));
      if(width===1440){const shot=await send(screens[0],'Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await writeFile(`qa/screenshots/presentation-ranking-${view}.png`,Buffer.from(shot.data,'base64'));}
      assert.deepEqual(app.quiz.state,{...before,presentationRanking:view});
    }
  }
  await send(admin,'Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await click(admin,'[data-ranking=regular]');await wait(admin,'!!document.querySelector("[data-ranking=regular][aria-pressed=true]:not(:disabled)")');
  assert.equal(await evaluate(admin,'document.documentElement.scrollWidth>innerWidth+1'),false);
  const shot=await send(admin,'Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await writeFile('qa/screenshots/presentation-ranking-admin-mobile.png',Buffer.from(shot.data,'base64'));
  assert.equal(errors.length,0);
  const report={result:'PASS',cases:['Real admin clicks switch both open presentation windows.','Presentation and admin reloads retain the shared selection.','Frozen regular standings exclude later registrations.','All quiz state except the display selection stays unchanged.'],results,browserErrors:errors};
  await writeFile('qa/browser-presentation-ranking-report.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({result:report.result,cases:report.cases,layoutScenarios:results.length,browserErrors:errors},null,2));
}finally{if(browserContextId)await send(null,'Target.disposeBrowserContext',{browserContextId}).catch(()=>{});ws.close();app.server.closeAllConnections();await app.close();}

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createQuizServer } from '../server/index.mjs';
import { TEAMS } from '../public/teams.js';
import { teamLabel } from '../public/ui.js';

process.env.QUIZ_BACKEND='local';
const app=await createQuizServer({password:'Presentation-Ranking-Browser-QA',broadcastMs:5});
for(let i=0;i<10;i++)app.quiz.join(`Presentation participant ${i}`,TEAMS[i%TEAMS.length]);
const scoringRound=app.quiz.config.questions.findIndex(question=>question.type==='multiple-choice');
for(let i=0;i<12;i++){app.quiz.control('next');if(i===scoringRound)app.quiz.state.players.filter(player=>TEAMS.slice(0,2).includes(player.team)).forEach(player=>app.quiz.submit(player,app.quiz.question.id,app.quiz.question.correctAnswer));app.quiz.control('lock');app.quiz.control('reveal');}
app.quiz.control('ranking');
let before;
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
async function checkTeamPoints(screen) {
  const scores=await evaluate(screen,`[...document.querySelectorAll('.tiebreaker-team-row')].map(row=>({name:row.querySelector('.team-name strong').textContent,total:row.querySelector('.tiebreaker-total strong').textContent,round:row.querySelector('.tiebreaker-round-points').textContent}))`);
  const snapshot=app.quiz.snapshot(),format=value=>new Intl.NumberFormat('en-GB',{maximumFractionDigits:2}).format(value);
  assert.deepEqual(scores,snapshot.teams.map(team=>({name:teamLabel(team.name),total:format(team.total),round:'Tiebreaker +'+format(snapshot.tiebreakerResults.teams.find(round=>round.name===team.name)?.total||0)})));
  const clipped=await evaluate(screen,`[...document.querySelectorAll('.tiebreaker-team-row .team-score')].flatMap(cell=>{const r=cell.getBoundingClientRect(),row=cell.closest('.team-row').getBoundingClientRect(),range=document.createRange();range.selectNodeContents(cell);const outside=[...range.getClientRects()].filter(t=>t.left<r.left-1||t.right>r.right+1||t.top<row.top-1||t.bottom>row.bottom+1);return outside.length?[{text:cell.textContent,width:innerWidth,height:innerHeight,cell:r.toJSON(),row:row.toJSON(),outside:outside.map(t=>t.toJSON())}]:[];})`);
  assert.deepEqual(clipped,[],'Team totals and separate tiebreaker points must fit their rows');
}
try{
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  ({browserContextId}=await send(null,'Target.createBrowserContext'));
  const admin=await open('/admin');await wait(admin,'!!document.querySelector("#login-form")');
  await evaluate(admin,'document.querySelector("#admin-password").value="Presentation-Ranking-Browser-QA";document.querySelector("#login-form").requestSubmit();true');
  await wait(admin,'!!document.querySelector("[data-action=start-tiebreaker]:not(:disabled)")');
  const finalQuestionId=app.quiz.config.questions[12].id;
  assert.equal(await evaluate(admin,`document.querySelectorAll('#tiebreaker-duration-${finalQuestionId}').length`),1);
  await send(admin,'Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate(admin,'document.documentElement.scrollWidth>innerWidth+1'),false);
  await evaluate(admin,`document.querySelector('#tiebreaker-duration-${finalQuestionId}').value='75';true`);
  await click(admin,'.final-panel [data-duration-form] button');
  await wait(admin,`document.querySelector('#duration-${finalQuestionId}').value==='75'&&document.querySelector('#tiebreaker-duration-${finalQuestionId}').value==='75'`);
  assert.equal(app.quiz.config.questions[12].durationSeconds,75);
  await send(admin,'Page.reload',{ignoreCache:true});
  await wait(admin,`document.querySelector('#tiebreaker-duration-${finalQuestionId}')?.value==='75'`);
  const timeClip=await evaluate(admin,`(()=>{const panel=document.querySelector('.final-panel');panel.scrollIntoView({block:'center'});const r=panel.getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1};})()`);
  const timeShot=await send(admin,'Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:timeClip});await writeFile('qa/screenshots/admin-tiebreaker-time-mobile.png',Buffer.from(timeShot.data,'base64'));
  const beforeInvalid=structuredClone(app.quiz.state);
  await evaluate(admin,`document.querySelector('#tiebreaker-duration-${finalQuestionId}').value='4';true`);
  await click(admin,'[data-action=start-tiebreaker]');assert.deepEqual(app.quiz.state,beforeInvalid);
  await evaluate(admin,`document.querySelector('#tiebreaker-duration-${finalQuestionId}').value='90';true`);
  const startBefore=Date.now();await click(admin,'[data-action=start-tiebreaker]');
  await wait(admin,'!document.querySelector(".final-panel [data-duration-form]")');
  assert.equal(app.quiz.state.phase,'question');assert.equal(app.quiz.question.type,'tiebreaker');assert.equal(app.quiz.question.durationSeconds,90);
  assert(app.quiz.state.deadline>=startBefore+90000&&app.quiz.state.deadline<=Date.now()+90000);
  assert.equal(await evaluate(admin,'document.querySelector("[data-timer]").dataset.duration'),'90');
  assert.equal(await evaluate(admin,'document.querySelector(".final-panel").textContent.includes("Answer time: 90 seconds.")'),true);
  app.quiz.state.players.filter(player=>app.quiz.state.finalists.includes(player.id)).forEach((p,i)=>app.quiz.submit(p,app.quiz.question.id,app.quiz.question.correctAnswer+i));
  assert.throws(()=>app.quiz.join('Late participant',TEAMS[0]),e=>e.status===409);app.quiz.join('Presentation participant 0',TEAMS[0]);app.quiz.control('lock');app.quiz.control('reveal');
  await send(admin,'Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await wait(admin,'!!document.querySelector("[data-ranking=tiebreaker][aria-pressed=true]:not(:disabled)")');
  const screens=await Promise.all([open('/presentation'),open('/presentation')]);
  for(const screen of screens){await wait(screen,'!!document.querySelector(".tiebreaker-correct-answer")');assert.equal(await evaluate(screen,'document.querySelector(".tiebreaker-correct-answer strong").textContent.trim()'),new Intl.NumberFormat('en-GB',{maximumFractionDigits:2}).format(app.quiz.question.correctAnswer)+' '+app.quiz.question.unit);}
  app.quiz.control('ranking');before=structuredClone(app.quiz.state);
  await click(admin,'[data-ranking=regular]');
  for(const screen of screens)await wait(screen,'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Standings after 12 questions"');
  assert.deepEqual(app.quiz.state,{...before,presentationRanking:'regular'});
  await send(screens[1],'Page.reload',{ignoreCache:true});await wait(screens[1],'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Standings after 12 questions"');
  await send(admin,'Page.reload',{ignoreCache:true});await wait(admin,'!!document.querySelector("[data-ranking=regular][aria-pressed=true]:not(:disabled)")');
  for(const[width,height]of [[1920,1080],[1440,900],[1366,768],[1024,768],[800,900],[390,844]]){
    await send(screens[0],'Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    for(const view of ['regular','tiebreaker']){
      await click(admin,`[data-ranking=${view}]`);
      for(const screen of screens)await wait(screen,view==='regular'?'!!document.querySelector(".presentation-section-title h1") && document.querySelector(".presentation-section-title h1").textContent === "Standings after 12 questions"':'!!document.querySelector(".overall-winner-name")');
      await wait(admin,`!!document.querySelector('[data-ranking=${view}][aria-pressed=true]:not(:disabled)')`);
      const metrics=await evaluate(screens[0],`(()=>{const panel=document.querySelector(${JSON.stringify(view==='regular'?'.team-ranking':'.tiebreaker-team-panel')});function rects(el){const r=document.createRange();r.selectNodeContents(el);return[...r.getClientRects()];}const gaps=[...panel.querySelectorAll('.team-row')].map(row=>{const a=rects(row.querySelector('.rank-number')),b=rects(row.querySelector('.team-name strong'));return Math.min(...b.map(r=>r.left))-Math.max(...a.map(r=>r.right));});return{teamCount:panel.querySelectorAll('.team-row').length,minRankGap:Math.min(...gaps),horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,regularPlayerCount:document.querySelector('.presentation-section-title .light-badge')?.textContent||null};})()`);
      results.push({width,height,view,...metrics});assert.equal(metrics.teamCount,TEAMS.length);assert(metrics.minRankGap>=4);assert(!metrics.horizontalOverflow);if(view==='regular')assert(metrics.regularPlayerCount.startsWith('10 players'));
      const people=await evaluate(screens[0],`[...document.querySelectorAll(${JSON.stringify(view==='regular'?'.presentation-player-list .player-name strong':'.tiebreaker-player-page .player-name strong')})].map(el=>el.textContent)`);
      const expectedPeople=view==='regular'?app.quiz.snapshot().regularRankings.topPlayers:app.quiz.snapshot().tiebreakerResults.players.slice(0,10);
      assert.deepEqual(people,expectedPeople.map(player=>player.name));
      if(view==='tiebreaker'){
        await checkTeamPoints(screens[0]);
        assert.equal(await evaluate(screens[0],'document.querySelector(".tiebreaker-correct-answer strong").textContent.trim()'),new Intl.NumberFormat('en-GB',{maximumFractionDigits:2}).format(app.quiz.question.correctAnswer)+' '+app.quiz.question.unit);
        const answerPosition=await evaluate(screens[0],`(()=>{const a=document.querySelector('.tiebreaker-correct-answer'),r=a.getBoundingClientRect(),w=document.querySelector('.tiebreaker-winner-heading').getBoundingClientRect(),p=document.querySelector('.tiebreaker-player-panel').getBoundingClientRect();return{rightOfWinner:r.left>=w.right,aboveRankings:r.bottom<=p.top,fullyVisible:r.right<=innerWidth&&r.top>=0,noClipping:a.scrollWidth<=a.clientWidth+1&&a.scrollHeight<=a.clientHeight+1};})()`);
        assert(Object.values(answerPosition).every(Boolean),JSON.stringify({width,height,...answerPosition}));Object.assign(results.at(-1),answerPosition);
        assert.deepEqual(await evaluate(screens[0],`[...document.querySelectorAll('.tiebreaker-team-row .team-name strong')].map(el=>el.textContent)`),app.quiz.snapshot().teams.filter(team=>team.count>0).map(team=>teamLabel(team.name)));
        const layout=await evaluate(screens[0],`(()=>{const team=document.querySelector('.tiebreaker-team-panel'),player=document.querySelector('.tiebreaker-player-panel'),a=team.getBoundingClientRect(),b=player.getBoundingClientRect();const overflow=[team,player,...document.querySelectorAll('.tiebreaker-team-list,.tiebreaker-player-list,.tiebreaker-player-page:not([hidden])')].filter(el=>el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2).map(el=>el.className);return{teamsLeft:a.right<=b.left,aligned:Math.abs(a.top-b.top)<1,inViewport:Math.max(a.bottom,b.bottom)<=innerHeight,verticalOverflow:document.documentElement.scrollHeight>innerHeight+1,overflow};})()`);
        Object.assign(results.at(-1),layout);const clippedScores=await evaluate(screens[0],`[...document.querySelectorAll('.tiebreaker-team-row .team-score')].filter(cell=>{const r=cell.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(cell);return [...range.getClientRects()].some(t=>t.left<r.left-1||t.right>r.right+1||t.top<r.top-1||t.bottom>r.bottom+1);}).map(cell=>cell.textContent)`);assert.deepEqual(clippedScores,[],JSON.stringify({width,height,clippedScores}));if(width>600){assert(layout.teamsLeft);assert(layout.aligned);assert(layout.inViewport);assert(!layout.verticalOverflow);}assert.deepEqual(layout.overflow,[],JSON.stringify({width,height,...layout}));
        await evaluate(screens[0],'scrollTo(0,100);document.querySelector(".tiebreaker-team-list").scrollTop=100;true');
        if(width>600)assert.equal(await evaluate(screens[0],'scrollY+document.querySelector(".tiebreaker-team-list").scrollTop'),0);
      }
      if(width===1440||(width===390&&view==='tiebreaker')){const shot=await send(screens[0],'Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await writeFile(`qa/screenshots/presentation-ranking-${view}${width===390?'-mobile':''}.png`,Buffer.from(shot.data,'base64'));}
      assert.deepEqual(app.quiz.state,{...before,presentationRanking:view});
    }
  }
  await send(admin,'Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await click(admin,'[data-ranking=regular]');await wait(admin,'!!document.querySelector("[data-ranking=regular][aria-pressed=true]:not(:disabled)")');
  assert.equal(await evaluate(admin,'document.documentElement.scrollWidth>innerWidth+1'),false);
  const shot=await send(admin,'Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await writeFile('qa/screenshots/presentation-ranking-admin-mobile.png',Buffer.from(shot.data,'base64'));
  app.quiz.control('reset',{confirm:'RESET'});
  for(let i=0;i<100;i++)app.quiz.join(`Participant ${String(i).padStart(2,'0')} with a very long name`,TEAMS[i%TEAMS.length]);
  for(let i=0;i<12;i++){app.quiz.control('next');app.quiz.control('lock');app.quiz.control('reveal');}
  app.quiz.control('ranking');app.quiz.control('tiebreaker');
  app.quiz.state.players.forEach(player=>app.quiz.submit(player,app.quiz.question.id,app.quiz.question.correctAnswer));
  app.quiz.control('lock');app.quiz.control('reveal');app.quiz.control('ranking');
  const tiedState=structuredClone(app.quiz.state);
  for(const[width,height]of [[1440,900],[1366,768],[1280,720],[1024,600],[390,844]]){
    await send(screens[0],'Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await send(screens[0],'Page.reload',{ignoreCache:true});await wait(screens[0],`document.querySelectorAll('[data-tiebreaker-page]').length===${width<600?4:1}`);
    const tiedPages=await evaluate(screens[0],`(async()=>{const{updatePresentationPages}=await import('/presentation.js');const list=document.querySelector('[data-tiebreaker-pages]'),key=list.dataset.tiebreakerPages;list.dataset.tiebreakerPages='qa-${width}';const now=Date.now(),names=[],clipped=[],pages=[...list.querySelectorAll('[data-tiebreaker-page]')];for(let i=0;i<pages.length;i++){updatePresentationPages(document.querySelector('#app'),now+i*10000);const visible=list.querySelectorAll('[data-tiebreaker-page]:not([hidden])');if(visible.length!==1)throw Error('Expected one visible page');for(const row of visible[0].querySelectorAll('.player-row')){names.push(row.querySelector('.player-name strong').textContent);const r=row.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(row.querySelector('.player-name'));if([...range.getClientRects()].some(t=>t.top<r.top-1||t.bottom>r.bottom+1))clipped.push(names.at(-1));}if(list.scrollHeight>list.clientHeight+2)clipped.push('list');}updatePresentationPages(document.querySelector('#app'),now+pages.length*10000);const wrapsToFirst=!pages[0].hidden;list.dataset.tiebreakerPages=key;updatePresentationPages(document.querySelector('#app'),Date.now());const a=document.querySelector('.tiebreaker-team-panel').getBoundingClientRect(),b=document.querySelector('.tiebreaker-player-panel').getBoundingClientRect();return{pageCount:pages.length,playerCount:names.length,uniquePlayers:new Set(names).size,clipped,wrapsToFirst,teamsLeft:a.right<=b.left,inViewport:Math.max(a.bottom,b.bottom)<=innerHeight,verticalOverflow:document.documentElement.scrollHeight>innerHeight+1};})()`);
    results.push({width,height,view:'tiebreaker-100-tied',...tiedPages});
    assert.equal(tiedPages.playerCount,10);assert.equal(tiedPages.uniquePlayers,10);assert(tiedPages.wrapsToFirst);if(width>600){assert(tiedPages.teamsLeft);assert(tiedPages.inViewport);assert(!tiedPages.verticalOverflow);}assert.deepEqual(tiedPages.clipped,[],JSON.stringify({width,height,...tiedPages}));
    assert.deepEqual(await evaluate(screens[0],`[...document.querySelectorAll('.tiebreaker-player-page .player-name strong')].map(el=>el.textContent)`),app.quiz.snapshot().tiebreakerResults.players.slice(0,10).map(player=>player.name));
    assert.equal(app.quiz.snapshot().tiebreakerResults.players.length,100);
    await checkTeamPoints(screens[0]);
    assert.deepEqual(app.quiz.state,tiedState);
    if(width===1440){const shot=await send(screens[0],'Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile('qa/screenshots/presentation-top-10-tiebreaker.png',Buffer.from(shot.data,'base64'));}
  }
  app.quiz.control('presentation-ranking',{view:'regular'});
  for(const[width,height]of [[1920,1080],[1440,900],[1366,768],[1280,720],[1024,768],[1024,600]]) {
    await send(screens[0],'Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await wait(screens[0],'!!document.querySelector(".presentation-player-list")');
    const regularPeople=await evaluate(screens[0],`(()=>{const list=document.querySelector('.presentation-player-list');const rows=[...list.querySelectorAll('.player-row')];const clipped=[];for(const row of rows){const bounds=row.getBoundingClientRect();for(const cell of row.querySelectorAll('.player-name,.player-points,.rank-number')){const range=document.createRange();range.selectNodeContents(cell);if([...range.getClientRects()].some(r=>r.top<bounds.top-1||r.bottom>bounds.bottom+1||r.left<bounds.left-1||r.right>bounds.right+1))clipped.push(cell.textContent);}}return{names:rows.map(row=>row.querySelector('.player-name strong').textContent),clipped,scrolling:list.scrollHeight>list.clientHeight+1||document.documentElement.scrollHeight>innerHeight+1};})()`);
    assert.deepEqual(regularPeople.names,app.quiz.snapshot().regularRankings.topPlayers.map(player=>player.name));
    assert.deepEqual(regularPeople.clipped,[],JSON.stringify({width,height,...regularPeople}));assert(!regularPeople.scrolling,JSON.stringify({width,height,...regularPeople}));
    results.push({width,height,view:'regular-top-10-long-names',...regularPeople});
    if(width===1440){const shot=await send(screens[0],'Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile('qa/screenshots/presentation-top-10-regular.png',Buffer.from(shot.data,'base64'));}
  }
  assert.equal(errors.length,0);
  const report={result:'PASS',cases:['The host selects tiebreaker time directly; both fields synchronize and persist after reload.','Invalid time prevents starting; Start tiebreaker automatically saves the selected time and uses it for the server deadline.','Reveal answer shows the correct value and unit at the upper right, beside the overall winner.','Real admin clicks switch both open presentation windows.','Presentation and admin reloads retain the shared selection.','New registrations are rejected; rejoining preserves the frozen regular standings.','All quiz state except the display selection stays unchanged.','All nine teams show cumulative total and average points; projector lists fit without scrolling and phones use a stacked layout.','Both rankings include ten people; the final shows tiebreaker guesses while the regular view shows frozen cumulative player points.','Ten long names fit together in the regular projector view; all 100 tied participants retain their tiebreaker results and points.'],results,browserErrors:errors};
  report.cases.push('Every team separately shows its tiebreaker points beneath its cumulative total, including zero points; both scores match the backend after reload and fit their rows, also with 100 tied answers.');
  await writeFile('qa/browser-presentation-ranking-report.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({result:report.result,cases:report.cases,layoutScenarios:results.length,browserErrors:errors},null,2));
}finally{if(browserContextId)await send(null,'Target.disposeBrowserContext',{browserContextId}).catch(()=>{});ws.close();app.server.closeAllConnections();await app.close();}

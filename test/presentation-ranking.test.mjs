import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { createQuizServer } from '../server/index.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { presentationView } from '../public/presentation.js';
import { playerView } from '../public/player.js';
import { presentationRankingControls } from '../public/presentation-ranking-view.js';

const config = await loadQuestions('questions.json');
function completeRegular(quiz) {
  quiz.join('Ada',TEAMS[0]); quiz.join('Ben',TEAMS[1]);
  for(let i=0;i<12;i++){quiz.control('next');quiz.control('lock');quiz.control('reveal');}
  quiz.control('ranking');
}
function completeFinal(quiz) {
  quiz.control('tiebreaker');
  quiz.state.players.forEach((p,i)=>quiz.submit(p,quiz.question.id,quiz.question.correctAnswer+i));
  quiz.control('lock');quiz.control('reveal');quiz.control('ranking');
}

test('Presentation includes the ten highest individual regular scores before and after the tiebreaker', () => {
  const quiz = new Quiz(structuredClone(config));
  for (let i=0;i<12;i++) quiz.join(`Regular participant ${String(i).padStart(2,'0')}`,TEAMS[i%TEAMS.length]);
  for(let i=0;i<12;i++) {
    quiz.control('next');
    quiz.state.players.slice(0,12-i).forEach(player=>quiz.submit(player,quiz.question.id,quiz.question.correctAnswer));
    quiz.control('lock');quiz.control('reveal');
  }
  quiz.control('ranking');
  const regular = structuredClone(quiz.snapshot());
  completeFinal(quiz);
  quiz.control('presentation-ranking',{view:'regular'});
  for(const state of [regular,quiz.snapshot()]) {
    const html=presentationView({state,connected:true});
    const list=html.split('class="presentation-player-list"')[1];
    assert.match(html,/>Top 10<\/span>/);
    assert.equal((list.match(/class="player-row"/g)||[]).length,10);
    for(const player of regular.topPlayers) assert(list.includes(`${player.name}</strong>`));
    for(const player of regular.topPlayers) assert(list.includes(`${player.points} <small>pts</small>`));
    assert(!list.includes('Regular participant 11</strong>'));
  }
  assert.deepEqual(quiz.snapshot().regularRankings.topPlayers,regular.topPlayers);
});

test('The host switches separate presentation rankings without changing the final or player results', () => {
  const quiz = new Quiz(structuredClone(config)); completeRegular(quiz);completeFinal(quiz);
  const before = structuredClone(quiz.state), results = quiz.snapshot().tiebreakerResults;
  assert.match(presentationView({state:quiz.snapshot(),connected:true}),/Overall quiz winner/);
  quiz.control('presentation-ranking',{view:'regular'});
  assert.deepEqual(quiz.state,{...before,presentationRanking:'regular'});
  const regular = presentationView({state:quiz.snapshot(),connected:true});
  assert.match(regular,/Standings after 12 questions/); assert.match(regular,/Final team standings/); assert.match(regular,/Final player standings/);
  assert(!regular.includes('Tiebreaker team standings'));assert(!regular.includes('Overall quiz winner'));
  assert.match(playerView({state:quiz.snapshot(),me:quiz.me(quiz.state.players[0]),connected:true}),/Overall quiz winner/);
  const restored = new Quiz(quiz.config,structuredClone(quiz.state));
  assert.equal(restored.snapshot().presentationRanking,'regular');
  assert.equal(presentationView({state:restored.snapshot(),connected:true}),regular);
  quiz.control('presentation-ranking',{view:'tiebreaker'});
  assert.match(presentationView({state:quiz.snapshot(),connected:true}),/Overall quiz winner/);
  assert.deepEqual(quiz.snapshot().tiebreakerResults,results);
});

test('The regular ranking is frozen before the final and survives rejoining and reset', () => {
  const quiz = new Quiz(structuredClone(config));completeRegular(quiz);
  const before=quiz.snapshot();quiz.control('tiebreaker');
  const expected={teams:before.teams,topPlayers:before.topPlayers,playerCount:before.playerCount};
  assert.deepEqual(quiz.snapshot().regularRankings,expected);
  assert.throws(()=>quiz.join('Late player',TEAMS[0]),e=>e.status===409);quiz.join('Ada',TEAMS[0]);quiz.control('lock');quiz.control('reveal');
  quiz.control('presentation-ranking',{view:'regular'});
  assert.equal(quiz.snapshot().playerCount,2);assert.deepEqual(quiz.snapshot().regularRankings,expected);
  assert.match(presentationView({state:quiz.snapshot(),connected:true}),/2 players/);
  quiz.control('reset',{confirm:'RESET'});
  assert.equal(quiz.snapshot().regularRankings,null);assert.equal(quiz.snapshot().presentationRanking,'tiebreaker');
});

test('Ranking selection is restricted to revealed finals and validates both choices', () => {
  const quiz=new Quiz(structuredClone(config));
  const rejected=()=>assert.throws(()=>quiz.control('presentation-ranking',{view:'regular'}),e=>e.status===409);
  rejected();completeRegular(quiz);rejected();assert.equal(presentationRankingControls(quiz.adminSnapshot(),true),'');
  quiz.control('tiebreaker');rejected();quiz.control('lock');rejected();quiz.control('reveal');
  const before=structuredClone(quiz.state);
  for(const view of [null,undefined,'invalid',42])assert.throws(()=>quiz.control('presentation-ranking',{view}),e=>e.status===400);
  assert.deepEqual(quiz.state,before);
  quiz.control('presentation-ranking',{view:'regular'});
  const controls=presentationRankingControls(quiz.adminSnapshot(),true);
  assert.match(controls,/data-ranking="regular" aria-pressed="true"/);
  assert.match(controls,/data-ranking="tiebreaker" aria-pressed="false"/);
  assert.match(presentationRankingControls(quiz.adminSnapshot(),false),/data-ranking="regular" aria-pressed="true" disabled/);
});

test('HTTP ranking selection requires the host and broadcasts the shared selection to presentations',async()=>{
  const app=await createQuizServer({password:'Presentation-switch-QA',broadcastMs:5});
  completeRegular(app.quiz);completeFinal(app.quiz);
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const post=(path,body,cookie)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
  let reader;
  try{
    const body={action:'presentation-ranking',payload:{view:'regular'}};
    assert.equal((await post('/api/admin/action',body)).status,401);
    const login=await post('/api/admin/login',{password:'Presentation-switch-QA'}),cookie=login.headers.get('set-cookie').split(';')[0];
    reader=(await fetch(base+'/api/events')).body.getReader();await reader.read();
    const response=await post('/api/admin/action',body,cookie);assert.equal(response.status,200);
    assert.equal((await response.json()).presentationRanking,'regular');
    const event=new TextDecoder().decode((await reader.read()).value);assert.match(event,/"presentationRanking":"regular"/);
    assert.equal((await fetch(base+'/api/state').then(r=>r.json())).presentationRanking,'regular');
    assert.equal((await post('/api/admin/action',{action:'presentation-ranking',payload:{view:'invalid'}},cookie)).status,400);
    await post('/api/admin/action',{action:'presentation-ranking',payload:{view:'tiebreaker'}},cookie);
    assert.equal((await fetch(base+'/api/state').then(r=>r.json())).presentationRanking,'tiebreaker');
  }finally{if(reader)await reader.cancel();await app.close();}
});

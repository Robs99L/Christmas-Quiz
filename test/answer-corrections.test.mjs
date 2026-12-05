import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuizServer } from '../server/index.mjs';
const config=await loadQuestions('questions.json');
function fixture(){let now=1000;const quiz=new Quiz(structuredClone(config),null,()=>{},()=>now);const id=quiz.join('Ada',TEAMS[0]);return {quiz,id,player:quiz.authenticate(id.id,id.token),time:t=>{now=t;}};}

test('Revisions prevent stale retries and concurrent edits from replacing a newer saved answer',()=>{
 const {quiz,player,time}=fixture();quiz.control('next');
 quiz.submit(player,'q01',0,0);time(2000);quiz.submit(player,'q01',1,1);
 const saved=structuredClone(quiz.me(player).answer);
 assert.throws(()=>quiz.submit(player,'q01',2,1),e=>e.status===409);
 assert.deepEqual(quiz.me(player).answer,saved);
 time(3000);const retry=quiz.submit(player,'q01',1,1);assert.equal(retry.revision,2);assert.equal(retry.submittedAt,2000);
 assert.throws(()=>quiz.submit(player,'q01',9,2),/valid answer/);
 assert.throws(()=>quiz.submit(player,'q01',2,1.5),/refresh your saved answer/);
 assert.equal(quiz.snapshot().answerCount,1);assert.equal(quiz.me(player).points,0);
 quiz.control('lock');assert.throws(()=>quiz.submit(player,'q01',2,2),/locked/);quiz.submit(player,'q01',1,1);
 quiz.control('reveal');assert.equal(quiz.me(player).points,3);
});

test('Estimate corrections change final distance and points; the database deadline closes changes',()=>{
 const {quiz,player,time}=fixture();const otherId=quiz.join('Ben',TEAMS[1]);const other=quiz.authenticate(otherId.id,otherId.token);
 quiz.control('next');quiz.control('lock');quiz.control('reveal');quiz.control('next');
 quiz.submit(other,'q02',44639,0);
 quiz.submit(player,'q02',0,0);time(2000);quiz.submit(player,'q02',44640,1);
 const deadline=quiz.state.deadline;time(deadline);
 assert.throws(()=>quiz.submit(player,'q02',44641,2),e=>e.status===409);
 assert.equal(quiz.state.phase,'locked');assert.equal(quiz.me(player).answer.value,44640);
 quiz.control('reveal');assert.equal(quiz.me(player).result.difference,0);assert.equal(quiz.me(player).points,5);assert.equal(quiz.me(other).points,4);
 const exported=quiz.exportSnapshot();assert.equal(exported.answers.length,2);const final=exported.answers.find(a=>a.playerId===player.id);assert.equal(final.value,44640);assert.equal(final.submittedAt,2000);
});

test('Tiebreaker corrections preserve eligibility and regular scores, and use the final saved estimate',()=>{
 const {quiz,player}=fixture();quiz.join('Ben',TEAMS[1]);const id=quiz.join('Cleo',TEAMS[2]);const other=quiz.authenticate(id.id,id.token);
 for(let i=0;i<12;i++){quiz.control('next');if(i===0){quiz.submit(player,quiz.question.id,quiz.question.correctAnswer);const ben=quiz.state.players.find(p=>p.name==='Ben');quiz.submit(ben,quiz.question.id,quiz.question.correctAnswer);}quiz.control('lock');quiz.control('reveal');}
 quiz.control('tiebreaker');
 quiz.submit(player,'q13',1,0);quiz.submit(player,'q13',384400,1);
 assert.throws(()=>quiz.submit(other,'q13',384400,0),e=>e.status===403);
 quiz.control('lock');assert.throws(()=>quiz.submit(player,'q13',384399,2),/locked/);
 quiz.control('reveal');assert.equal(quiz.me(player).result.rank,1);assert.equal(quiz.me(player).result.difference,0);assert.equal(quiz.me(player).points,3);
});

test('HTTP corrections use the current revision and preserve one answer and its final scored value',async()=>{
 const app=await createQuizServer({password:'QA-answer-corrections'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 try{
  const id=await(await post('/api/join',{name:'Ada',team:TEAMS[0]})).json();const headers={'X-Player-Id':id.id,'X-Player-Token':id.token};
  const login=await post('/api/admin/login',{password:'QA-answer-corrections'});const cookie=login.headers.get('set-cookie').split(';')[0];
  const action=action=>post('/api/admin/action',{action},{Cookie:cookie});await action('next');
  const send=(value,expectedRevision)=>post('/api/answer',{questionId:'q01',value,expectedRevision},headers);
  assert.equal((await send(0,0)).status,200);assert.equal((await send(1,1)).status,200);
  assert.equal((await send(0,0)).status,409);assert.equal((await send(1,1)).status,200);
  const saved=await(await fetch(base+'/api/me',{headers})).json();assert.equal(saved.answer.revision,2);assert.equal(saved.answer.value,1);
  assert.equal(app.quiz.snapshot().answerCount,1);await action('lock');assert.equal((await send(2,2)).status,409);
  await action('reveal');assert.equal(app.quiz.exportSnapshot().answers[0].value,1);assert.equal(app.quiz.me(app.quiz.authenticate(id.id,id.token)).points,3);
 }finally{await app.close();}
});

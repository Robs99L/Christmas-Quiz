import { TEAMS } from '../public/teams.js';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { query, sqlLiteral } from './supabase-management.mjs';

const c = await createSupabaseTestCopy();
const cases = [], players = [];
const teams = TEAMS;
const adminArgs = () => ({p_admin_token:c.token});
const action = (name,payload={},status) => c.rpc('admin_action',{...adminArgs(),p_action:name,p_payload:payload},status);
const playerArgs = p => ({p_player_id:p.id,p_player_token:p.token});
const me = (p,status) => c.rpc('me',playerArgs(p),status);
const answer = (p,q,value,revision=0,status) => c.rpc('answer',{...playerArgs(p),p_question_id:q.id,p_value:value,p_expected_revision:revision},status);
const admin = () => c.rpc('admin_state',adminArgs());
const passed = name => {cases.push(name);console.log(JSON.stringify({passed:name}));};
let failure;
try {
  await c.rpc('admin_state',{p_admin_token:null},401);
  await c.rpc('admin_export',{p_admin_token:null},401);
  await c.rpc('admin_login',{p_password:'invalid-test-password'},401);
  const login = await c.rpc('admin_login',{p_password:c.password});
  await c.rpc('admin_logout',{p_admin_token:login.token});
  await c.rpc('admin_state',{p_admin_token:login.token},401);
  passed('Host password, protected operations and logout');
  await c.rpc('join',{p_name:'Invalid team',p_team:'invalid',p_join_token:randomBytes(32).toString('hex')},400);
  for(let i=0;i<teams.length+2;i++) players.push(await c.rpc('join',{p_name:`Functional player ${i}`,p_team:teams[i%teams.length],p_join_token:randomBytes(32).toString('hex')}));
  assert.notEqual(players[0].id,players[teams.length].id);
  const retry=await c.rpc('join',{p_name:'Functional player 0',p_team:teams[0],p_join_token:players[0].token});
  assert.equal(retry.id,players[0].id);assert.equal((await c.rpc('state')).playerCount,teams.length+2);
  await c.rpc('me',{p_player_id:players[0].id,p_player_token:'forged'},401);
  await c.rpc('change_team',{...playerArgs(players[0]),p_team:teams[2]});
  assert.equal((await me(players[0])).team,teams[2]);
  await c.rpc('change_team',{...playerArgs(players[0]),p_team:teams[0]});
  const allTeams = (await c.rpc('state')).teams;
  assert.deepEqual(new Set(allTeams.map(team=>team.name)),new Set(teams));
  assert.equal((await me(players[teams.length-1])).team,'Sustainability');
  await c.rpc('change_team',{...playerArgs(players[0]),p_team:'Sustainability'});
  assert.equal((await me(players[0])).team,'Sustainability');
  assert.equal((await c.rpc('state')).teams.find(team=>team.name==='Sustainability').count,2);
  await c.rpc('change_team',{...playerArgs(players[0]),p_team:teams[0]});
  const recovered=await c.rpc('join',{p_name:'  FUNCTIONAL   PLAYER 0  ',p_team:teams[0],p_join_token:randomBytes(32).toString('hex')});
  assert.equal(recovered.id,players[0].id);assert.equal((await c.rpc('state')).playerCount,teams.length+2);
  assert.equal((await me(players[0])).id,players[0].id);assert.equal((await me(recovered)).id,players[0].id);
  passed('Eight teams, idempotent registration, same-name recovery, reconnect and team correction');
  const imported=await c.rpc('admin_import_questions',{...adminArgs(),p_config:c.config});
  assert.equal(imported.questions.length,13);assert.equal(imported.playerCount,teams.length+2);
  passed('Uploaded bank imports atomically and preserves participants');
  const q01=c.config.questions[0];
  await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q01.id,p_duration_seconds:4},400);
  await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q01.id,p_duration_seconds:601},400);
  await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q01.id,p_duration_seconds:5});
  await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q01.id,p_duration_seconds:300});
  await action('tiebreaker',{},409);
  for(let index=0;index<12;index++) {
    const started=await action('next');const q=started.question;
    const open=await c.rpc('state');assert.equal(open.questionNumber,index+1);
    assert(!('correctAnswer' in open.question),'Unrevealed solution exposed.');
    assert(!('questions' in open),'Private bank exposed.');
    await action('reveal',{},409);
    if(index===0){
      assert(Math.abs((started.deadline-started.serverTime)/1000-300)<3);
      await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q.id,p_duration_seconds:10},409);
      const late=await c.rpc('join',{p_name:'Late join',p_team:teams[teams.length-1],p_join_token:randomBytes(32).toString('hex')});
      assert.equal((await me(late)).points,0);assert.equal((await me(late)).eligible,true);
      await c.rpc('change_team',{...playerArgs(players[0]),p_team:teams[2]},409);
      await c.rpc('admin_import_questions',{...adminArgs(),p_config:c.config},409);
      await answer(players[0],q,'invalid',0,400);
      const incorrect=(q.correctAnswer+1)%q.options.length;
      const first=await answer(players[0],q,incorrect);assert.equal(first.revision,1);
      const corrected=await answer(players[0],q,q.correctAnswer,1);assert.equal(corrected.revision,2);
      const repeated=await answer(players[0],q,q.correctAnswer,1);assert.equal(repeated.submittedAt,corrected.submittedAt);
      await answer(players[0],q,incorrect,1,409);
      assert.equal((await me(players[0])).answer.value,q.correctAnswer);
      const combined = await c.rpc('player_state', playerArgs(players[0]));
      assert.equal(combined.player.answer.value, q.correctAnswer);assert.equal(combined.player.answer.revision, 2);
      assert.equal(combined.state.question.id, combined.player.questionId);
      assert(!('correctAnswer' in combined.state.question));
      assert(!JSON.stringify(combined).includes(players[0].token));
      const forged = await c.rpc('player_state', {p_player_id:players[0].id,p_player_token:'forged'});
      assert.equal(forged.player.status,401);assert(!('answer' in forged.player));
      await answer(players[1],q,q.correctAnswer);
      await answer(players[2],q,incorrect);
      for(const p of players.slice(3,teams.length))await answer(p,q,q.correctAnswer);
      passed('Per-question time, late registration, answer revisions and hidden solutions');
    }else if(q.type==='multiple-choice'){
      await answer(players[0],q,q.correctAnswer);await answer(players[1],q,q.correctAnswer);
    }else if(q.type==='number'){
      for(let i=0;i<7;i++)await answer(players[i],q,q.correctAnswer+[-1,1,-2,2,-3,3,-4][i]);
      const corrected=await answer(players[0],q,q.correctAnswer-5,1);assert.equal(corrected.revision,2);
      await answer(players[0],q,q.correctAnswer-1,2);
    }
    await action('lock');
    const p=players[0], saved=(await me(p)).answer;
    await answer(p,q,q.type==='multiple-choice'?(saved.value+1)%q.options.length:saved.value+10,saved.revision,409);
    const revealed=await action('reveal');
    assert.equal(revealed.phase,'reveal');
    const scored=await me(players[0]);
    if(q.type==='multiple-choice'){
      assert.equal(scored.result.points,3);
      if(index===0)assert.equal((await me(players[2])).result.points,0);
    }else{
      assert.deepEqual(revealed.estimateResults.map(row=>[row.rank,row.points]),[[1,5],[1,5],[3,3],[3,3],[5,1],[5,1],[7,0]]);
      passed('Estimates: distance, equal-distance ties, skipped ranks, fifth-place ties and corrections');
    }
    await action('reveal');assert.equal((await me(players[0])).points,scored.points);
    const ranking=await action('ranking');assert.equal(ranking.phase,'ranking');
    for(const t of ranking.teams){
      const members=ranking.players.filter(p=>p.team===t.name);
      assert.equal(t.count,members.length);assert.equal(t.total,members.reduce((sum,p)=>sum+p.points,0));
      assert.equal(t.average,t.count?t.total/t.count:0);
    }
  }
  passed('All twelve rounds, MC scoring, repeat reveal, team totals and averages');
  const preFinal=await admin();const leaders=preFinal.teams.filter(t=>t.rank===1&&t.count>0);
  assert.deepEqual(new Set(leaders.map(t=>t.name)),new Set(teams.slice(0,2)));
  const expectedFinalists=preFinal.players.filter(p=>teams.slice(0,2).includes(p.team)).map(p=>p.id);
  const final=await action('tiebreaker',{finalists:[players[2].id]});
  assert.deepEqual(new Set(final.finalists),new Set(expectedFinalists));
  assert.equal((await me(players[teams.length])).eligible,true);assert.equal((await me(players[2])).eligible,false);
  await answer(players[2],final.question,final.question.correctAnswer,0,403);
  await answer(players[0],final.question,final.question.correctAnswer);
  await answer(players[1],final.question,final.question.correctAnswer+2);
  await answer(players[teams.length],final.question,final.question.correctAnswer);
  await action('lock');await action('reveal');const finalRanking=await action('ranking');
  assert.equal((await me(players[0])).result.rank,1);assert.equal((await me(players[teams.length])).result.rank,1);
  assert.deepEqual(finalRanking.players.map(p=>[p.id,p.points]),preFinal.players.map(p=>[p.id,p.points]));
  passed('Tiebreaker includes every leading-team member, excludes others and preserves regular points');
  const exported=await c.rpc('admin_export',adminArgs());
  assert.equal(exported.players.length,teams.length+3);assert.equal(exported.questions.length,13);
  assert.equal(exported.teams.length,teams.length);
  assert.equal(exported.teams.find(team=>team.name==='Sustainability').total,3);
  assert(exported.answers.every(a=>Number.isFinite(a.submittedAt)&&a.questionId&&a.playerId&&Number.isFinite(a.points)));
  assert.equal(exported.answers.find(a=>a.playerId===players[0].id&&a.questionId===q01.id).value,q01.correctAnswer);
  assert(!JSON.stringify(exported).includes(players[0].token));
  assert.deepEqual((await admin()).players,finalRanking.players);
  passed('Consistent export includes identity, team, final answers, points, ranks and timestamps');
  await action('reset',{confirm:'invalid'},400);
  const reset=await action('reset',{confirm:'RESET'});
  assert.equal(reset.playerCount,0);assert.equal(reset.questionNumber,0);assert.equal(reset.phase,'lobby');
  assert.notEqual(reset.sessionId,preFinal.sessionId);
  assert.deepEqual(reset.questions.map(q=>q.prompt),c.config.questions.map(q=>q.prompt));
  assert.equal(reset.questions[0].durationSeconds,300);
  await me(players[0],401);
  const expired = await c.rpc('player_state', playerArgs(players[0]));
  assert.equal(expired.player.status,401);assert.equal(expired.state.phase,'lobby');
  await c.rpc('admin_set_duration',{...adminArgs(),p_question_id:q01.id,p_duration_seconds:5});
  const timedPlayer=await c.rpc('join',{p_name:'Deadline QA',p_team:teams[0],p_join_token:randomBytes(32).toString('hex')});
  await action('next');await query(`update ${c.schema}.settings set deadline=clock_timestamp()-interval '1 second' where id`);
  await answer(timedPlayer,q01,q01.correctAnswer,0,409);assert.equal((await c.rpc('state')).phase,'locked');
  passed('Reset preserves bank and durations, revokes identities; database deadline rejects late answers');
}catch(error){failure=error;}
finally{await c.cleanup();}
const report={result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),backend:'Supabase Data API; isolated clone of installed functions and uploaded questions',cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true};
if(failure)report.failure=failure instanceof assert.AssertionError?failure.message:'Functional check failed.';
await writeFile('qa/supabase-functional-report.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
if(failure)throw failure;

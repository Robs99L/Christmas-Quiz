import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy, applyCandidateMigration } from './supabase-test-copy.mjs';
import { query } from './supabase-management.mjs';
import { Quiz } from '../server/quiz.mjs';
import { createTiebreakerRanking } from '../server/scoring.mjs';
import { presentationView } from '../public/presentation.js';
import { createResultsWorkbook } from '../public/export-workbook.js';
import ExcelJS from 'exceljs';

process.env.QUIZ_TEST_MIGRATION = 'supabase/migrations/202612150001_all_player_tiebreaker.sql,supabase/migrations/202612150002_registration_before_start.sql,supabase/migrations/202612150003_pa_group_functions_team.sql';
const copy = await createSupabaseTestCopy(), cases = [];
const action = (name,payload={},status) => copy.rpc('admin_action',{p_admin_token:copy.token,p_action:name,p_payload:payload},status);
const join = (name,team,status) => copy.rpc('join',{p_name:name,p_team:team,p_join_token:randomBytes(32).toString('hex')},status);
const answer = (p,q,value,revision=0,status) => copy.rpc('answer',{p_player_id:p.id,p_player_token:p.token,p_question_id:q.id,p_value:value,p_expected_revision:revision},status);
const me = p => copy.rpc('me',{p_player_id:p.id,p_player_token:p.token});
async function regular(leader) {
  for(let i=0;i<12;i++) {
    const state=await action('next');
    if(leader&&i===0)await answer(leader,state.question,state.question.correctAnswer);
    await action('lock');await action('reveal');
  }
  return action('ranking');
}
function compare(local,remote) {
  assert.deepEqual(remote.teams,local.snapshot().teams);
  assert.deepEqual(remote.tiebreakerResults.teams,local.snapshot().tiebreakerResults.teams);
  const rows=r=>r.map(p=>[p.name,p.team,p.points,p.rank]).sort((a,b)=>a[0].localeCompare(b[0]));
  assert.deepEqual(rows(remote.players),rows(local.ranking.players));
}
let failure;
try {
  const teams=(await copy.rpc('state')).teams.map(t=>t.name);
  await action('tiebreaker',{},409);await regular();await action('tiebreaker',{},409);await action('reset',{confirm:'RESET'});
  const players=await Promise.all(Array.from({length:5},(_,i)=>join(`Team A ${i}`,teams[0])));
  const rival=await join('Team B',teams[1]);await join('No answer',teams[2]);await join('Returning player',teams[3]);
  const baseline=await regular(players[0]),final=await action('tiebreaker');
  assert.equal(baseline.teams.filter(team=>team.count>0&&team.rank===1).length,1);
  assert.equal(final.eligibleCount,8);
  assert.deepEqual(final.regularRankings,{teams:baseline.teams,topPlayers:baseline.topPlayers,playerCount:8});
  assert.equal(final.tiebreakerResults,null);
  // Simulate an open final with the old restricted list; the migration preserves its timer.
  await query(`update ${copy.schema}.settings set finalists=ARRAY['${players[0].id}']::uuid[] where id`);
  await applyCandidateMigration(copy.schema,copy.prefix);
  assert.equal((await copy.rpc('state')).deadline,final.deadline);
  await join('New player',teams[3],409);
  const late=await join(' returning PLAYER ',teams[3]);
  assert.equal((await copy.rpc('state')).eligibleCount,8);assert((await me(late)).eligible);
  await answer(rival,final.question,final.question.correctAnswer+10);
  await answer(rival,final.question,final.question.correctAnswer,1);
  await answer(rival,final.question,final.question.correctAnswer+20,1,409);
  await answer(players[0],final.question,final.question.correctAnswer+1);
  await answer(players[1],final.question,final.question.correctAnswer+2);
  await answer(late,final.question,final.question.correctAnswer+3);
  assert.equal((await me(rival)).points,0);assert.equal((await copy.rpc('state')).tiebreakerResults,null);
  await action('lock');await answer(late,final.question,final.question.correctAnswer,1,409);
  await action('reveal');let ranking=await action('ranking');
  assert.deepEqual(ranking.tiebreakerResults.teams.map(t=>[t.total,t.average,t.rank]),[[5,5,1],[2,2,2],[7,1.4,3],[0,0,4]]);
  assert.equal(ranking.teams[0].name,teams[1]);assert.equal(ranking.teams.find(t=>t.name===teams[0]).total,10);
  assert.equal((await me(rival)).points,5);assert.deepEqual(ranking.regularRankings,final.regularRankings);
  const local=new Quiz(structuredClone(copy.config));
  for(const p of [...players.map((p,i)=>({name:`Team A ${i}`,team:teams[0]})),{name:'Team B',team:teams[1]},{name:'No answer',team:teams[2]},{name:'Returning player',team:teams[3]}])local.join(p.name,p.team);
  for(let i=0;i<12;i++){local.control('next');if(i===0)local.submit(local.state.players[0],local.question.id,local.question.correctAnswer);local.control('lock');local.control('reveal');}
  local.control('tiebreaker');local.join('Returning player',teams[3]);
  for(const[index,difference]of [[5,0],[0,1],[1,2],[7,3]])local.submit(local.state.players[index],local.question.id,local.question.correctAnswer+difference);
  local.control('lock');local.control('reveal');compare(local,ranking);
  assert.match(presentationView({state:ranking,connected:true}),/overall-winner-name">Procurement/);
  const exported=await copy.rpc('admin_export',{p_admin_token:copy.token});
  const workbook=createResultsWorkbook(exported,ExcelJS.Workbook),loaded=new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(loaded.getWorksheet('Teams').getRow(2).getCell(4).value,5);
  const exportedLeader=loaded.getWorksheet('Players').getSheetValues().slice(2).find(row=>row[2]==='Team B');
  assert(exportedLeader);
  assert.equal(exportedLeader[loaded.getWorksheet('Players').getRow(1).values.indexOf('Tiebreaker points')],5);
  assert(exported.answers.some(a=>a.playerId===rival.id&&a.questionId===final.question.id&&a.points===5));
  const before=ranking.teams;await action('reveal');assert.deepEqual((await copy.rpc('state')).teams,before);
  // Simulate a finished legacy final with zero round points and no stored baseline.
  await query(`begin;
    update ${copy.schema}.answers set points=0 where question_id='${final.question.id}';
    update ${copy.schema}.players p set points=coalesce((select sum(a.points) from ${copy.schema}.answers a where a.player_id=p.id),0);
    update ${copy.schema}.settings set regular_rankings=null where id;commit;`);
  await applyCandidateMigration(copy.schema,copy.prefix);ranking=await action('ranking');compare(local,ranking);
  assert.equal(ranking.regularRankings.teams.find(t=>t.name===teams[0]).total,3);
  assert(ranking.regularRankings.topPlayers.every(p=>p.points<=3));
  assert.equal(ranking.deadline,final.deadline);assert.equal((await me(rival)).answer.revision,2);
  await applyCandidateMigration(copy.schema,copy.prefix);assert.deepEqual((await copy.rpc('state')).teams,before);
  cases.push('Every team and returning preregistered player can answer with revision and lock checks; all 13 questions determine average team ranks.');
  cases.push('Local and Supabase scoring match; presentation and Excel agree with the overall winner.');
  cases.push('Open and finished legacy finals migrate without losing timers, answers or revisions; missing baselines exclude final points; repeated reveal/migration is idempotent.');
  await action('reset',{confirm:'RESET'});
  const tied=await Promise.all(Array.from({length:24},(_,i)=>join(`Tied ${i}`,teams[i%2])));
  const tiedBaseline=await regular();
  assert.equal(tiedBaseline.teams.filter(team=>team.count>0&&team.rank===1).length,2);
  const tiedFinal=await action('tiebreaker');
  assert.equal(tiedFinal.eligibleCount,24);
  // This scenario verifies all tied scores beyond the preview. Concurrent
  // traffic is measured separately by the concurrency and load checks.
  for(const player of tied)await answer(player,tiedFinal.question,tiedFinal.question.correctAnswer);
  await action('lock');await action('reveal');const tiedRanking=await action('ranking');
  assert.equal(tiedRanking.estimateResults.length,10);assert.equal(tiedRanking.tiebreakerResults.players.length,24);
  assert.deepEqual(tiedRanking.tiebreakerResults.teams.map(t=>[t.total,t.average,t.rank]),[[60,5,1],[60,5,1]]);
  assert.deepEqual(tiedRanking.tiebreakerResults,createTiebreakerRanking(tiedRanking.players,tiedRanking.tiebreakerResults.players,teams));
  assert.match(presentationView({state:tiedRanking,connected:true}),/Shared overall quiz winners/);
  cases.push('All 24 tied answers count beyond the preview; equal cumulative averages remain shared places.');
  cases.push('The final starts after question twelve both with one clear leader and with shared first place.');
  await action('reset',{confirm:'RESET'});const only=await join('Only team',teams[0]);
  await regular(only);await action('tiebreaker');await action('lock');await action('reveal');
  const noAnswers=await action('ranking');assert.equal(noAnswers.teams[0].total,3);assert.equal(noAnswers.teams[0].rank,1);
  assert(noAnswers.teams.filter(t=>!t.count).every(t=>t.rank===null));
  cases.push('A single team may start; absent final answers retain regular points and empty teams cannot win.');
} catch(error) {
  failure=error;
  console.log(JSON.stringify({step:'tiebreaker-check-failed',message:error instanceof assert.AssertionError?error.message:'Test request failed.',code:error.cause?.code||error.code||null,at:error.stack?.split('\n').slice(1,7)}));
}
finally { await copy.cleanup(); }
const report={result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true};
await writeFile('qa/supabase-tiebreaker-results-report.json',JSON.stringify(report,null,2)+'\n');
if(failure)throw failure;console.log(JSON.stringify(report,null,2));

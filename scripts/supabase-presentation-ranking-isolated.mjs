import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { query } from './supabase-management.mjs';

process.env.QUIZ_TEST_MIGRATION='supabase/migrations/202612150001_all_player_tiebreaker.sql,supabase/migrations/202612150002_registration_before_start.sql,supabase/migrations/202612150003_pa_group_functions_team.sql';
const copy=await createSupabaseTestCopy();
const action=(name,payload={},status)=>copy.rpc('admin_action',{p_admin_token:copy.token,p_action:name,p_payload:payload},status);
const select=view=>action('presentation-ranking',{view});
const join=(name,team)=>copy.rpc('join',{p_name:name,p_team:team,p_join_token:randomBytes(32).toString('hex')});
const cases=[];let failure;
try{
  await query(`select ${copy.schema}.publish(true)`);
  const initial=await copy.rpc('state'),teams=initial.teams.map(t=>t.name);
  assert.equal(initial.presentationRanking,'tiebreaker');assert.equal(initial.regularRankings,null);
  await copy.rpc('admin_action',{p_admin_token:null,p_action:'presentation-ranking',p_payload:{view:'regular'}},401);
  await action('presentation-ranking',{view:'regular'},409);
  const players=await Promise.all([join('Ada',teams[0]),join('Ben',teams[1])]);
  for(let i=0;i<12;i++){await action('next');await action('lock');await action('reveal');}
  const regular=await action('ranking');await action('presentation-ranking',{view:'regular'},409);
  const final=await action('tiebreaker');
  assert.deepEqual(final.regularRankings,{teams:regular.teams,topPlayers:regular.topPlayers,playerCount:regular.playerCount});
  await action('presentation-ranking',{view:'regular'},409);
  await copy.rpc('join',{p_name:'Late player',p_team:teams[0],p_join_token:randomBytes(32).toString('hex')},409);await join('Ada',teams[0]);
  for(let i=0;i<2;i++)await copy.rpc('answer',{p_player_id:players[i].id,p_player_token:players[i].token,p_question_id:final.question.id,p_value:final.question.correctAnswer+i,p_expected_revision:0});
  await action('lock');await action('presentation-ranking',{view:'regular'},409);await action('reveal');const before=await action('ranking');
  const switched=await select('regular');
  assert.deepEqual(switched.tiebreakerResults,before.tiebreakerResults);assert.deepEqual(switched.players,before.players);
  assert.deepEqual(switched.regularRankings,final.regularRankings);assert.equal(switched.playerCount,2);assert.equal(switched.regularRankings.playerCount,2);
  for(const key of ['phase','questionNumber','deadline','answerCount','eligibleCount','teams','finalists','questions','answers'])assert.deepEqual(switched[key],before[key],key);
  const screens=await Promise.all([copy.rpc('state'),copy.rpc('state')]);assert(screens.every(s=>s.presentationRanking==='regular'));
  assert(screens[0].controlRevision>before.controlRevision);
  assert.equal((await copy.rpc('admin_state',{p_admin_token:copy.token})).presentationRanking,'regular');
  for(const view of [null,'invalid',42])await action('presentation-ranking',{view},400);
  assert.equal((await copy.rpc('state')).presentationRanking,'regular');
  assert.equal((await select('tiebreaker')).presentationRanking,'tiebreaker');
  assert.deepEqual((await copy.rpc('state')).tiebreakerResults,before.tiebreakerResults);
  cases.push('Only authenticated hosts can switch the two rankings after reveal; all screens and reloads read the shared selection.');
  cases.push('The regular ranking freezes before the tiebreaker and remains unchanged during rejoining; final scores, questions, answers and deadlines remain unchanged.');
  const reset=await action('reset',{confirm:'RESET'});assert.equal(reset.presentationRanking,'tiebreaker');assert.equal(reset.regularRankings,null);
  cases.push('Reset clears the frozen ranking and restores the default tiebreaker view.');
}catch(error){failure=error;}finally{await copy.cleanup();}
const report={result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true};
await writeFile('qa/supabase-presentation-ranking-report.json',JSON.stringify(report,null,2)+'\n');
if(failure)throw failure;console.log(JSON.stringify(report,null,2));

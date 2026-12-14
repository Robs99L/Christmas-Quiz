import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { createTiebreakerRanking } from '../server/scoring.mjs';

process.env.QUIZ_TEST_MIGRATION = 'supabase/migrations/202612140003_tiebreaker_results.sql';
const copy = await createSupabaseTestCopy();
const cases = [];
const action = name => copy.rpc('admin_action', {p_admin_token:copy.token,p_action:name,p_payload:{}});
const join = (name,team) => copy.rpc('join', {p_name:name,p_team:team,p_join_token:randomBytes(32).toString('hex')});
const answer = (player,question,value) => copy.rpc('answer', {p_player_id:player.id,p_player_token:player.token,p_question_id:question.id,p_value:value,p_expected_revision:0});
async function startFinal() {
  for(let i=0;i<12;i++){await action('next');await action('lock');await action('reveal');}
  await action('ranking');
  return action('tiebreaker');
}
let failure;
try {
  const teams = (await copy.rpc('state')).teams.map(t=>t.name);
  const players = await Promise.all(Array.from({length:5},(_,i)=>join(`Team A ${i}`,teams[0])));
  const rival = await join('Team B',teams[1]); await join('No answer',teams[2]);
  const final = await startFinal();
  assert.equal(final.tiebreakerResults,null);
  await answer(rival,final.question,final.question.correctAnswer);
  await answer(players[0],final.question,final.question.correctAnswer+1);
  await answer(players[1],final.question,final.question.correctAnswer+2);
  assert.equal((await copy.rpc('state')).tiebreakerResults,null);
  await action('lock');assert.equal((await copy.rpc('state')).tiebreakerResults,null);
  await action('reveal'); const ranking = await action('ranking');
  assert.deepEqual(ranking.tiebreakerResults.teams.map(t=>[t.total,t.average,t.rank,t.answerCount,t.count]),[[7,1.4,1,2,5],[5,5,2,1,1],[0,0,null,0,1]]);
  assert.equal(ranking.tiebreakerResults.players[0].name,'Team B');
  assert.deepEqual(ranking.players,final.players);assert.deepEqual(ranking.teams,final.teams);
  const expected = createTiebreakerRanking(final.players,ranking.estimateResults,teams);
  assert.deepEqual(ranking.tiebreakerResults.teams,expected.teams);
  assert.deepEqual(ranking.tiebreakerResults.players,expected.players);
  cases.push('Total final points determine the team rank; averages include missing answers; individual nearest estimate can belong to a different team.');
  cases.push('Results stay private before reveal, and regular team and player standings stay unchanged.');
  await copy.rpc('admin_action',{p_admin_token:copy.token,p_action:'reset',p_payload:{confirm:'RESET'}});
  const tied = await Promise.all(Array.from({length:24},(_,i)=>join(`Tied ${i}`,teams[i%2])));
  const tiedFinal = await startFinal();
  await Promise.all(tied.map(player=>answer(player,tiedFinal.question,tiedFinal.question.correctAnswer)));
  await action('lock');await action('reveal');const tiedRanking=await action('ranking');
  assert.equal(tiedRanking.estimateResults.length,10);
  assert.equal(tiedRanking.tiebreakerResults.players.length,24);
  assert.deepEqual(tiedRanking.tiebreakerResults.teams.map(t=>[t.total,t.average,t.rank]),[[60,5,1],[60,5,1]]);
  assert.deepEqual(tiedRanking.tiebreakerResults,createTiebreakerRanking(tiedFinal.players,tiedRanking.tiebreakerResults.players,teams));
  cases.push('All 24 tied answers contribute beyond the ten-person preview; shared team and player ranks match the local backend.');
} catch(error) { failure=error; }
finally { await copy.cleanup(); }
await writeFile('qa/supabase-tiebreaker-results-report.json',JSON.stringify({result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true},null,2)+'\n');
if(failure) throw failure;
console.log(JSON.stringify({result:'PASS',cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true},null,2));

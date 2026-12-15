import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { TEAMS } from '../public/teams.js';
import { createSupabaseTestCopy, applyCandidateMigration } from './supabase-test-copy.mjs';

const migration = 'supabase/migrations/202612150003_pa_group_functions_team.sql';
process.env.QUIZ_TEST_MIGRATION = 'supabase/migrations/202612150001_all_player_tiebreaker.sql,supabase/migrations/202612150002_registration_before_start.sql';
const copy = await createSupabaseTestCopy(), cases = [], teamName = 'PA & Group Functions';
const action = (name,payload={},status) => copy.rpc('admin_action',{p_admin_token:copy.token,p_action:name,p_payload:payload},status);
const join = (name,team,status) => copy.rpc('join',{p_name:name,p_team:team,p_join_token:randomBytes(32).toString('hex')},status);
const playerArgs = player => ({p_player_id:player.id,p_player_token:player.token});
const answer = (player,question,value) => copy.rpc('answer',{...playerArgs(player),p_question_id:question.id,p_value:value,p_expected_revision:0});
const admin = () => copy.rpc('admin_state',{p_admin_token:copy.token});
async function regular(players) {
  for(let round=0;round<12;round++) {
    const state=await action('next');
    if(round===0)for(const player of players)await answer(player,state.question,state.question.correctAnswer);
    await action('lock');await action('reveal');
  }
}
let failure;
try {
  const original = await join('Original member',TEAMS[0]);
  await regular([original]);
  const final = await action('tiebreaker');
  await answer(original,final.question,final.question.correctAnswer);
  const before = await admin();
  process.env.QUIZ_TEST_MIGRATION = migration;
  await applyCandidateMigration(copy.schema,copy.prefix);
  const after = await admin();
  assert.deepEqual(after.teams.map(team=>team.name),TEAMS);
  for(const key of ['sessionId','phase','questionNumber','deadline','players','answers','finalists','questions','answerCount','eligibleCount'])assert.deepEqual(after[key],before[key],key);
  assert.deepEqual(after.regularRankings.teams.slice(0,-1),before.regularRankings.teams);
  assert.deepEqual(after.regularRankings.topPlayers,before.regularRankings.topPlayers);
  assert.deepEqual(after.regularRankings.teams.at(-1),{name:teamName,count:0,total:0,average:0,rank:null});
  await applyCandidateMigration(copy.schema,copy.prefix);
  assert.deepEqual((await admin()).regularRankings,after.regularRankings);
  cases.push('Migration preserves existing participants, answers, scores, question bank, session and final timer; frozen standings gain only the new empty team and repeat migration is idempotent.');

  await action('reset',{confirm:'RESET'});
  const scorer=await join('New team scorer',teamName),waiting=await join('New team waiting',teamName),rival=await join('Small team scorer',TEAMS[0]);
  const moved=await copy.rpc('change_team',{...playerArgs(scorer),p_team:TEAMS[1]});assert.equal(moved.id,scorer.id);
  const returned=await copy.rpc('change_team',{...playerArgs(scorer),p_team:teamName});assert.equal(returned.id,scorer.id);
  await copy.rpc('change_team',{...playerArgs(scorer),p_team:'Invalid team'},400);
  await regular([scorer,rival]);
  const round=await action('tiebreaker');
  assert.equal(round.eligibleCount,3);assert((await copy.rpc('me',playerArgs(waiting))).eligible);
  await join('Late new player',teamName,409);
  assert.equal((await join(' new TEAM scorer ',teamName)).id,scorer.id);
  await answer(scorer,round.question,round.question.correctAnswer);
  await answer(rival,round.question,round.question.correctAnswer+1);
  await action('lock');await action('reveal');
  const result=await action('ranking');
  const cumulative=result.teams.find(team=>team.name===teamName),detail=result.tiebreakerResults.teams.find(team=>team.name===teamName);
  assert.deepEqual([cumulative.count,cumulative.total,cumulative.average,cumulative.rank],[2,8,4,2]);
  assert.deepEqual([detail.count,detail.answerCount,detail.total,detail.average,detail.rank],[2,1,5,2.5,2]);
  assert.equal(result.teams[0].name,TEAMS[0]);assert.equal((await copy.rpc('me',playerArgs(scorer))).points,8);
  const exported=await copy.rpc('admin_export',{p_admin_token:copy.token});
  assert.equal(exported.teams.length,TEAMS.length);assert.deepEqual(exported.teams,result.teams);
  assert.equal(exported.players.find(player=>player.id===scorer.id).team,teamName);
  cases.push('New team supports registration, team correction, reconnect and all-player tiebreaker; missing answers count in averages, cumulative ranking and export agree, and late signup remains closed.');
} catch(error) { failure=error; }
finally { await copy.cleanup(); }
if(failure)throw failure;
const report={result:'PASS',teamCount:TEAMS.length,cases,productionStatePreserved:true};
await writeFile('qa/supabase-teams-report.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));

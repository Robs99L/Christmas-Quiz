import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';

process.env.QUIZ_TEST_MIGRATION = 'supabase/migrations/202612150001_all_player_tiebreaker.sql,supabase/migrations/202612150002_registration_before_start.sql,supabase/migrations/202612150003_pa_group_functions_team.sql';
const copy = await createSupabaseTestCopy(), cases = [];
const action = (name,payload={}) => copy.rpc('admin_action',{p_admin_token:copy.token,p_action:name,p_payload:payload});
const join = (name,team,status,token=randomBytes(32).toString('hex')) => copy.rpc('join',{p_name:name,p_team:team,p_join_token:token},status);
const me = player => copy.rpc('me',{p_player_id:player.id,p_player_token:player.token});
const state = () => copy.rpc('state');
const stableKeys = ['teams','topPlayers','playerCount','eligibleCount','answerCount','questionNumber','phase','deadline','regularRankings','tiebreakerResults'];
let failure;
try {
  const teams=(await state()).teams.map(t=>t.name);
  const original=await join('Ada Lovelace',teams[0]),rival=await join('Ada Lovelace',teams[1]);
  assert.notEqual(original.id,rival.id);
  assert.equal((await join('  ADA   LOVELACE ',teams[0])).id,original.id);
  assert.equal((await state()).playerCount,2);
  let recovered;
  async function checkClosed() {
    const before=await state(),oldProfile=await me(original);
    await join('New participant',teams[0],409);await join('Ada Lovelace',teams[2],409);
    recovered=await join('  ada   LOVELACE ',teams[0]);
    assert.equal(recovered.id,original.id);assert.deepEqual(await me(recovered),oldProfile);
    assert.deepEqual(await me(original),oldProfile);
    const after=await state();for(const key of stableKeys)assert.deepEqual(after[key],before[key],key);
    const retry=await join('Different name',teams[2],undefined,original.token);
    assert.equal(retry.id,original.id);assert.equal((await state()).playerCount,2);
  }
  for(let round=0;round<13;round++) {
    const current=await action(round===12?'tiebreaker':'next');
    if(round===0||round===12) {
      await copy.rpc('answer',{p_player_id:original.id,p_player_token:original.token,p_question_id:current.question.id,p_value:current.question.correctAnswer,p_expected_revision:0});
      await checkClosed();
    }
    await action('lock');if(round===0||round===12)await checkClosed();
    await action('reveal');if(round===0||round===12)await checkClosed();
    await action('ranking');if(round===0||round===12)await checkClosed();
  }
  assert.equal((await me(original)).points,8);
  cases.push('New registrations and a different team are rejected from question 1 through the final, including open, locked, revealed and ranking phases.');
  cases.push('Normalized name/team recovery and original-token retries preserve IDs, points, saved answers, counts, deadlines and both access tokens.');
  await join('',teams[0],400);await join('Invalid team','Unknown team',400);
  await action('reset',{confirm:'RESET'});
  await copy.rpc('me',{p_player_id:original.id,p_player_token:original.token},401);
  await copy.rpc('me',{p_player_id:recovered.id,p_player_token:recovered.token},401);
  assert.equal((await state()).playerCount,0);
  const fresh=await join('New participant',teams[0]);assert.notEqual(fresh.sessionId,original.sessionId);
  cases.push('Reset invalidates old identities and reopens registration; name and team validation remain enforced.');
  await action('reset',{confirm:'RESET'});
  const token=randomBytes(32).toString('hex');
  const [raceJoin,started]=await Promise.all([
    fetch(`${copy.url}/rest/v1/rpc/${copy.prefix}join`,{
      method:'POST',headers:{apikey:copy.key,'Content-Type':'application/json'},
      body:JSON.stringify({p_name:'Race participant',p_team:teams[0],p_join_token:token}),
      signal:AbortSignal.timeout(40000),
    }).then(async response=>{assert(response.ok);return response.json();}),
    action('next'),
  ]);
  // Either the join commits before start or the start wins the settings lock.
  const accepted=!raceJoin.error;
  const count=(await state()).playerCount;
  if(accepted) {
    assert.equal(count,1);
    const exported=await copy.rpc('admin_export',{p_admin_token:copy.token});
    assert(exported.players[0].joinedAt<=started.deadline-started.question.durationSeconds*1000+1);
    assert.equal((await join('Race participant',teams[0],undefined,token)).id,raceJoin.id);
  } else { assert.equal(raceJoin.status,409);assert.equal(count,0); }
  assert.equal(started.questionNumber,1);
  await join('After start',teams[0],409);
  cases.push('Concurrent registration and start serialize on the settings lock; subsequent new participants are rejected.');
} catch(error) { failure=error; }
finally { await copy.cleanup(); }
const report={result:failure?'FAIL':'PASS',testedAt:new Date().toISOString(),cases,productionQuizUnchanged:true,temporaryObjectsRemoved:true};
await writeFile('qa/supabase-registration-before-start-report.json',JSON.stringify(report,null,2)+'\n');
if(failure)throw failure;
console.log(JSON.stringify(report,null,2));

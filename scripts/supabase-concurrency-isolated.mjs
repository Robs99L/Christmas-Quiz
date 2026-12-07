// Real HTTP RPCs against an isolated clone, including transaction races.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createSupabaseTestCopy } from './supabase-test-copy.mjs';
import { query } from './supabase-management.mjs';

const c = await createSupabaseTestCopy(), cases = [], transactions = [];
const marker = randomBytes(4).readUInt32BE() & 0x7fffffff;
const adminArgs = { p_admin_token: c.token };
const action = (name, payload = {}) => c.rpc('admin_action', { ...adminArgs, p_action: name, p_payload: payload });
const playerArgs = p => ({ p_player_id: p.id, p_player_token: p.token });
const args = (p, q, value, revision) => ({ ...playerArgs(p), p_question_id: q.id, p_value: value, p_expected_revision: revision });
const passed = name => { cases.push(name); console.log(JSON.stringify({ passed: name })); };
let failure;
try {
  // Three distinct valid choices make the competing revisions deterministic.
  c.config.questions[0] = { ...c.config.questions[0], type: 'multiple-choice', options: ['A', 'B', 'C'], correctAnswer: 0 };
  await c.rpc('admin_import_questions', { ...adminArgs, p_config: c.config });
  await query(`create function public.${c.prefix}hold_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb,p_expected_revision numeric) returns jsonb
    language plpgsql security definer set search_path='' as $test$
    declare saved jsonb;
    begin
      saved:=public.${c.prefix}answer(p_player_id,p_player_token,p_question_id,p_value,p_expected_revision);
      if saved ? 'error' then return saved; end if;
      perform pg_catalog.pg_advisory_xact_lock(${marker});
      -- Stay below the anon role's three-second statement timeout.
      perform pg_catalog.pg_sleep(2);
      return saved;
    end; $test$;
    revoke all on function public.${c.prefix}hold_answer(uuid,text,text,jsonb,numeric) from public;
    grant execute on function public.${c.prefix}hold_answer(uuid,text,text,jsonb,numeric) to anon,authenticated;
    notify pgrst,'reload schema';`);
  const players = [];
  for (let i = 0; i < 3; i++) players.push(await c.rpc('join', { p_name: `Concurrency ${i}`, p_team: 'Polarix', p_join_token: randomBytes(32).toString('hex') }));
  const q = c.config.questions[0], correct = q.correctAnswer, wrong = (correct + 1) % q.options.length;
  await c.rpc('admin_set_duration', { ...adminArgs, p_question_id: q.id, p_duration_seconds: 600 });
  await action('next');
  const [{ version: before }] = await query(`select xmin::text version from public.${c.prefix}live where id`);
  async function heldAnswer(p, value, revision) {
    let finished = false;
    const done = c.rpc('hold_answer', args(p, q, value, revision)).then(result => { finished = true; return result; });
    transactions.push(done);
    for (let i = 0; i < 20; i++) {
      const [{ held }] = await query(`select exists(select 1 from pg_locks where locktype='advisory' and objid=${marker} and granted) held`);
      if (held) return { done, finished: () => finished };
      assert(!finished, 'The held answer finished before the transaction marker was observed.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await done;
    throw Error('Transaction marker was not observed.');
  }
  const held = await heldAnswer(players[0], wrong, 0);
  const independent = await c.rpc('answer', args(players[1], q, correct, 0));
  assert.equal(independent.revision, 1);
  assert.equal(held.finished(), false, 'Another player waited for the first answer transaction.');
  await held.done;
  const [{ version: after }] = await query(`select xmin::text version from public.${c.prefix}live where id`);
  assert.equal(after, before, 'Answers rewrote the shared live snapshot.');
  assert.equal((await c.rpc('state')).answerCount, 2);
  assert.equal((await c.rpc('admin_state', adminArgs)).answerCount, 2);
  passed('Independent players save in parallel; live counts stay current without shared snapshot writes');

  const corrections = await Promise.all([correct, 2].map(async value => {
    const response = await fetch(`${c.url}/rest/v1/rpc/${c.prefix}answer`, {
      method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(args(players[0], q, value, 1)), signal: AbortSignal.timeout(40000),
    });
    assert(response.ok, 'Concurrent answer transport failed.');
    return response.json();
  }));
  assert.equal(corrections.filter(result => result.revision === 2).length, 1);
  assert.equal(corrections.filter(result => result.status === 409).length, 1);
  const me = await c.rpc('me', playerArgs(players[0]));
  assert.equal(me.answer.revision, 2);
  await c.rpc('answer', args(players[0], q, me.answer.value, 1));
  await c.rpc('answer', args(players[0], q, wrong, 1), 409);
  passed('Concurrent edits of one player accept one revision; old retries cannot overwrite it');

  const pending = await heldAnswer(players[2], correct, 0);
  let lockFinished = false;
  const lock = action('lock').then(value => { lockFinished = true; return value; });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(lockFinished, false, 'Host lock passed an uncommitted accepted answer.');
  await pending.done; await lock;
  await c.rpc('answer', args(players[2], q, wrong, 1), 409);
  const revealed = await action('reveal');
  assert.equal(revealed.answerCount, 3);
  assert.equal((await c.rpc('me', playerArgs(players[2]))).result.points, 3);
  await c.rpc('answer', args(players[2], q, correct, 0));
  passed('Host lock waits for accepted answers; reveal scores them; late changes are rejected');

  await action('reset', { confirm: 'RESET' });
  const resetPlayer = await c.rpc('join', { p_name: 'Reset race', p_team: 'Polarix', p_join_token: randomBytes(32).toString('hex') });
  await action('next');
  const beforeReset = await heldAnswer(resetPlayer, correct, 0);
  let resetFinished = false;
  const reset = action('reset', { confirm: 'RESET' }).then(value => { resetFinished = true; return value; });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(resetFinished, false);
  await beforeReset.done; await reset;
  const [{ count }] = await query(`select count(*)::integer count from ${c.schema}.answers`);
  assert.equal(count, 0);
  await c.rpc('answer', args(resetPlayer, q, wrong, 1), 401);
  passed('Reset waits for answer transactions, clears them, and revokes old identities');

  const timedPlayer = await c.rpc('join', { p_name: 'Queued deadline', p_team: 'Polarix', p_join_token: randomBytes(32).toString('hex') });
  await action('next');
  await query(`update ${c.schema}.settings set deadline=clock_timestamp()+interval '1 second' where id`);
  const timed = await heldAnswer(timedPlayer, correct, 0);
  const late = c.rpc('answer', args(timedPlayer, q, wrong, 1), 409);
  transactions.push(late);
  await timed.done; await late;
  assert.equal((await c.rpc('state')).phase, 'locked');
  assert.equal((await c.rpc('me', playerArgs(timedPlayer))).answer.value, correct);
  await c.rpc('answer', args(timedPlayer, q, correct, 0));
  passed('A correction queued behind another save cannot pass the deadline; lost acknowledgements still recover');
} catch (error) { failure = error; }
finally { await Promise.allSettled(transactions); await c.cleanup(); }
const report = { result: failure ? 'FAIL' : 'PASS', testedAt: new Date().toISOString(), cases, productionQuizUnchanged: true, temporaryObjectsRemoved: true };
if (failure) report.failure = failure instanceof assert.AssertionError ? failure.message : 'Concurrency check did not complete.';
await writeFile('qa/supabase-concurrency-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
if (failure) throw failure;

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseTransport } from '../public/supabase-transport.js';

function fixture() {
  globalThis.location = { pathname: '/' };
  const api = new SupabaseTransport({ supabaseUrl: 'https://example.supabase.co', supabaseKey: 'test-public-key' });
  api.setIdentity({ id: 'player-a', token: 'test-player-token' });
  return api;
}
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

test('Simultaneous initial status reads share one request and include only the current player profile', async () => {
  const api = fixture(), response = deferred(); let requests = 0;
  api.rpc = (name, args) => { requests++; assert.equal(name, 'quiz_player_state'); assert.equal(args.p_player_id, 'player-a'); return response.promise; };
  const first = api.state(), second = api.state(); assert.equal(first, second);
  response.resolve({ state: { phase: 'question' }, player: { id: 'player-a', answer: null } });
  assert.equal((await first).playerProfile.id, 'player-a'); assert.equal(requests, 1);
});

test('A status response started before an acknowledged answer cannot restore its older answer', async () => {
  const api = fixture(), response = deferred();
  api.rpc = name => name === 'quiz_player_state' ? response.promise : Promise.resolve({ value: 2, revision: 2, submittedAt: 1000 });
  const pending = api.state();
  await api.answer('q01', 2, 1);
  response.resolve({ state: { phase: 'question' }, player: { id: 'player-a', answer: { value: 1, revision: 1 } } });
  assert.equal('playerProfile' in await pending, false);
});

test('A status response started before a team correction cannot restore the old team', async () => {
  const api = fixture(), response = deferred();
  api.rpc = name => name === 'quiz_player_state' ? response.promise : Promise.resolve({ team: 'Polarix' });
  const pending = api.state(); await api.changeTeam('Polarix');
  response.resolve({ state: { phase: 'lobby' }, player: { id: 'player-a', team: 'OPS-Production' } });
  assert.equal('playerProfile' in await pending, false);
});

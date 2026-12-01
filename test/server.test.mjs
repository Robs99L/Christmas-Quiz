import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQuizServer } from '../server/index.mjs';

test('HTTP API enforces admin/password, private responses, deadlines, persistence and realtime', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rb-quiz-test-'));
  let app = await createQuizServer({ password: 'test-password', dataDir: directory, broadcastMs: 5 });
  const listen = async () => { await new Promise(r => app.server.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${app.server.address().port}`; };
  let base = await listen();
  const call = async (path, data, headers = {}) => {
    const response = await fetch(`${base}${path}`, { method: data === undefined ? 'GET' : 'POST', headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { response, value: await response.json() };
  };
  let reader;
  try {
    assert.equal((await call('/api/admin/state')).response.status, 401);
    assert.equal((await call('/api/admin/login', { password: 'bad' })).response.status, 401);
    const login = await call('/api/admin/login', { password: 'test-password' });
    const cookie = login.response.headers.get('set-cookie').split(';')[0];
    assert.match(login.response.headers.get('set-cookie'), /HttpOnly/);
    const qrDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=';
    await call('/api/admin/action', { action: 'settings', payload: { playerUrl: 'https://quiz.example/', qrDataUrl } }, { Cookie: cookie });
    const qrState = (await call('/api/state')).value;
    assert.match(qrState.qrUrl, /^\/api\/qr\?v=/);
    assert.equal(qrState.qrDataUrl, undefined); // keep large images outside broadcast payloads
    assert.equal(qrState.playerUrl, 'https://quiz.example/');
    const qrResponse = await fetch(base + qrState.qrUrl);
    assert.equal(qrResponse.headers.get('content-type'), 'image/png');
    assert.ok((await qrResponse.arrayBuffer()).byteLength > 0);
    await call('/api/admin/action', { action: 'settings', payload: { qrDataUrl: null } }, { Cookie: cookie });
    const registration = await call('/api/join', { name: '<script>Ada</script>', team: 'Polarix' });
    const identity = registration.value;
    const playerHeaders = { 'X-Player-Id': identity.id, 'X-Player-Token': identity.token };
    const events = await fetch(`${base}/api/events`); reader = events.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: state/);
    assert.equal((await call('/api/admin/action', { action: 'next' }, { Cookie: cookie, Origin: 'https://other.example' })).response.status, 403);
    await call('/api/admin/action', { action: 'next' }, { Cookie: cookie });
    const snapshot = await call('/api/state');
    assert.equal(snapshot.value.question.correctAnswer, undefined);
    assert.equal(snapshot.value.players, undefined);
    assert.equal((await call('/questions.json')).response.status, 404);
    assert.equal((await call('/api/answer', { questionId: 'q01', value: 1 })).response.status, 401);
    assert.equal((await call('/api/answer', { questionId: 'q01', value: 1 }, playerHeaders)).response.status, 200);
    assert.equal((await call('/api/me', undefined, playerHeaders)).value.answer.value, 1);
    await call('/api/admin/action', { action: 'lock' }, { Cookie: cookie });
    assert.equal((await call('/api/answer', { questionId: 'q01', value: 0 }, playerHeaders)).response.status, 409);
    await call('/api/admin/action', { action: 'reveal' }, { Cookie: cookie });
    assert.equal((await call('/api/me', undefined, playerHeaders)).value.points, 3);
    const admin = (await call('/api/admin/state', undefined, { Cookie: cookie })).value;
    assert.equal(admin.question.correctAnswer, 1);
    assert.equal(admin.players[0].tokenHash, undefined);
    await reader.cancel(); reader = null; await app.close();
    app = await createQuizServer({ password: 'test-password', dataDir: directory }); base = await listen();
    assert.equal((await call('/api/me', undefined, playerHeaders)).value.points, 3);
    assert.equal((await call('/api/admin/state', undefined, { Cookie: cookie })).response.status, 401);
  } finally { if (reader) await reader.cancel(); await app.close(); await rm(directory, { recursive: true, force: true }); }
});

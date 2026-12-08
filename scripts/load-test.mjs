import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { writeFile, mkdir } from 'node:fs/promises';
import { createQuizServer } from '../server/index.mjs';
import { TEAMS } from '../server/questions.mjs';

const app = await createQuizServer({ password: 'load-test', broadcastMs: 100 });
await new Promise(r => app.server.listen({ port: 0, host: '127.0.0.1', backlog: 2048 }, r));
const base = `http://127.0.0.1:${app.server.address().port}`, controllers = [], readers = [], latencies = [];
let connectionRetries = 0;
const post = async (path, data, headers = {}) => {
  const start = performance.now();
  let response;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) }); break; }
    catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || attempt === 4) throw error;
      connectionRetries++; await new Promise(r => setTimeout(r, (attempt + 1) * 100));
    }
  }
  const value = await response.json(); latencies.push(performance.now() - start);
  assert.equal(response.ok, true, value.error); return { value, response };
};
const timeout = setTimeout(() => { console.error('Load test exceeded 60 seconds.'); process.exit(1); }, 60_000);
async function batch(items, size, task) {
  const result = [];
  for (let i = 0; i < items.length; i += size) result.push(...await Promise.all(items.slice(i, i + size).map(task)));
  return result;
}
try {
  const login = await post('/api/admin/login', { password: 'load-test' });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  const identities = await batch(Array.from({ length: 300 }, (_, i) => i), 25, i => post('/api/join', { name: `Player ${i + 1}`, team: TEAMS[i % TEAMS.length] }).then(r => r.value));
  await batch(identities, 25, async () => {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(`${base}/api/events`, { signal: controller.signal });
    const reader = response.body.getReader(); readers.push(reader);
    const initial = new TextDecoder().decode((await reader.read()).value);
    assert.match(initial, /"playerCount":300/);
  });
  await post('/api/admin/action', { action: 'next' }, { Cookie: cookie });
  const nextStates = readers.map(async reader => {
    let buffer = '';
    while (!buffer.includes('"questionNumber":1')) buffer += new TextDecoder().decode((await reader.read()).value);
    assert.match(buffer, /"phase":"question"/);
  });
  await Promise.all(nextStates);
  const answersStarted = performance.now();
  await Promise.all(identities.map(identity => post('/api/answer', { questionId: 'q01', value: 1 }, { 'X-Player-Id': identity.id, 'X-Player-Token': identity.token })));
  const answerBatchMs = performance.now() - answersStarted;
  await post('/api/admin/action', { action: 'lock' }, { Cookie: cookie });
  await post('/api/admin/action', { action: 'reveal' }, { Cookie: cookie });
  await Promise.all(readers.map(async reader => {
    let buffer = '';
    while (!buffer.includes('"phase":"reveal"')) buffer += new TextDecoder().decode((await reader.read()).value);
    assert.match(buffer, /"answerCount":300/);
  }));
  assert.equal(app.quiz.snapshot().answerCount, 300);
  assert.equal(app.quiz.ranking.players.filter(p => p.points === 3).length, 300);
  latencies.sort((a, b) => a - b);
  const report = { testedAt: new Date().toISOString(), environment: 'local Node.js server / loopback', concurrentLiveConnections: 300, concurrentAnswerRequests: 300, connectionRetries, registeredPlayers: 300, acceptedAnswers: 300, realtimeQuestionAndRevealDeliveredTo: 300, answerBatchMs: Math.round(answerBatchMs), requestP95Ms: Math.round(latencies[Math.floor(latencies.length * .95)]), result: 'PASS', limitation: 'This validates the local transport, not a future Supabase/Netlify deployment or the event Wi-Fi.' };
  await mkdir('qa', { recursive: true }); await writeFile('qa/load-test-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  clearTimeout(timeout); controllers.forEach(c => c.abort());
  await Promise.allSettled(readers.map(reader => reader.cancel())); await app.close();
}

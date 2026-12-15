import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { createQuizServer } from '../server/index.mjs';
import { adminView } from '../public/admin.js';

const config = await loadQuestions('questions.json');

test('Changing team preserves identity and registration count, updates standings, and closes at question 1', () => {
  const quiz = new Quiz(structuredClone(config));
  const identity = quiz.join('Ada', TEAMS[0]);
  const player = quiz.authenticate(identity.id, identity.token);
  assert.throws(() => quiz.changeTeam(player, 'Other'), /valid team/);
  const me = quiz.changeTeam(player, TEAMS[5]);
  assert.equal(me.id, identity.id); assert.equal(me.team, TEAMS[5]);
  assert.equal(quiz.snapshot().playerCount, 1);
  assert.equal(quiz.snapshot().teams.find(t => t.name === TEAMS[0]).count, 0);
  assert.equal(quiz.snapshot().teams.find(t => t.name === TEAMS[5]).count, 1);
  quiz.changeTeam(player, TEAMS[5]);
  assert.equal(quiz.snapshot().playerCount, 1);
  const restored = new Quiz(structuredClone(config), structuredClone(quiz.state));
  assert.equal(restored.authenticate(identity.id, identity.token).team, TEAMS[5]);
  quiz.control('next');
  assert.throws(() => quiz.changeTeam(player, TEAMS[1]), e => e.status === 409);
  quiz.control('lock'); quiz.control('reveal'); quiz.control('ranking');
  assert.throws(() => quiz.changeTeam(player, TEAMS[1]), e => e.status === 409);
  quiz.control('reset', {confirm:'RESET'});
  assert.throws(() => quiz.changeTeam(player, TEAMS[1]), e => e.status === 401);
});

test('Host answer times are validated, used by server deadlines, immutable after starting, and retained on reset', () => {
  let time = 1000;
  const quiz = new Quiz(structuredClone(config), null, () => {}, () => time);
  for (const invalid of [4,601,12.5,null,'30',NaN,Infinity]) assert.throws(() => quiz.setDuration('q01', invalid), /whole answer time/);
  assert.throws(() => quiz.setDuration('unknown', 45), /valid question/);
  quiz.setDuration('q01', 45); quiz.setDuration('q13', 90);
  const identity = quiz.join('Ada', TEAMS[0]);
  const player = quiz.authenticate(identity.id, identity.token);
  quiz.control('next'); assert.equal(quiz.snapshot().question.durationSeconds, 45); assert.equal(quiz.state.deadline, 46000);
  assert.equal(quiz.snapshot().question.correctAnswer, undefined);
  assert.throws(() => quiz.setDuration('q01', 60), e => e.status === 409);
  const deadline = quiz.state.deadline;
  quiz.setDuration('q02', 60); assert.equal(quiz.state.deadline, deadline);
  time = 45999; quiz.submit(player, 'q01', 1);
  time = 46000; quiz.expire(); assert.equal(quiz.state.phase, 'locked');
  quiz.control('reveal'); quiz.control('next'); assert.equal(quiz.state.deadline, 106000);
  quiz.control('reset', {confirm:'RESET'});
  assert.equal(quiz.config.questions[0].durationSeconds, 45);
  assert.equal(quiz.config.questions[12].durationSeconds, 90);
});

test('Reset preserves all thirteen saved answer times in the admin fields and the next quiz deadlines', () => {
  const quiz = new Quiz(structuredClone(config), null, () => {}, () => 1000);
  const durations = [5, 11, 19, 27, 34, 43, 58, 76, 95, 120, 180, 300, 600];
  quiz.config.questions.forEach((question, index) => quiz.setDuration(question.id, durations[index]));
  const questions = structuredClone(quiz.adminSnapshot().questions);
  for (let session = 0; session < 2; session++) {
    quiz.join('Reset QA', TEAMS[0]);
    for (let index = 0; index < 13; index++) {
      quiz.control(index === 12 ? 'tiebreaker' : 'next');
      assert.equal(quiz.question.durationSeconds, durations[index]);
      assert.equal(quiz.state.deadline, 1000 + durations[index] * 1000);
      quiz.control('lock'); quiz.control('reveal');
    }
    quiz.control('reset', { confirm: 'RESET' });
    const admin = quiz.adminSnapshot();
    assert.equal(admin.playerCount, 0);
    assert.equal(admin.questionNumber, 0);
    assert.deepEqual(admin.questions, questions);
    const html = adminView({ state: quiz.snapshot(), admin, connected: true });
    admin.questions.forEach((question, index) => {
      assert.match(html, new RegExp(`id="duration-${question.id}"[^>]*value="${durations[index]}"`));
    });
    assert.match(html, /id="tiebreaker-duration-q13"[^>]*value="600"/);
  }
});

test('HTTP team changes require player credentials; host times require a current session and persist across restarts', async () => {
  const directory = await mkdtemp(join(tmpdir(),'rb-controls-'));
  let app = await createQuizServer({password:'test-controls-password',dataDir:directory});
  const listen = async () => { await new Promise(r => app.server.listen(0,'127.0.0.1',r)); return `http://127.0.0.1:${app.server.address().port}`; };
  let base = await listen();
  const post = (path,data,headers={}) => fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  const login = async () => (await post('/api/admin/login',{password:'test-controls-password'})).headers.get('set-cookie').split(';')[0];
  try {
    const id = await (await post('/api/join',{name:'Ada',team:TEAMS[0]})).json();
    const auth = {'X-Player-Id':id.id,'X-Player-Token':id.token};
    assert.equal((await post('/api/team',{team:TEAMS[1]})).status,401);
    assert.equal((await post('/api/team',{team:TEAMS[1]},{...auth,'X-Player-Token':'forged'})).status,401);
    assert.equal((await post('/api/team',{team:'Other'},auth)).status,400);
    const changed = await post('/api/team',{team:TEAMS[1]},auth); assert.equal(changed.status,200); assert.equal((await changed.json()).id,id.id);
    assert.equal((await post('/api/admin/duration',{questionId:'q01',durationSeconds:45},auth)).status,401);
    const cookie = await login();
    assert.equal((await post('/api/admin/duration',{questionId:'q01',durationSeconds:45},{Cookie:cookie})).status,200);
    await app.close(); app = await createQuizServer({password:'test-controls-password',dataDir:directory}); base = await listen();
    assert.equal(app.quiz.config.questions[0].durationSeconds,45);
    assert.equal(app.quiz.authenticate(id.id,id.token).team,TEAMS[1]);
    const newCookie = await login();
    await post('/api/admin/action',{action:'next'},{Cookie:newCookie});
    assert.equal((await post('/api/team',{team:TEAMS[0]},auth)).status,409);
    assert.equal((await post('/api/admin/duration',{questionId:'q01',durationSeconds:60},{Cookie:newCookie})).status,409);
    assert.equal((await post('/api/admin/duration',{questionId:'q02',durationSeconds:60},{Cookie:newCookie})).status,200);
    const durations = app.quiz.config.questions.map(question => question.durationSeconds);
    const reset = await post('/api/admin/action',{action:'reset',payload:{confirm:'RESET'}},{Cookie:newCookie});
    assert.equal(reset.status,200);
    assert.deepEqual((await reset.json()).questions.map(question => question.durationSeconds), durations);
    await app.close(); app = await createQuizServer({password:'test-controls-password',dataDir:directory}); base = await listen();
    assert.deepEqual(app.quiz.adminSnapshot().questions.map(question => question.durationSeconds), durations);
  } finally { await app.close(); await rm(directory,{recursive:true,force:true}); }
});

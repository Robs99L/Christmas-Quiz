import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTiebreakerRanking, rankEstimates } from '../server/scoring.mjs';
import { Quiz } from '../server/quiz.mjs';
import { loadQuestions, TEAMS } from '../server/questions.mjs';
import { presentationView } from '../public/presentation.js';
import { playerView } from '../public/player.js';
import { adminView } from '../public/admin.js';
import { escape } from '../public/ui.js';

const config = await loadQuestions('questions.json');
function startFinal(quiz) {
  for (let i = 0; i < 12; i++) { quiz.control('next'); quiz.control('lock'); quiz.control('reveal'); }
  quiz.control('ranking'); quiz.control('tiebreaker');
}

test('Team round ranks use average round points, while averages include missing team answers', () => {
  const finalists = [
    ...Array.from({length: 5}, (_,i) => ({id:`a${i}`,name:`A ${i}`,team:TEAMS[0]})),
    {id:'b',name:'B',team:TEAMS[1]}, {id:'c',name:'C',team:TEAMS[2]},
  ];
  const rows = rankEstimates([{playerId:'b',value:100},{playerId:'a0',value:101},{playerId:'a1',value:102}],100);
  const results = createTiebreakerRanking(finalists, rows, TEAMS);
  assert.deepEqual(results.teams.map(t=>[t.name,t.total,t.average,t.rank,t.answerCount,t.count]), [
    [TEAMS[1],5,5,1,1,1], [TEAMS[0],7,1.4,2,2,5], [TEAMS[2],0,0,3,0,1],
  ]);
  assert.equal(results.players[0].name,'B');
});

test('Every tied answer contributes to the team result beyond the ten-person preview', () => {
  const finalists = Array.from({length: 24},(_,i)=>({id:`p${i}`,name:`Player ${i}`,team:TEAMS[i%2]}));
  const results = createTiebreakerRanking(finalists,rankEstimates(finalists.map(p=>({playerId:p.id,value:100})),100),TEAMS);
  assert.equal(results.players.length,24);
  assert.deepEqual(results.teams.map(t=>[t.total,t.average,t.rank]),[[60,5,1],[60,5,1]]);
});

test('Final results stay private until reveal, persist after restore, and preserve regular standings', () => {
  const quiz = new Quiz(structuredClone(config));
  for (let i=0;i<12;i++) quiz.join(`Finalist ${i}`,TEAMS[i%2]);
  quiz.join('No answer team',TEAMS[2]);
  startFinal(quiz);
  const before = structuredClone(quiz.ranking);
  const target = quiz.question.correctAnswer;
  for (const p of quiz.state.players.slice(0,12)) quiz.submit(p,quiz.question.id,target);
  assert.equal(quiz.snapshot().tiebreakerResults,null);
  quiz.control('lock'); assert.equal(quiz.snapshot().tiebreakerResults,null);
  quiz.control('reveal'); quiz.control('ranking');
  const state = quiz.snapshot();
  assert.equal(state.estimateResults.length,10);
  assert.equal(state.tiebreakerResults.players.length,12);
  assert.deepEqual(state.tiebreakerResults.teams.map(t=>[t.total,t.average,t.rank]),[[30,5,1],[30,5,1],[0,0,3]]);
  assert.deepEqual(state.regularRankings.teams,before.teams);
  assert.deepEqual(quiz.ranking.players.slice(0,12).map(p=>p.points), Array(12).fill(5));
  assert.deepEqual(new Quiz(quiz.config,structuredClone(quiz.state)).snapshot().tiebreakerResults,state.tiebreakerResults);
  const me = quiz.me(quiz.state.players[0]);
  for (const phase of ['reveal','ranking']) {
    const snapshot = {...state,phase};
    for (const html of [presentationView({state:snapshot,connected:true}),playerView({state:snapshot,me,connected:true}),adminView({state:snapshot,admin:{...quiz.adminSnapshot(),phase},connected:true})]) {
      if (html.includes('tiebreaker-results--presentation')) {
        assert(html.indexOf('Final team standings') < html.indexOf('Top 10 tiebreaker guesses'));
        assert(!html.includes('tiebreaker-regular-results'));
        assert.equal((html.match(/class="player-row"/g) || []).length,10);
        for (const player of state.tiebreakerResults.players.slice(0,10)) assert(html.includes(`${player.name}</strong>`));
        assert(!html.includes('data-tiebreaker-page="1"'));
      } else {
        assert(html.indexOf('Final team standings') < html.indexOf('Tiebreaker top players'));
        assert.match(html,/Finalist 11/);
        assert(html.indexOf('Tiebreaker top players') < html.indexOf('Final standings after 12 questions'));
        assert.match(html,/Final team standings/);
        assert.match(html,/Final player standings/);
      }
      assert(!html.includes('Final rank 1:'));
      assert.match(html,/Shared overall quiz winners/);
      assert(html.indexOf('Shared overall quiz winners') < html.indexOf('Final team standings'));
    }
  }
});

test('No final answers preserve shared winners and explain the empty individual result', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('A',TEAMS[0]); quiz.join('B',TEAMS[1]);
  startFinal(quiz); quiz.control('lock'); quiz.control('reveal');
  assert(quiz.snapshot().tiebreakerResults.teams.every(t=>t.rank===1 && t.total===0));
  const html = presentationView({state:quiz.snapshot(),connected:true});
  assert.match(html,/No estimates were submitted/);
  assert(html.includes('leading-row'));
  assert(html.includes('overall-winner-name'));
});

test('Presentation shows every team, including missing final answers and empty teams without a rank', () => {
  const quiz = new Quiz(structuredClone(config));
  TEAMS.slice(0, 3).forEach((team, index) => quiz.join(`Member ${index}`, team));
  const scoringRound = quiz.config.questions.findIndex(question => question.type === 'multiple-choice');
  for (let i = 0; i < 12; i++) {
    quiz.control('next');
    if (i === scoringRound) quiz.state.players.slice(0, 2).forEach(player => quiz.submit(player, quiz.question.id, quiz.question.correctAnswer));
    quiz.control('lock'); quiz.control('reveal');
  }
  quiz.control('ranking'); quiz.control('tiebreaker');
  quiz.submit(quiz.state.players[0], quiz.question.id, quiz.question.correctAnswer);
  quiz.control('lock'); quiz.control('reveal');
  const state = quiz.snapshot();
  assert.deepEqual(state.tiebreakerResults.teams.map(team => team.name), TEAMS.slice(0, 3));
  // The winner must come from cumulative scores, not round-only details.
  state.tiebreakerResults.teams.push({ name: TEAMS[2], count: 1, answerCount: 1, rank: 1, total: 999 });
  const html = presentationView({ state, connected: true });
  assert.equal((html.match(/class="team-row tiebreaker-team-row /g) || []).length, TEAMS.length);
  assert.match(html, /Procurement/);
  assert.match(html, /No answer/);
  assert(html.includes('Production'));
  assert(!html.includes('999'));
  assert(html.includes(`--tiebreaker-team-count:${TEAMS.length};`));
  assert.match(html, /No registered players/);
  assert.match(html, /<span class="rank-number">—<\/span>/);
});

test('Presentation separates all cumulative team scores from the ten closest final guesses, including zero-point ranks', () => {
  const quiz = new Quiz(structuredClone(config));
  const leader = quiz.join('Regular leader without a final answer',TEAMS[0]);
  for (let i=0;i<12;i++) quiz.join(`Final guess ${i}`,TEAMS[1+i%2]);
  for (let i=0;i<12;i++) {
    quiz.control('next');
    quiz.submit(quiz.state.players.find(player=>player.id===leader.id),quiz.question.id,quiz.question.correctAnswer);
    quiz.control('lock');quiz.control('reveal');
  }
  quiz.control('tiebreaker');
  quiz.state.players.slice(1).forEach((player,i)=>quiz.submit(player,quiz.question.id,quiz.question.correctAnswer+Math.min(i,9)));
  quiz.control('lock');quiz.control('reveal');
  const state = quiz.snapshot(), before = structuredClone(state);
  assert.equal(state.teams[0].name,TEAMS[0]);
  assert.notEqual(state.tiebreakerResults.teams[0].name,TEAMS[0]);
  assert.equal(state.topPlayers[0].id,leader.id);
  assert.equal(state.tiebreakerResults.players.length,12);
  assert.deepEqual(state.tiebreakerResults.players.slice(9).map(player=>[player.rank,player.points]),[[10,0],[10,0],[10,0]]);
  for (const phase of ['reveal','ranking']) {
    const html = presentationView({state:{...state,phase},connected:true});
    const teamPanel = html.split('<div class="tiebreaker-team-list">')[1].split('<p class="panel-note">')[0];
    const guessPanel = html.split('aria-label="Closest individual tiebreaker estimates">')[1];
    assert.equal((teamPanel.match(/class="team-row /g)||[]).length,TEAMS.length);
    assert.equal((guessPanel.match(/class="player-row"/g)||[]).length,10);
    assert(!guessPanel.includes('Regular leader'));
    for (const team of state.teams) {
      const displayedName=team.name.replace(/^OPS-/,'');
      assert(teamPanel.includes(`${escape(displayedName)}</strong>`));
    }
    assert(teamPanel.indexOf('Polarix')<teamPanel.indexOf('Procurement'));
    assert(teamPanel.includes(`<strong>${state.teams[0].total}</strong>`));
    for(const player of state.tiebreakerResults.players.slice(0,10)) assert(guessPanel.includes(`${player.name}</strong>`));
    for(const player of state.tiebreakerResults.players.slice(10)) assert(!guessPanel.includes(`${player.name}</strong>`));
  }
  assert.deepEqual(state,before);
});

test('Question twelve shows the final regular team and player rankings before the final', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('A',TEAMS[0]); quiz.join('B',TEAMS[1]);
  for(let i=0;i<12;i++){quiz.control('next');quiz.control('lock');quiz.control('reveal');}
  quiz.control('ranking');
  for(const html of [presentationView({state:quiz.snapshot(),connected:true}),playerView({state:quiz.snapshot(),me:quiz.me(quiz.state.players[0]),connected:true})]) {
    assert.match(html,/Final team standings/); assert.match(html,/Final player standings/);
    assert(!html.includes('tiebreaker-team-row'));
    assert(!html.includes('overall-winner-name'));
  }
});

test('The cumulative team average determines the winner with unequal team sizes', () => {
  const quiz = new Quiz(structuredClone(config));
  for (let i = 0; i < 5; i++) quiz.join(`Team member ${i}`, TEAMS[0]);
  quiz.join('Closest individual', TEAMS[1]);
  startFinal(quiz);
  for (const [index, difference] of [[5, 0], [0, 1], [1, 2]]) {
    quiz.submit(quiz.state.players[index], quiz.question.id, quiz.question.correctAnswer + difference);
  }
  quiz.control('lock'); quiz.control('reveal'); quiz.control('ranking');
  const state = quiz.snapshot(), me = quiz.me(quiz.state.players[5]);
  assert.equal(state.tiebreakerResults.teams[0].name, TEAMS[1]);
  assert.equal(state.tiebreakerResults.players[0].name, 'Closest individual');
  for (const html of [presentationView({state,connected:true}),playerView({state,me,connected:true}),adminView({state,admin:quiz.adminSnapshot(),connected:true})]) {
    assert.match(html, /Overall quiz winner<\/span><h1 class="overall-winner-name">Procurement<\/h1>/);
    assert.match(html, /Wins the quiz with 5 average points per player/);
    assert(html.indexOf('Overall quiz winner') < html.indexOf('Final team standings'));
    assert(html.indexOf('Overall quiz winner') < html.indexOf('Closest individual</strong>'));
  }
});

test('Overall scores add all rounds, can differ from round winners, and never double count', () => {
  const quiz = new Quiz(structuredClone(config));
  quiz.join('Regular leader', TEAMS[0]); quiz.join('Round winner', TEAMS[1]); quiz.join('No answer', TEAMS[2]);
  for (let i=0;i<12;i++) {
    quiz.control('next');
    if (i === 0) quiz.submit(quiz.state.players[0], quiz.question.id, quiz.question.correctAnswer);
    quiz.control('lock'); quiz.control('reveal');
  }
  quiz.control('tiebreaker');
  const baseline = structuredClone(quiz.snapshot().regularRankings);
  quiz.submit(quiz.state.players[1], quiz.question.id, quiz.question.correctAnswer);
  quiz.submit(quiz.state.players[0], quiz.question.id, quiz.question.correctAnswer + 1);
  assert.equal(quiz.me(quiz.state.players[0]).points, 3);
  quiz.control('lock'); quiz.control('reveal');
  const result = quiz.snapshot();
  assert.deepEqual(result.teams.filter(t=>t.count).map(t=>[t.total,t.average,t.rank]), [[7,7,1],[5,5,2],[0,0,3]]);
  assert.equal(result.tiebreakerResults.teams[0].name, TEAMS[1]);
  for (let i=0;i<3;i++) quiz.control('reveal');
  assert.deepEqual(quiz.snapshot().teams, result.teams);
  assert.deepEqual(quiz.snapshot().regularRankings, baseline);
  const restored = new Quiz(quiz.config, structuredClone(quiz.state));
  assert.deepEqual(restored.snapshot().teams, result.teams);
  assert.match(presentationView({state:result,connected:true}), /overall-winner-name">Polarix/);
  // The display must distinguish cumulative totals from round points, also after repeat reveal/reload.
  for (const state of [result, quiz.snapshot(), restored.snapshot()]) {
    for (const html of [presentationView({state,connected:true}),playerView({state,me:quiz.me(quiz.state.players[0]),connected:true}),adminView({state,admin:quiz.adminSnapshot(),connected:true})]) {
      const rows = [...html.matchAll(/<div class="team-row tiebreaker-team-row [^"]*">.*?<\/strong><\/div><\/div>/gs)].map(match=>match[0]);
      for (const [name, total, roundPoints] of [['Polarix',7,4],['Procurement',5,5],['Production',0,0]]) {
        const row = rows.find(row=>row.includes(`${name}</strong>`));
        assert(row, `Missing ${name} team row`);
        assert(row.includes(`class="team-score tiebreaker-total"><strong>${total}</strong>`));
        assert(row.includes(`aria-label="${roundPoints} points earned in the tiebreaker">Tiebreaker +${roundPoints}</small>`));
      }
      assert.equal(rows.length, html.includes('tiebreaker-results--presentation') ? TEAMS.length : 3);
    }
  }
});

test('A team without a final answer can retain the overall lead; empty teams cannot win', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('Leader',TEAMS[0]); quiz.join('Other',TEAMS[1]);
  for (let i=0;i<12;i++) {
    quiz.control('next');
    if (i === 0) quiz.submit(quiz.state.players[0],quiz.question.id,quiz.question.correctAnswer);
    quiz.control('lock'); quiz.control('reveal');
  }
  quiz.control('tiebreaker'); quiz.control('lock'); quiz.control('reveal');
  assert.equal(quiz.snapshot().teams[0].total, 3);
  assert.equal(quiz.snapshot().teams.filter(t=>t.count===0 && t.rank===1).length, 0);
  const html = presentationView({state:quiz.snapshot(),connected:true});
  assert.match(html, /overall-winner-name">Polarix/);
  assert.equal((html.match(/Tiebreaker \+0<\/small>/g)||[]).length, TEAMS.length);
  assert.match(html, /class="team-score tiebreaker-total"><strong>3<\/strong><small class="tiebreaker-round-points" aria-label="0 points earned in the tiebreaker">Tiebreaker \+0/);
});

test('Restoring an archived final reconstructs missing regular standings without final points', () => {
  const quiz = new Quiz(structuredClone(config)); quiz.join('Ada',TEAMS[0]); startFinal(quiz);
  quiz.submit(quiz.state.players[0],quiz.question.id,quiz.question.correctAnswer);
  quiz.control('lock'); quiz.control('reveal');
  const saved = structuredClone(quiz.state); delete saved.regularRankings; saved.finalists = [];
  const restored = new Quiz(quiz.config,saved);
  assert.equal(restored.snapshot().teams[0].total,5);
  assert.equal(restored.snapshot().regularRankings.teams[0].total,0);
  assert(restored.me(restored.state.players[0]).eligible);
});

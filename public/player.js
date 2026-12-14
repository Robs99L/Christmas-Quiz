import { QUIZ_NAME, QUIZ_SUBTITLE } from './quiz-title.js';
import { hasTiebreakerResults, tiebreakerResultsView, regularFinalRankings } from './tiebreaker-results-view.js';
import { teamChangeForm } from './team-change-view.js';
import { escape, header, footer, festiveArt, icon, TEAMS, teamIndex, teamLabel, number, questionMeta, timer, solution, rankingPanels, pointsLabel } from './ui.js';

export function playerView({ state, me, connected, identity, reconnecting }) {
  if (!me) return `${header('player', connected)}<main class="join-layout"><section class="join-story"><span class="eyebrow gold-text">The Christmas party · 2026</span><h1>${escape(QUIZ_NAME)}<br><em>${escape(QUIZ_SUBTITLE)}</em></h1><p>A little knowledge. A good instinct.<br>And your team by your side.</p>${festiveArt()}</section><section class="panel join-card"><div class="join-card-heading"><span class="eyebrow">Welcome to the team</span><h2>Ready for the<br> quiz?</h2><p>Join the quiz and earn points for your team.</p></div>${identity || reconnecting ? `<div class="reconnecting"><span class="spinner"></span><p>Restoring your registration …</p></div>` : `<form id="join-form"><label class="field-label" for="player-name">Your name</label><input class="field" id="player-name" name="name" placeholder="First and last name" autocomplete="name" maxlength="40" required data-persist><fieldset class="team-picker"><legend>Your team <span>Choose one team</span></legend>${TEAMS.map((team, i) => `<label class="team-option"><input type="radio" name="team" value="${escape(team)}" required data-persist><span class="team-dot team-${i}"></span><span>${escape(teamLabel(team))}</span><span class="radio-mark"></span></label>`).join('')}</fieldset><p class="form-error" id="join-error" role="alert" hidden></p><button class="button button-primary button-wide" type="submit" ${connected ? '' : 'disabled'}>Join the quiz ${icon('arrow')}</button><p class="form-footnote">Your registration stays saved on this phone. Use the same full name and team to reconnect.</p></form>`}</section></main>${footer('player')}`;
  const profile = `<div class="player-profile"><span class="avatar team-${teamIndex(me.team)}">${escape(me.name.split(/\s+/).map(s => s[0]).slice(0, 2).join(''))}</span><div><strong>${escape(me.name)}</strong><span><i class="team-dot team-${teamIndex(me.team)}"></i>${escape(teamLabel(me.team))}</span></div><div class="profile-points"><strong>${number(me.points)}</strong><span>points${me.points > 0 ? ` · Rank ${me.rank}` : ''}</span></div></div>`;
  let body;
  if (hasTiebreakerResults(state) && state.phase === 'ranking') {
    body = tiebreakerResultsView(state);
  } else if (state.phase === 'lobby') {
    body = `<section class="panel waiting-card"><span class="success-orb">${icon('check')}</span><span class="eyebrow">You’re in</span><h1>Hello ${escape(me.name.split(' ')[0])}!</h1><p>Your team is <strong>${escape(teamLabel(me.team))}</strong>.<br>We’ll start soon – keep an eye on the big screen.</p>${teamChangeForm(me, connected)}<div class="waiting-pulse"><span></span><span></span><span></span></div><div class="waiting-rules"><span>${icon('spark')} 12 questions</span><span>${icon('users')} ${TEAMS.length} teams</span><span>${icon('trophy')} Earn points together</span></div></section>`;
  } else if (state.phase === 'ranking') {
    body = `<div class="section-title"><span class="eyebrow gold-text">${state.questionNumber === 12 ? 'All twelve questions completed' : 'Here’s where we stand'}</span><h1>Every point counts.</h1></div><div class="player-rankings">${state.questionNumber === 12 ? regularFinalRankings(state, true) : rankingPanels(state, true)}</div>`;
  } else {
    const q = state.question, answered = me.questionId === q.id && me.answer;
    const open = state.phase === 'question' && me.eligible && connected;
    let answerUi;
    if (state.phase === 'reveal') {
      const result = me.result;
      answerUi = `${solution(state)}<div class="personal-result ${result?.points ? 'positive-result' : ''}">${icon(result?.points || result?.rank === 1 ? 'trophy' : 'check')}<div><strong>${q.type === 'tiebreaker' && result ? `Final rank ${result.rank}` : result ? `${result.points > 0 ? '+' : ''}${result.points} points for you` : 'No answer submitted this round'}</strong><p>${result?.difference !== undefined ? `Your difference: ${number(result.difference)} ${escape(q.unit || '')}` : result?.points ? 'Great work! Your team celebrates with you.' : 'Your next chance is coming up.'}</p></div></div>`;
    } else if (!me.eligible) {
      answerUi = `<div class="answer-saved">${icon('trophy')}<h2>It’s the finalists’ turn.</h2><p>Sit back and cheer for your team.</p></div>`;
    } else if (answered && state.phase !== 'question') {
      const value = q.type === 'multiple-choice' ? q.options[me.answer.value] : me.answer.value;
      answerUi = `<div class="answer-saved">${icon('check')}<h2>Answer saved!</h2><p class="saved-value">${escape(value)} ${q.unit ? escape(q.unit) : ''}</p><p>${state.phase === 'locked' ? 'The answer will be revealed shortly.' : 'Your final answer is saved.'}</p></div>`;
    } else if (q.type === 'multiple-choice') {
      answerUi = `<div class="answer-options">${q.options.map((option, index) => `<button class="answer-option ${answered && me.answer.value === index ? 'answer-selected' : ''}" data-action="answer-choice" data-value="${index}" aria-pressed="${!!answered && me.answer.value === index}" ${open ? '' : 'disabled'}><span class="option-letter">${String.fromCharCode(65 + index)}</span><strong>${escape(option)}</strong>${icon('arrow')}</button>`).join('')}</div>${!connected ? '<p class="notice notice-warning">Reconnecting. You can answer once the connection is restored.</p>' : state.phase === 'locked' ? '<p class="notice">Time’s up. The answer will be revealed shortly.</p>' : '<p class="form-footnote">Tap an option to save it. You can change your answer until the timer ends.</p>'}`;
    } else {
      answerUi = `<form id="answer-form"><label class="field-label" for="player-answer">${q.type === 'text' ? 'Your answer' : `Your estimate ${q.unit ? `in ${escape(q.unit)}` : ''}`}</label><input id="player-answer" name="answer" class="field answer-field" type="text" inputmode="${q.type === 'text' ? 'text' : 'decimal'}" placeholder="${q.type === 'text' ? 'Your answer …' : 'e.g. 2000'}" maxlength="${q.type === 'text' ? '200' : '24'}" autocomplete="off" value="${answered ? escape(me.answer.value) : ''}" required data-persist ${open ? '' : 'disabled'}><p class="form-error" id="answer-error" role="alert" hidden></p><button class="button button-primary button-wide" type="submit" ${open ? '' : 'disabled'}>${answered ? 'Update answer' : 'Submit answer'} ${icon('arrow')}</button><p class="form-footnote">${!connected ? 'Connection lost – please wait a moment.' : state.phase === 'locked' ? 'Time’s up. The answer will be revealed shortly.' : `The last saved answer counts. ${q.type === 'text' ? 'Correct = 5 points.' : 'The top five ranks earn 5, 4, 3, 2 and 1 point.'}`}</p></form>`;
    }
    if (answered && state.phase === 'question' && me.eligible) {
      const value = q.type === 'multiple-choice' ? q.options[me.answer.value] : me.answer.value;
      answerUi = `<div class="answer-saved editable-answer-saved">${icon('check')}<div><h2>Answer saved!</h2><p class="saved-value">${escape(value)} ${q.unit ? escape(q.unit) : ''}</p><p>You can change your answer until the timer ends.</p></div></div>` + answerUi;
    }
    body = `<section class="panel player-question">${questionMeta(state)}<div class="player-question-heading"><h1>${escape(q.prompt)}</h1>${timer(state)}</div>${q.type === 'tiebreaker' ? '<p class="notice">Final: this estimate breaks the tie in a separate ranking.</p>' : ''}${answerUi}</section>`;
    if (hasTiebreakerResults(state)) body = tiebreakerResultsView(state) + body;
  }
  return `${header('player', connected)}<main class="player-layout">${hasTiebreakerResults(state) ? body + profile : profile + body}</main>${footer('player')}`;
}

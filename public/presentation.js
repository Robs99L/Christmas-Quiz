import { QUIZ_NAME, QUIZ_SUBTITLE } from './quiz-title.js';
import { TEAMS, escape, header, footer, festiveArt, icon, number, teamRows, questionMeta, timer, solution, teamRankingPanel, playerRankingPanel, estimateTable, phaseLabel } from './ui.js';

function presentationQr(state, alt) {
  return `<img class="qr-image" src="${escape(state.qrUrl || '/assets/quiz-qr-code.jpg')}" alt="${escape(alt)}">`;
}

function presentationJoin(state) {
  const code = presentationQr(state, 'QR code to join or reconnect to the quiz');
  return `<a class="presentation-join" href="/" target="_blank" rel="noopener" aria-label="Open player view to join or reconnect"><span class="presentation-join-code">${code}</span><span class="presentation-join-label"><strong>Join the quiz</strong><small>Scan to reconnect</small></span></a>`;
}

export function presentationView({ state, connected }) {
  let body;
  if (state.phase === 'lobby') {
    body = `<div class="presentation-lobby"><section class="panel welcome-panel"><div class="welcome-heading"><span class="eyebrow">Welcome to the quiz</span><h1>${escape(QUIZ_NAME)}<br><em>${escape(QUIZ_SUBTITLE)}</em></h1><p>Grab your phone. Pick a team. Earn points together.</p></div><div class="welcome-join"><div class="qr-frame">${presentationQr(state, 'QR code to join the quiz')}</div></div><div class="welcome-decoration">${festiveArt()}</div></section><section class="panel lobby-teams"><div class="panel-heading"><div><span class="eyebrow">The teams are gathering</span><h2>Who’s ready to play?</h2></div><span class="live-badge"><span class="status-dot"></span>Live</span></div><div class="team-list">${teamRows(state.teams, { lobby: true })}</div><div class="panel-note">Registration is open. Everyone starts together.</div></section></div>`;
  } else if (state.phase === 'ranking') {
    body = `<div class="presentation-rankings">${teamRankingPanel(state, 'Team standings', { splitScores: true, showCounts: true })}<aside class="presentation-ranking-sidebar"><div class="presentation-section-title"><div><span class="eyebrow gold-text">${state.question.type === 'tiebreaker' ? 'The final results are in' : state.questionNumber === 12 ? 'All twelve questions completed' : `Standings after question ${state.questionNumber}`}</span><h1>${state.question.type === 'tiebreaker' ? 'Let’s hear it for the finalists.' : 'To the top, together.'}</h1></div><span class="light-badge">${number(state.playerCount)} players · ${TEAMS.length} teams</span></div>${state.question.type === 'tiebreaker' ? `<section class="panel final-summary"><h2>${icon('trophy')} Final rank 1: ${escape(state.estimateResults.filter(r => r.rank === 1).map(r => r.name).join(' & ') || 'No answer submitted')}</h2><span>Regular scores stay unchanged.</span></section>` : ''}${playerRankingPanel(state, true)}</aside></div>`;
  } else {
    const q = state.question;
    const longOptions = q.type === 'multiple-choice' && (q.options.some(option => option.length > 100) || q.options.reduce((sum, option) => sum + option.length, 0) > 400);
    const revealed = state.phase === 'reveal';
    const options = q.type === 'multiple-choice' ? `<div class="stage-options ${revealed ? 'stage-options--revealed' : ''}"${longOptions ? ' tabindex="0" role="region" aria-label="Answer options"' : ''}>${q.options.map((option, i) => `<div class="stage-option ${revealed ? i === q.correctAnswer ? 'stage-option--correct' : 'stage-option--dimmed' : ''}"><span class="option-letter">${String.fromCharCode(65 + i)}</span><strong>${escape(option)}</strong>${revealed && i === q.correctAnswer ? `${icon('check')}<span class="visually-hidden">Correct answer</span>` : ''}</div>`).join('')}</div>` : '';
    const answers = state.phase === 'reveal'
      ? `${options}${solution(state)}${['number', 'tiebreaker'].includes(q.type) ? estimateTable(state) : `<div class="reveal-summary">${icon('users')} ${state.correctCount} correct answers · ${state.answerCount} answers in total</div>`}`
      : q.type === 'multiple-choice'
        ? options
        : `<div class="stage-input-hint">${icon(q.type === 'text' ? 'spark' : 'trophy')}<div><strong>${q.type === 'text' ? 'A word? A short phrase? You’ve got this.' : 'How good is your instinct?'}</strong><p>${q.type === 'text' ? 'Enter your answer on your phone.' : `Enter your estimate ${q.unit ? `in ${escape(q.unit)} ` : ''}on your phone.`}</p></div></div>`;
    body = `<div class="presentation-question-layout${longOptions ? ' presentation-question-layout--long-options' : ''}">
      <section class="panel question-stage">
        <div class="question-stage-header"><div>${questionMeta(state)}<span class="question-category">${escape(q.category || '')}</span></div><div class="stage-countdown">${state.phase === 'reveal' ? `<span class="badge badge-green">${icon('check')} Round complete</span>` : timer(state)}</div></div>
        <h1>${escape(q.prompt)}</h1>${answers}
        <div class="stage-bottom"><span class="badge ${state.phase === 'question' ? 'badge-green' : ''}">${phaseLabel(state.phase)}</span></div>
      </section>
      ${teamRankingPanel(state, 'Team standings', { splitScores: true, showCounts: true })}
    </div>`;
  }
  return `${header('presentation', connected, false, presentationJoin(state))}<main class="presentation-layout" style="--team-count:${TEAMS.length}">${body}</main>${footer('presentation')}`;
}

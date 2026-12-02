import { escape, header, footer, number, teamRows, questionMeta, timer, solution, teamRankingPanel, playerRankingPanel, estimateTable, phaseLabel } from './ui.js';

export function presentationView({ state, connected }) {
  let body;
  if (state.phase === 'lobby') {
    body = `<div class="presentation-lobby"><section class="panel welcome-panel"><div class="welcome-heading"><h1>OPS &amp; PXP<br>Christmas Quiz 2026</h1><p>Scan the QR code to join.</p></div><div class="welcome-join"><div class="qr-frame">${state.qrUrl ? `<img class="qr-image" src="${escape(state.qrUrl)}" alt="QR code to join the quiz">` : '<div class="qr-placeholder"><strong>QR code</strong><span>Available soon</span></div>'}</div></div></section><section class="panel lobby-teams"><div class="panel-heading"><h2>Teams</h2><span class="live-badge"><span class="status-dot"></span>Registration open</span></div><div class="lobby-total"><strong data-player-count>${state.playerCount}</strong><div>Registered players</div></div><div class="team-list">${teamRows(state.teams, { lobby: true })}</div></section></div>`;
  } else if (state.phase === 'ranking') {
    const winners = state.estimateResults.filter(r => r.rank === 1).map(r => r.name);
    body = `<div class="presentation-rankings">${teamRankingPanel(state, 'Team standings', { splitScores: true, showCounts: true, plain: true })}<aside class="presentation-ranking-sidebar"><div class="presentation-section-title"><h1>${state.question.type === 'tiebreaker' ? 'Final results' : `After question ${state.questionNumber}`}</h1><span class="light-badge">${number(state.playerCount)} players</span></div>${state.question.type === 'tiebreaker' ? `<section class="panel final-summary"><h2>${winners.length > 1 ? 'Tiebreaker winners' : 'Tiebreaker winner'}: ${escape(winners.join(' & ') || 'No answer submitted')}</h2><span>Regular points are unchanged.</span></section>` : ''}${playerRankingPanel(state, true, { plain: true })}</aside></div>`;
  } else {
    const q = state.question;
    const answers = state.phase === 'reveal'
      ? `${solution(state)}${['number', 'tiebreaker'].includes(q.type) ? estimateTable(state) : `<div class="reveal-summary">${state.correctCount} correct answers · ${state.answerCount} submitted</div>`}`
      : q.type === 'multiple-choice'
        ? `<div class="stage-options">${q.options.map((option, i) => `<div class="stage-option"><span class="option-letter">${String.fromCharCode(65 + i)}</span><strong>${escape(option)}</strong></div>`).join('')}</div>`
        : `<div class="stage-input-hint"><p>${q.type === 'text' ? 'Submit your answer on your phone.' : `Submit your estimate ${q.unit ? `in ${escape(q.unit)} ` : ''}on your phone.`}</p></div>`;
    body = `<div class="presentation-question-layout">
      <section class="panel question-stage">
        <div class="question-stage-header"><div>${questionMeta(state)}${q.category ? `<span class="question-category">${escape(q.category)}</span>` : ''}</div><div class="stage-countdown">${state.phase === 'reveal' ? '<span class="badge badge-green">Round complete</span>' : timer(state)}</div></div>
        <h1>${escape(q.prompt)}</h1>${answers}
        <div class="stage-bottom"><span class="badge ${state.phase === 'question' ? 'badge-green' : ''}">${phaseLabel(state.phase)}</span></div>
      </section>
      ${teamRankingPanel(state, 'Team standings', { splitScores: true, showCounts: true, plain: true })}
    </div>`;
  }
  return `${header('presentation', connected)}<main class="presentation-layout">${body}</main>${footer('presentation')}`;
}

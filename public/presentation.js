import { QUIZ_NAME, QUIZ_SUBTITLE } from './quiz-title.js';
import { hasTiebreakerResults, tiebreakerResultsView, regularRankingState } from './tiebreaker-results-view.js';
import { TEAMS, escape, header, footer, festiveArt, icon, number, teamRows, questionMeta, timer, solution, teamRankingPanel, playerRankingPanel, estimateTable, phaseLabel } from './ui.js';

const pageStarts = new Map();
export function updatePresentationPages(root, now = Date.now()) {
  const keys = new Set();
  for (const kind of ['tiebreaker', 'estimate', 'explanation']) {
    const list = root.querySelector(`[data-${kind}-pages]`);
    if (!list) continue;
    const key = `${kind}:${list.getAttribute(`data-${kind}-pages`)}`;
    keys.add(key);
    if (!pageStarts.has(key)) pageStarts.set(key, now);
    const pages = [...list.querySelectorAll(`[data-${kind}-page]`)];
    const current = Math.floor(Math.max(0, now - pageStarts.get(key)) / 10000) % pages.length;
    pages.forEach((page, index) => { page.hidden = index !== current; });
    const label = root.querySelector(`[data-${kind}-page-label]`);
    if (label) label.textContent = `Page ${current + 1} of ${pages.length}`;
  }
  for (const key of pageStarts.keys()) if (!keys.has(key)) pageStarts.delete(key);
}

export function explanationPages(text, limit = 420) {
  const pages = [];
  while (text.length > limit) {
    const space = text.lastIndexOf(' ', limit);
    const end = space > limit / 2 ? space + 1 : limit;
    pages.push(text.slice(0, end));
    text = text.slice(end);
  }
  if (text) pages.push(text);
  return pages;
}

function presentationSolution(state) {
  const text = state.question.explanation || '';
  const pages = explanationPages(text);
  if (pages.length < 2) return solution(state);
  const content = `<p data-explanation-pages="${escape(`${state.question.id}:${text}`)}">${pages.map((page, i) => `<span data-explanation-page${i ? ' hidden' : ''}>${escape(page)}</span>`).join('')}</p><span class="stage-page-label">Explanation · <span data-explanation-page-label>Page 1 of ${pages.length}</span></span>`;
  return solution(state).replace(`<p>${escape(text)}</p>`, content);
}

function presentationEstimates(state) {
  if (state.estimateResults.length <= 3) return estimateTable(state);
  const pages = [];
  for (let i = 0; i < state.estimateResults.length; i += 3) pages.push(state.estimateResults.slice(i, i + 3));
  return `<div class="stage-estimate-pages" data-estimate-pages="${escape(state.question.id)}">${pages.map((estimateResults, i) => `<div data-estimate-page${i ? ' hidden' : ''}>${estimateTable({ ...state, estimateResults })}</div>`).join('')}</div><span class="stage-page-label">Closest estimates · <span data-estimate-page-label>Page 1 of ${pages.length}</span></span>`;
}

function presentationQr(alt) {
  return `<img class="qr-image" src="/assets/quiz-qr-code.jpg?v=8fb31740f6ad" alt="${escape(alt)}">`;
}

function presentationJoin() {
  const code = presentationQr('QR code to join or reconnect to the quiz');
  return `<a class="presentation-join" href="/" target="_blank" rel="noopener" aria-label="Open player view to join or reconnect"><span class="presentation-join-code">${code}</span><span class="presentation-join-label"><strong>Join the quiz</strong><small>Scan to reconnect</small></span></a>`;
}

export function presentationView({ state, connected, playerPageSize = 10 }) {
  let body;
  if (hasTiebreakerResults(state) && state.presentationRanking !== 'regular') {
    body = tiebreakerResultsView(state, { presentation: true, playerPageSize });
  } else if (state.phase === 'lobby') {
    body = `<div class="presentation-lobby"><section class="panel welcome-panel"><div class="welcome-heading"><span class="eyebrow">Welcome to the quiz</span><h1>${escape(QUIZ_NAME)}<br><em>${escape(QUIZ_SUBTITLE)}</em></h1><p>Grab your phone. Pick a team. Earn points together.</p></div><div class="welcome-join"><div class="qr-frame">${presentationQr('QR code to join the quiz')}</div></div><div class="welcome-decoration">${festiveArt()}</div></section><section class="panel lobby-teams"><div class="panel-heading"><div><span class="eyebrow">The teams are gathering</span><h2>Who’s ready to play?</h2></div><span class="live-badge"><span class="status-dot"></span>Live</span></div><div class="team-list">${teamRows(state.teams, { lobby: true })}</div><div class="panel-note">Registration is open. Everyone starts together.</div></section></div>`;
  } else if (state.phase === 'ranking' || hasTiebreakerResults(state)) {
    const afterTiebreaker = hasTiebreakerResults(state);
    if (afterTiebreaker) state = regularRankingState(state);
    body = `<div class="presentation-rankings">${teamRankingPanel(state, state.questionNumber >= 12 ? 'Final team standings' : 'Team standings', { splitScores: true, showCounts: true })}<aside class="presentation-ranking-sidebar"><div class="presentation-section-title"><div><span class="eyebrow gold-text">${afterTiebreaker ? 'Final standings after 12 questions' : state.questionNumber === 12 ? 'All twelve questions completed' : `Standings after question ${state.questionNumber}`}</span><h1>${afterTiebreaker ? 'Standings after 12 questions' : 'To the top, together.'}</h1></div><span class="light-badge">${number(state.playerCount)} players · ${TEAMS.length} teams</span></div>${playerRankingPanel(state, false, state.questionNumber >= 12 ? 'Final player standings' : 'Top players', { presentation: true })}</aside></div>`;
  } else {
    const q = state.question;
    const longOptions = q.type === 'multiple-choice' && (q.options.some(option => option.length > 100) || q.options.reduce((sum, option) => sum + option.length, 0) > 400);
    const revealed = state.phase === 'reveal';
    const options = q.type === 'multiple-choice' ? `<div class="stage-options ${revealed ? 'stage-options--revealed' : ''}">${q.options.map((option, i) => `<div class="stage-option ${revealed ? i === q.correctAnswer ? 'stage-option--correct' : 'stage-option--dimmed' : ''}"><span class="option-letter">${String.fromCharCode(65 + i)}</span><strong>${escape(option)}</strong>${revealed && i === q.correctAnswer ? `${icon('check')}<span class="visually-hidden">Correct answer</span>` : ''}</div>`).join('')}</div>` : '';
    const answers = state.phase === 'reveal'
      ? `${options}${presentationSolution(state)}${['number', 'tiebreaker'].includes(q.type) ? presentationEstimates(state) : `<div class="reveal-summary">${icon('users')} ${state.correctCount} correct answers · ${state.answerCount} answers in total</div>`}`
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
  return `${header('presentation', connected, false, presentationJoin())}<main class="presentation-layout" style="--team-count:${TEAMS.length}">${body}</main>${footer('presentation')}`;
}

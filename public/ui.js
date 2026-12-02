export const TEAMS = ['Polarix', 'OPS-Procurement', 'OPS-Production', 'OPS-Supply Chain', 'OPS-Services', 'OPS-Operations Efficiency', 'OPS-IE&P'];
export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const number = value => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value || 0);
export const initials = name => String(name).split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
export const teamIndex = name => TEAMS.indexOf(name);
export const teamLabel = name => String(name ?? '').replace(/^OPS-/, '');
const paths = {
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  trophy: '<path d="M8 3h8v7a4 4 0 0 1-8 0V3Zm4 11v5m-4 2h8M8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  play: '<path d="m8 4 12 8-12 8V4Z"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  logout: '<path d="M9 4H4v16h5m5-12 4 4-4 4m-8-4h12"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
  link: '<path d="m10 13 4-4m-6 7-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 1 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
export function icon(name, className = '') { return `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.spark}</svg>`; }
export function snowflake() { return '<img class="snowflake-icon" src="/assets/snowflake.svg" alt="">'; }

export function header(mode, connected, loggedIn = false) {
  return `<header class="site-header"><a class="brand" href="/" aria-label="Christmas Quiz – home"><span class="logo-frame"><img src="/assets/rb-logo.png" alt="Roland Berger"></span><span class="brand-divider"></span><span class="brand-event">Christmas <b>Quiz</b><small>Operations · Christmas party 2026</small></span></a><div class="header-actions"><span class="connection ${connected ? 'is-live' : 'is-offline'}" data-connection><span class="status-dot"></span><span>${connected ? 'Connected live' : 'Connecting …'}</span></span>${mode === 'presentation' ? `<button class="button button-light button-icon" data-action="fullscreen" aria-label="Enter fullscreen">${icon('expand')}</button>` : ''}${mode === 'admin' && loggedIn ? `<button class="button button-light button-icon" data-action="logout" aria-label="Sign out">${icon('logout')}</button>` : ''}</div><div class="festive-line" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></header>`;
}
export function footer(mode) {
  if (mode === 'presentation') return '<footer class="site-footer"><span>OPS &amp; PXP · Christmas Quiz 2026</span></footer>';
  return `<footer class="site-footer"><span>${snowflake()} Quiz together. Celebrate together.</span>${mode === 'presentation' ? '' : `<span>${mode === 'admin' ? '<a href="/presentation" target="_blank" rel="noopener">Open presentation ↗</a><a href="/" target="_blank" rel="noopener">Player view ↗</a>' : '<a href="/presentation">Presentation ↗</a>'}</span>`}</footer>`;
}
export function festiveArt() {
  return `<div class="festive-art" aria-hidden="true"><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><span class="art-star star-one">✦</span><span class="art-star star-two">✧</span><span class="art-star star-three">✦</span><svg class="tree-art" viewBox="0 0 320 330" fill="none"><path d="m160 20 9 18 20 3-14 14 3 20-18-9-18 9 3-20-14-14 20-3 9-18Z" fill="#e9c982"/><path d="m160 66-58 80h30L80 216h35L53 281h214l-62-65h35l-52-70h30l-58-80Z" fill="#22634f"/><path d="m160 66-58 80h30L80 216h35L53 281h107V66Z" fill="#2e7b60"/><path d="M97 185c42 28 87 22 118-3M79 251c57 34 109 34 163-1M125 124c22 14 47 16 73-1" stroke="#e9c982" stroke-width="3"/><circle cx="140" cy="142" r="8" fill="#e9c982"/><circle cx="194" cy="209" r="9" fill="#bb5151"/><circle cx="124" cy="241" r="9" fill="#e9c982"/><circle cx="180" cy="266" r="7" fill="#f9efdb"/><circle cx="172" cy="173" r="6" fill="#f9efdb"/><rect x="149" y="281" width="22" height="27" rx="2" fill="#bc9661"/><rect x="44" y="281" width="48" height="37" rx="4" fill="#e9c982"/><path d="M68 281v37M44 292h48" stroke="#a47f43" stroke-width="6"/><rect x="226" y="277" width="56" height="41" rx="4" fill="#b75454"/><path d="M253 277v41M226 289h56" stroke="#e9c982" stroke-width="6"/></svg></div>`;
}
export function phaseLabel(phase) { return { lobby: 'Registration open', question: 'Answers open', locked: 'Answers locked', reveal: 'Answer reveal', ranking: 'Live ranking' }[phase] || ''; }
export function questionTypeLabel(type) { return { 'multiple-choice': 'Multiple Choice', text: 'Text answer', number: 'Estimate', tiebreaker: 'Tiebreaker' }[type]; }
export function pointsLabel(type) { return { 'multiple-choice': '3 points', text: '5 points', number: 'Up to 5 points', tiebreaker: 'Final ranking' }[type]; }
export function questionMeta(state) { return `<div class="question-meta"><span class="eyebrow">${state.question?.type === 'tiebreaker' ? 'The final' : `Question ${state.questionNumber} <span class="muted">/ 12</span>`}</span><span class="badge">${escape(questionTypeLabel(state.question.type))}</span><span class="points-badge">${icon('spark')}${pointsLabel(state.question.type)}</span></div>`; }
export function timer(state, large = false) {
  return `<div class="timer ${large ? 'timer-large' : ''}" data-timer data-deadline="${state.deadline || 0}" data-duration="${state.question?.durationSeconds || 30}" data-running="${state.phase === 'question'}"><div class="timer-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="timer-track" cx="50" cy="50" r="44"/><circle class="timer-value" cx="50" cy="50" r="44"/></svg><strong data-seconds>–</strong></div><span>${state.phase === 'question' ? 'Seconds' : 'Locked'}</span></div>`;
}
export function progress(state) {
  const percent = state.eligibleCount ? Math.round(state.answerCount / state.eligibleCount * 100) : 0;
  return `<div class="answer-progress"><div><span>${icon('users')} Answers received</span><strong><span data-answer-count>${state.answerCount}</span> <span class="muted">/ ${state.eligibleCount}</span></strong></div><div class="progress-track"><span style="width:${percent}%"></span></div></div>`;
}
export function teamRows(teams, { lobby = false, splitScores = false, showCounts = false } = {}) {
  const rows = lobby ? TEAMS.map(name => teams.find(t => t.name === name)) : teams;
  const max = Math.max(1, ...teams.map(t => lobby ? t.count : t.average));
  return rows.map(team => `<div class="team-row ${!lobby && team.rank === 1 && team.average > 0 ? 'leading-row' : ''}"><span class="rank-number">${lobby ? `<span class="team-dot team-${teamIndex(team.name)}"></span>` : String(team.rank).padStart(2, '0')}</span><div class="team-name"><strong>${escape(teamLabel(team.name))}</strong>${showCounts && !lobby && !splitScores ? `<div class="team-details"><small class="team-participants"><strong>${number(team.count)}</strong> ${team.count === 1 ? 'player' : 'players'}</small><div class="mini-bar"><span class="team-${teamIndex(team.name)}" style="width:${team.average / max * 100}%"></span></div></div>` : `<div class="mini-bar"><span class="team-${teamIndex(team.name)}" style="width:${(lobby ? team.count : team.average) / max * 100}%"></span></div>`}</div>${splitScores && !lobby ? `${showCounts ? `<div class="team-score team-player-count"><strong>${number(team.count)}</strong></div>` : ''}<div class="team-score team-total"><strong>${number(team.total)}</strong></div><div class="team-score team-average"><strong>${number(team.average)}</strong></div>` : `<div class="team-score"><strong>${number(lobby ? team.count : team.average)}</strong><small>${lobby ? 'players' : `Avg. points · ${number(team.total)} total`}</small></div>`}</div>`).join('');
}
export function playerRows(players, limit = 5, { plain = false } = {}) {
  if (!players.length) return `<div class="empty-state">${plain ? 'No points awarded yet.' : 'The first points are waiting for you.'}</div>`;
  return players.slice(0, limit).map(p => `<div class="player-row"><span class="rank-number">${plain ? p.rank : String(p.rank).padStart(2, '0')}</span>${plain ? '' : `<span class="avatar team-${teamIndex(p.team)}">${escape(initials(p.name))}</span>`}<div class="player-name"><strong>${escape(p.name)}</strong><small>${escape(teamLabel(p.team))}</small></div><strong class="player-points">${number(p.points)} <small>pts</small></strong></div>`).join('');
}
export function teamRankingPanel(state, title = 'Team leaderboard', { splitScores = false, showCounts = false, plain = false } = {}) {
  const labels = splitScores ? `<span>Team</span>${showCounts ? '<span>Players</span>' : ''}<span>Total points<small>whole team</small></span><span class="average-label">Average points<small>per player</small></span>` : '<span>Team</span><span>Avg. points / player</span>';
  return `<section class="panel team-ranking ${splitScores ? 'split-team-scores' : ''} ${splitScores && showCounts ? 'has-team-players' : ''}"><div class="panel-heading"><div>${plain ? '' : '<span class="eyebrow">Moving up together</span>'}<h2>${escape(title)}</h2></div>${plain ? '' : icon('trophy', 'gold-icon')}</div><div class="ranking-labels">${labels}</div><div class="team-list">${teamRows(state.teams, { splitScores, showCounts })}</div></section>`;
}
export function playerRankingPanel(state, compact = false, { plain = false } = {}) {
  return `<section class="panel individual-ranking"><div class="panel-heading"><div>${plain ? '' : '<span class="eyebrow">Our top quiz minds</span>'}<h2>Top players</h2></div>${plain ? '' : `<span class="badge">Top ${compact ? 5 : 10}</span>`}</div>${playerRows(state.topPlayers, compact ? 5 : 10, { plain })}</section>`;
}
export function rankingPanels(state, compact = false) {
  return teamRankingPanel(state) + playerRankingPanel(state, compact);
}
export function solution(state) {
  const q = state.question;
  const answer = q.type === 'multiple-choice' ? q.options[q.correctAnswer] : ['number', 'tiebreaker'].includes(q.type) ? `${number(q.correctAnswer)} ${q.unit || ''}` : q.correctAnswer;
  return `<div class="solution"><span class="eyebrow">The correct answer</span><h2>${icon('check')} ${escape(answer)}</h2><p>${escape(q.explanation || '')}</p></div>`;
}
export function estimateTable(state) {
  if (!state.estimateResults.length) return '<p class="muted empty-state">No estimates were submitted this round.</p>';
  return `<div class="table-scroll"><table class="estimate-table"><thead><tr><th>Rank / player</th><th>Estimate</th><th>Difference</th>${state.question.type !== 'tiebreaker' ? '<th>Points</th>' : ''}</tr></thead><tbody>${state.estimateResults.map(r => `<tr><td><span class="rank-number">${r.rank}</span><strong>${escape(r.name)}</strong><small>${escape(teamLabel(r.team))}</small></td><td>${number(r.value)}</td><td>${number(r.difference)}</td>${state.question.type !== 'tiebreaker' ? `<td><span class="badge ${r.points ? 'badge-green' : ''}">${r.points > 0 ? '+' : ''}${r.points}</span></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

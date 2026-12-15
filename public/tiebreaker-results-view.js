import { escape, icon, number, teamLabel, teamRankingPanel, playerRankingPanel } from './ui.js';

export const hasTiebreakerResults = state => state.question?.type === 'tiebreaker' && ['reveal', 'ranking'].includes(state.phase);

export const regularRankingState = state => state.regularRankings ? { ...state, ...state.regularRankings } : state;

export function regularFinalRankings(state, compact = false) {
  state = regularRankingState(state);
  const players = playerRankingPanel(state, compact, 'Final player standings');
  return teamRankingPanel(state, 'Final team standings', { splitScores: true, showCounts: true }) + players;
}

export function tiebreakerResultsView(state, { presentation = false, playerPageSize = 5 } = {}) {
  const results = state.tiebreakerResults;
  if (!results) return '<section class="panel tiebreaker-results-pending"><div class="panel-heading"><h2>Tiebreaker results</h2></div><p class="panel-note">Waiting for the final team results. Please reconnect.</p></section>';
  const qualifiedTeams = state.regularRankings?.teams
    ? new Set(state.regularRankings.teams.filter(team => team.count > 0 && team.rank === 1).map(team => team.name))
    : null;
  const teams = results.teams.filter(team => team.count > 0 && (!qualifiedTeams || qualifiedTeams.has(team.name)));
  const winners = teams.filter(team => team.rank === 1 && team.answerCount > 0);
  const winnerHeading = winners.length
    ? `<span class="eyebrow gold-text">${winners.length === 1 ? 'Overall quiz winner' : 'Shared overall quiz winners'}</span><h1 class="overall-winner-name">${winners.map(team => escape(teamLabel(team.name))).join(' &amp; ')}</h1><p class="overall-winner-note">${winners.length === 1 ? 'Wins the quiz' : 'Share the overall victory'} with ${number(winners[0].total)} tiebreaker points.</p>`
    : '<span class="eyebrow gold-text">The final results are in</span><h1>Tiebreaker results</h1>';
  const teamRows = teams.map(team => `<div class="team-row tiebreaker-team-row ${team.rank === 1 ? 'leading-row' : ''}"><span class="rank-number">${team.rank === null ? '–' : String(team.rank).padStart(2, '0')}</span><div class="team-name"><strong>${escape(teamLabel(team.name))}</strong><small>${number(team.answerCount)} of ${number(team.count)} players answered${team.answerCount ? '' : ' · No answer'}</small></div><div class="team-score tiebreaker-total"><strong>${number(team.total)}</strong></div></div>`).join('');
  const closest = results.players.filter(player => player.rank <= 5);
  const unit = state.question.unit ? ` ${escape(state.question.unit)}` : '';
  const playerRows = closest.map(player => `<div class="player-row"><span class="rank-number">${String(player.rank).padStart(2, '0')}</span><div class="player-name"><strong>${escape(player.name)}</strong><small>${escape(teamLabel(player.team))} · Estimate <span class="tiebreaker-player-estimate">${number(player.value)}${unit}</span> · Difference ${number(player.difference)}${unit}</small></div><strong class="player-points">${number(player.points)} <small>pts</small></strong></div>`);
  const pageSize = presentation && playerPageSize === 3 ? 3 : 5;
  const pageCount = Math.ceil(playerRows.length / pageSize);
  const playerList = presentation
    ? Array.from({ length: pageCount }, (_, page) => `<div class="tiebreaker-player-page" data-tiebreaker-page="${page}"${page ? ' hidden' : ''}>${playerRows.slice(page * pageSize, (page + 1) * pageSize).join('')}</div>`).join('')
    : playerRows.join('');
  const paging = presentation && pageCount > 1 ? `<p class="panel-note tiebreaker-page-note">Top 5 ranks · <span data-tiebreaker-page-label>Page 1 of ${pageCount}</span> · Changes automatically</p>` : '';
  const winnerTitle = presentation ? `<div class="tiebreaker-winner-heading${winners.length > 1 ? ' tiebreaker-winner-heading--shared' : ''}">${winnerHeading}</div>` : winnerHeading;
  const correctAnswer = presentation && Number.isFinite(state.question.correctAnswer)
    ? `<aside class="tiebreaker-correct-answer" aria-label="Correct answer"><span class="eyebrow">Correct answer</span><strong>${number(state.question.correctAnswer)}${unit ? `<small>${unit}</small>` : ''}</strong></aside>`
    : '';
  const regularResults = presentation ? '' : `<details class="tiebreaker-regular-results"><summary>Final standings after 12 questions</summary><p class="muted">Regular quiz points and averages.</p><div class="player-rankings">${regularFinalRankings(state)}</div></details>`;
  return `<section class="tiebreaker-results${presentation ? ' tiebreaker-results--presentation' : ''}" aria-label="Tiebreaker results" style="--tiebreaker-team-count:${Math.max(1, teams.length)};--tiebreaker-player-page-size:${pageSize}"><div class="tiebreaker-title">${winnerTitle}${correctAnswer}<p>Team ranking by total tiebreaker points. Closest estimates earn 5, 4, 3, 2 and 1 point; equal distances share a rank.</p></div><section class="panel tiebreaker-team-panel"><div class="panel-heading"><div><span class="eyebrow">The teams</span><h2>Tiebreaker team standings</h2></div>${icon('trophy', 'gold-icon')}</div><div class="tiebreaker-labels"><span>Team</span><span>Total points</span></div><div class="tiebreaker-team-list">${teamRows || '<div class="empty-state">No teams took part in the tiebreaker.</div>'}</div><p class="panel-note">Missing answers earn 0 points. Teams without answers have no rank.</p></section><section class="panel individual-ranking tiebreaker-player-panel"><div class="panel-heading"><div><span class="eyebrow">Closest individual estimates</span><h2>Tiebreaker top players</h2></div><span class="badge">Top 5 ranks</span></div><div class="tiebreaker-player-list"${presentation ? ` data-tiebreaker-pages="${escape(`${state.sessionId}:${state.question.id}`)}"` : ' tabindex="0"'} role="region" aria-label="Closest individual tiebreaker estimates">${playerList || '<div class="empty-state">No estimates were submitted in the tiebreaker.</div>'}</div>${paging}</section>${regularResults}</section>`;
}

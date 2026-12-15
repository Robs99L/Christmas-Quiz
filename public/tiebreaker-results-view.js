import { escape, icon, number, teamLabel, teamRankingPanel, playerRankingPanel } from './ui.js';

export const hasTiebreakerResults = state => state.question?.type === 'tiebreaker' && ['reveal', 'ranking'].includes(state.phase);

export const regularRankingState = state => state.regularRankings ? { ...state, ...state.regularRankings } : state;

export function regularFinalRankings(state, compact = false) {
  state = regularRankingState(state);
  const players = playerRankingPanel(state, compact, 'Final player standings');
  return teamRankingPanel(state, 'Final team standings', { splitScores: true, showCounts: true }) + players;
}

export function tiebreakerResultsView(state, { presentation = false, playerPageSize = 10 } = {}) {
  const results = state.tiebreakerResults;
  if (!results) return '<section class="panel tiebreaker-results-pending"><div class="panel-heading"><h2>Tiebreaker results</h2></div><p class="panel-note">Waiting for the final team results. Please reconnect.</p></section>';
  const teams = state.teams.filter(team => presentation || team.count > 0).map(team => {
    const roundTeam = results.teams.find(roundTeam => roundTeam.name === team.name);
    return { ...team, answerCount: roundTeam?.answerCount || 0, tiebreakerPoints: roundTeam?.total || 0 };
  });
  const winners = teams.filter(team => team.count > 0 && team.rank === 1);
  const winnerHeading = winners.length
    ? `<span class="eyebrow gold-text">${winners.length === 1 ? 'Overall quiz winner' : 'Shared overall quiz winners'}</span><h1 class="overall-winner-name">${winners.length > 2 ? `${number(winners.length)} teams share first place` : winners.map(team => escape(teamLabel(team.name))).join(' &amp; ')}</h1><p class="overall-winner-note">${winners.length === 1 ? 'Wins the quiz' : 'Share the overall victory'} with ${number(winners[0].average)} average points per player after all 13 questions.</p>`
    : '<span class="eyebrow gold-text">The final results are in</span><h1>Tiebreaker results</h1>';
  const teamRows = teams.map(team => `<div class="team-row tiebreaker-team-row ${team.count > 0 && team.rank === 1 ? 'leading-row' : ''}"><span class="rank-number">${team.rank == null ? '—' : String(team.rank).padStart(2, '0')}</span><div class="team-name"><strong>${escape(teamLabel(team.name))}</strong><small>${team.count ? `${number(team.answerCount)} of ${number(team.count)} players answered the tiebreaker${team.answerCount ? '' : ' · No answer'}` : 'No registered players'}</small></div><div class="team-score tiebreaker-total"><strong>${number(team.total)}</strong><small class="tiebreaker-round-points" aria-label="${number(team.tiebreakerPoints)} points earned in the tiebreaker">Tiebreaker +${number(team.tiebreakerPoints)}</small></div><div class="team-score tiebreaker-average"><strong>${team.count ? number(team.average) : '—'}</strong></div></div>`).join('');
  const closest = presentation ? results.players.slice(0, 10) : results.players.filter(player => player.rank <= 5);
  const playerTitle = presentation ? 'Top 10 tiebreaker guesses' : 'Tiebreaker top players';
  const playerLabel = presentation ? 'Top 10 guesses' : 'Top 5 ranks';
  const unit = state.question.unit ? ` ${escape(state.question.unit)}` : '';
  const playerRows = closest.map(player => `<div class="player-row"><span class="rank-number">${String(player.rank).padStart(2, '0')}</span><div class="player-name"><strong>${escape(player.name)}</strong><small>${escape(teamLabel(player.team))} · Estimate <span class="tiebreaker-player-estimate">${number(player.value)}${unit}</span> · Difference ${number(player.difference)}${unit}</small></div><strong class="player-points">${number(player.points)} <small>pts</small></strong></div>`);
  const pageSize = presentation ? (playerPageSize === 3 ? 3 : 10) : 5;
  const pageCount = Math.ceil(playerRows.length / pageSize);
  const playerList = presentation
    ? Array.from({ length: pageCount }, (_, page) => `<div class="tiebreaker-player-page" data-tiebreaker-page="${page}"${page ? ' hidden' : ''}>${playerRows.slice(page * pageSize, (page + 1) * pageSize).join('')}</div>`).join('')
    : playerRows.join('');
  const paging = presentation && pageCount > 1 ? `<p class="panel-note tiebreaker-page-note">${playerLabel} · <span data-tiebreaker-page-label>Page 1 of ${pageCount}</span> · Changes automatically</p>` : '';
  const winnerTitle = presentation ? `<div class="tiebreaker-winner-heading${winners.length > 1 ? ' tiebreaker-winner-heading--shared' : ''}">${winnerHeading}</div>` : winnerHeading;
  const correctAnswer = presentation && Number.isFinite(state.question.correctAnswer)
    ? `<aside class="tiebreaker-correct-answer" aria-label="Correct answer"><span class="eyebrow">Correct answer</span><strong>${number(state.question.correctAnswer)}${unit ? `<small>${unit}</small>` : ''}</strong></aside>`
    : '';
  const regularResults = presentation ? '' : `<details class="tiebreaker-regular-results"><summary>Final standings after 12 questions</summary><p class="muted">Regular quiz points and averages.</p><div class="player-rankings">${regularFinalRankings(state)}</div></details>`;
  return `<section class="tiebreaker-results${presentation ? ' tiebreaker-results--presentation' : ''}" aria-label="Tiebreaker results" style="--tiebreaker-team-count:${Math.max(1, teams.length)};--tiebreaker-player-page-size:${pageSize}"><div class="tiebreaker-title">${winnerTitle}${correctAnswer}<p>Final standings by average total points from all 13 questions. Closest estimates add 5, 4, 3, 2 and 1 point; equal distances share a rank.</p></div><section class="panel tiebreaker-team-panel"><div class="panel-heading"><div><span class="eyebrow">All 13 questions</span><h2>Final team standings</h2></div>${icon('trophy', 'gold-icon')}</div><div class="tiebreaker-labels"><span>Team</span><span>Total points</span><span>Average points</span></div><div class="tiebreaker-team-list">${teamRows || '<div class="empty-state">No teams registered.</div>'}</div><p class="panel-note">All registered team members count in the average. Missing answers earn 0 points. Equal averages share a place.</p></section><section class="panel individual-ranking tiebreaker-player-panel"><div class="panel-heading"><div><span class="eyebrow">${presentation ? 'Tiebreaker only' : 'Closest individual estimates'}</span><h2>${playerTitle}</h2></div><span class="badge">${playerLabel}</span></div><div class="tiebreaker-player-list"${presentation ? ` data-tiebreaker-pages="${escape(`${state.sessionId}:${state.question.id}`)}"` : ' tabindex="0"'} role="region" aria-label="Closest individual tiebreaker estimates">${playerList || '<div class="empty-state">No estimates were submitted in the tiebreaker.</div>'}</div>${paging}</section>${regularResults}</section>`;
}

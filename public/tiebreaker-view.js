import { escape, icon, number, teamLabel } from './ui.js';
import { teamFinalists } from './team-finalists.js';

export function tiebreakerPanel(admin, connected) {
  const available = admin.questionNumber === 12 && ['reveal', 'ranking'].includes(admin.phase);
  const finalists = teamFinalists(admin);
  const tied = finalists.teams.length > 1;
  const participants = available && tied
    ? `<p class="notice">Shared first place: ${escape(finalists.teams.map(team => teamLabel(team.name)).join(', '))}. All ${number(finalists.players.length)} players from these teams take part automatically.</p><div class="finalist-list">${finalists.players.map(player => `<div class="finalist-option"><span><strong>${escape(player.name)}</strong><small>${escape(teamLabel(player.team))} · ${number(player.points)} points</small></span></div>`).join('')}</div>`
    : `<p class="form-footnote">${admin.questionNumber === 13 ? 'The tiebreaker has already started.' : available ? 'There is no tie for first place in the team standings. A tiebreaker is not needed.' : 'The finalists are determined after question 12 is revealed.'}</p>`;
  return `<section class="panel final-panel"><div class="panel-heading"><div><span class="eyebrow">For one last moment of suspense</span><h2>The tiebreaker</h2></div>${icon('trophy', 'gold-icon')}</div><p class="muted">Available after question 12 for teams sharing first place by average points. Every player from those teams participates. Closest estimates earn 5, 4, 3, 2 and 1 tiebreaker point. The team with the most total tiebreaker points is the overall quiz winner; regular quiz scores remain separate.</p>${participants}<button class="button button-primary button-wide" data-action="start-tiebreaker" ${available && tied && connected ? '' : 'disabled'}>${icon('spark')} Start tiebreaker</button></section>`;
}

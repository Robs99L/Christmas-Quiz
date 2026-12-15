import { icon, number } from './ui.js';
import { durationEditor } from './question-duration-view.js';

export function tiebreakerPanel(admin, connected) {
  const available = admin.questionNumber === 12 && ['reveal', 'ranking'].includes(admin.phase);
  const question = admin.questions.find(question => question.type === 'tiebreaker');
  const timeSelection = question ? durationEditor(question, 12, admin, connected, { idPrefix: 'tiebreaker-duration' }) : '';
  const timeInfo = question ? `<p class="form-footnote">${timeSelection ? 'Choose 5-600 seconds. The selected time is saved when you start the tiebreaker.' : `Answer time: ${number(question.durationSeconds)} seconds.`}</p>` : '';
  const participants = available && admin.playerCount > 0
    ? `<p class="notice">All ${number(admin.playerCount)} registered players from all teams can take part. Existing players can reconnect throughout the quiz.</p>`
    : `<p class="form-footnote">${admin.questionNumber === 13 ? 'The tiebreaker has already started.' : available ? 'At least one player must register before starting.' : 'Available after question 12 is revealed.'}</p>`;
  return `<section class="panel final-panel"><div class="panel-heading"><div><span class="eyebrow">For one last moment of suspense</span><h2>The tiebreaker</h2></div>${icon('trophy', 'gold-icon')}</div><p class="muted">An optional estimate round for everyone after question 12, whether one team leads or teams share first place. Closest estimates earn 5, 4, 3, 2 and 1 point, added to the quiz scores. The final team ranking uses average total points per registered player. Equal averages share a place.</p>${participants}${timeSelection}${timeInfo}<button class="button button-primary button-wide" data-action="start-tiebreaker" ${available && admin.playerCount > 0 && connected ? '' : 'disabled'}>${icon('spark')} Start tiebreaker</button></section>`;
}

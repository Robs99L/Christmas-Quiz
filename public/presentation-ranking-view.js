import { hasTiebreakerResults } from './tiebreaker-results-view.js';
import { icon } from './ui.js';

export function presentationRankingControls(admin, connected) {
  if (!hasTiebreakerResults(admin)) return '';
  const regular = admin.presentationRanking === 'regular';
  return `<section class="panel presentation-ranking-controls"><div class="panel-heading"><div><span class="eyebrow">Control the big screen</span><h2>Presentation ranking</h2></div>${icon('eye')}</div><p class="panel-note" role="status">Showing: <strong>${regular ? 'Regular quiz ranking · after 12 questions' : 'Tiebreaker ranking · overall quiz winner'}</strong></p><div class="presentation-ranking-buttons" role="group" aria-label="Choose the presentation ranking"><button type="button" class="button ${regular ? 'button-primary' : 'button-light'}" data-action="presentation-ranking" data-ranking="regular" aria-pressed="${regular}" ${connected ? '' : 'disabled'}>Standings after 12 questions</button><button type="button" class="button ${regular ? 'button-light' : 'button-primary'}" data-action="presentation-ranking" data-ranking="tiebreaker" aria-pressed="${!regular}" ${connected ? '' : 'disabled'}>Final standings including tiebreaker</button></div></section>`;
}

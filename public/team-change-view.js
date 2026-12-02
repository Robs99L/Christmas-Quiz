import { escape, TEAMS, teamLabel } from './ui.js';

export function teamChangeForm(me, connected) {
  return `<form id="team-change-form" class="team-change-form"><details><summary>Change team</summary>
    <label class="field-label" for="change-team">Your team</label>
    <select class="field" id="change-team" name="team" required data-persist ${connected ? '' : 'disabled'}>${TEAMS.map(team => `<option value="${escape(team)}" ${team === me.team ? 'selected' : ''}>${escape(teamLabel(team))}</option>`).join('')}</select>
    <p class="form-footnote">You can change your team until question 1 starts.</p>
    <p class="form-error" id="team-change-error" role="alert" hidden></p>
    <button class="button button-light" type="submit" ${connected ? '' : 'disabled'}>Save team</button>
  </details></form>`;
}

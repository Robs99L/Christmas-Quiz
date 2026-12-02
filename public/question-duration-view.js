import { escape } from './ui.js';

export function durationEditor(question, index, admin, connected) {
  if (index < admin.questionNumber || question.revealed) return '';
  return `<form class="question-duration-form" data-duration-form data-question-id="${escape(question.id)}">
    <label for="duration-${escape(question.id)}">Answer time <span>(seconds)</span></label>
    <div><input class="field" id="duration-${escape(question.id)}" name="durationSeconds" type="number" inputmode="numeric" min="5" max="600" step="1" value="${question.durationSeconds}" required data-persist ${connected ? '' : 'disabled'}>
    <button class="button button-light button-small" type="submit" ${connected ? '' : 'disabled'}>Save</button></div>
  </form>`;
}

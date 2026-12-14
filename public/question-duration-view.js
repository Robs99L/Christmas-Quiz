import { escape } from './ui.js';

export function durationEditor(question, index, admin, connected, { idPrefix = 'duration' } = {}) {
  if (index < admin.questionNumber || question.revealed) return '';
  const inputId = escape(`${idPrefix}-${question.id}`);
  return `<form class="question-duration-form" data-duration-form data-question-id="${escape(question.id)}">
    <label for="${inputId}">Answer time <span>(seconds)</span></label>
    <div><input class="field" id="${inputId}" name="durationSeconds" type="number" inputmode="numeric" min="5" max="600" step="1" value="${question.durationSeconds}" required data-persist ${connected ? '' : 'disabled'}>
    <button class="button button-light button-small" type="submit" ${connected ? '' : 'disabled'}>Save</button></div>
  </form>`;
}

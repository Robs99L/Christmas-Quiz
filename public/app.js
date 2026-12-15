import { createTransport } from './transport.js';
import { playerView } from './player.js';
import { presentationView, updatePresentationPages } from './presentation.js';
import { fitPresentation } from './presentation-fit.js';
import { adminView } from './admin.js';
import { TEAMS } from './ui.js';
import { editableQuestion, questionFromForm } from './question-editor.js';

const mode = location.pathname.replace(/\/$/, '') === '/presentation' ? 'presentation' : location.pathname.replace(/\/$/, '') === '/admin' ? 'admin' : 'player';
const narrowPresentation = mode === 'presentation' ? window.matchMedia('(max-width: 600px)') : null;
document.body.classList.add(`view-${mode}`);
const app = document.querySelector('#app'), api = await createTransport();
const storageKey = 'rb.christmas-quiz.player.v1';
let state, me = null, admin = null, adminChecked = false, connected = false, identity = null;
let questionUpload = null, questionUploadRequest = 0;
let questionEditor = null;
let reconnecting = false, busy = false, exporting = false, offset = 0, meRequest = 0, adminRefreshing = false, adminDirty = false, lastRenderKey = '', toastTimer;
// Keep the native picker connected while live updates replace the admin view.
const questionFileInput = mode === 'admin' ? document.createElement('input') : null;
if (questionFileInput) {
  questionFileInput.id = 'question-file'; questionFileInput.type = 'file'; questionFileInput.hidden = true; questionFileInput.disabled = true;
  questionFileInput.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  questionFileInput.addEventListener('change', () => {
    const file = questionFileInput.files?.[0];
    questionFileInput.value = '';
    if (file) readQuestionUpload(file);
  });
  document.body.append(questionFileInput);
}
try { identity = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { identity = null; }
if (mode === 'player' && identity) { api.setIdentity(identity); reconnecting = true; }

function toast(message, error = false) {
  const element = document.querySelector('#toast');
  element.textContent = message; element.classList.toggle('toast-error', error); element.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { element.hidden = true; }, error ? 7000 : 3500);
}
function clearIdentity() {
  identity = null; me = null; api.setIdentity(null); reconnecting = false;
  try { localStorage.removeItem(storageKey); } catch { /* Private browsing: in-memory state still works. */ }
}
function formError(id, error) {
  const field = document.getElementById(id);
  if (field) { field.textContent = error.message; field.hidden = false; }
  else toast(error.message, true);
}
function captureForm() {
  const active = document.activeElement;
  const inputs = [...app.querySelectorAll('[data-persist]')].filter(input => input.type !== 'file').map(input => ({ id: input.id, name: input.name, value: input.value, checked: input.checked, type: input.type }));
  return { inputs, activeId: active?.id, selection: active?.selectionStart, end: active?.selectionEnd };
}
function restoreForm(saved, resetAnswer = false) {
  if (!saved) return;
  for (const input of app.querySelectorAll('[data-persist]')) {
    if (resetAnswer && input.name === 'answer') continue;
    const previous = saved.inputs.find(p => (input.id ? p.id === input.id : p.name === input.name) && (['checkbox', 'radio'].includes(p.type) ? p.value === input.value : true));
    if (!previous) continue;
    if (['checkbox', 'radio'].includes(input.type)) input.checked = previous.checked;
    else input.value = previous.value;
  }
  const active = saved.activeId && document.getElementById(saved.activeId);
  if (active && !active.disabled && !(resetAnswer && active.name === 'answer')) {
    active.focus({ preventScroll: true });
    if (saved.selection !== null) try { active.setSelectionRange(saved.selection, saved.end); } catch { /* URL inputs do not support selection ranges. */ }
  }
}
function durationFields(questionId) {
  return [...app.querySelectorAll('[data-duration-form]')]
    .filter(form => form.dataset.questionId === questionId)
    .flatMap(form => [...form.querySelectorAll('[name="durationSeconds"]')]);
}
function render({ resetAnswer = false, force = false } = {}) {
  if (!state) return;
  const renderKey = `${state.sessionId}:${state.phase}:${state.question?.id || ''}:${me?.id || ''}:${connected}:${reconnecting}`;
  // Keep the join/waiting form stable while other people register.
  if (mode === 'player' && !force && !['ranking', 'reveal'].includes(state.phase) && renderKey === lastRenderKey) {
    app.querySelectorAll('[data-player-count]').forEach(el => { el.textContent = state.playerCount; }); return;
  }
  lastRenderKey = renderKey;
  const saved = captureForm();
  const context = { state, me, admin, connected, identity, reconnecting, adminChecked, exporting, questionUpload, questionEditor, playerPageSize: narrowPresentation?.matches ? 3 : 10 };
  app.innerHTML = mode === 'presentation' ? presentationView(context) : mode === 'admin' ? adminView(context) : playerView(context);
  if (questionFileInput) questionFileInput.disabled = busy || !connected || !admin || admin.phase !== 'lobby' || admin.questionNumber !== 0 || questionUpload?.status === 'saving';
  restoreForm(saved, resetAnswer);
  if (busy) app.querySelectorAll('button').forEach(button => { button.disabled = true; });
  if (mode === 'presentation') fitPresentation(app);
  updateTimers();
}
function updateTimers() {
  if (mode === 'presentation') updatePresentationPages(app);
  for (const element of app.querySelectorAll('[data-timer]')) {
    const running = element.dataset.running === 'true';
    const remaining = running ? Math.max(0, Math.ceil((Number(element.dataset.deadline) - (Date.now() + offset)) / 1000)) : 0;
    element.querySelector('[data-seconds]').textContent = String(remaining).padStart(2, '0');
    const ratio = Math.min(1, remaining / Number(element.dataset.duration));
    element.querySelector('.timer-value').style.strokeDashoffset = String(276.46 * (1 - ratio));
    element.classList.toggle('timer-urgent', running && remaining <= 10);
    if (running && remaining === 0) {
      app.querySelectorAll('#answer-form button, #answer-form input, .answer-option').forEach(input => { input.disabled = true; });
    }
  }
}
setInterval(updateTimers, 200);
narrowPresentation?.addEventListener('change', () => render({ force: true }));
if (mode === 'presentation') {
  let fitFrame;
  const scheduleFit = () => {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(() => fitPresentation(app));
  };
  window.addEventListener('resize', scheduleFit);
  document.fonts.ready.then(scheduleFit);
}

async function refreshMe() {
  if (!identity || mode !== 'player') return;
  const request = ++meRequest;
  try {
    const value = await api.me();
    if (request !== meRequest || !identity) return;
    me = value; reconnecting = false; render({ force: true });
  } catch (error) {
    if (request !== meRequest) return;
    if (error.status === 401) { clearIdentity(); render({ force: true }); }
    else { reconnecting = false; if (!me) toast('Your registration is saved. Reconnecting now.', true); render({ force: true }); }
  }
}
async function refreshAdmin() {
  if (mode !== 'admin') return;
  if (adminRefreshing) { adminDirty = true; return; }
  adminRefreshing = true;
  try { admin = await api.adminState(); adminChecked = true; render({ force: true }); }
  catch (error) {
    if (error.status === 401) { admin = null; adminChecked = true; render({ force: true }); }
    else if (!adminChecked) { adminChecked = true; render({ force: true }); }
  } finally {
    adminRefreshing = false;
    if (adminDirty) { adminDirty = false; refreshAdmin(); }
  }
}
function receiveState(next) {
  const previous = state;
  state = next; offset = state.serverTime - Date.now();
  const sessionChanged = previous && previous.sessionId !== next.sessionId;
  const questionChanged = previous?.question?.id !== next.question?.id;
  if (mode === 'player' && identity && identity.sessionId !== next.sessionId) clearIdentity();
  if (questionChanged && me) me = { ...me, questionId: next.question?.id, answer: null, result: null, eligible: next.question?.type !== 'tiebreaker' };
  if (sessionChanged) { lastRenderKey = ''; meRequest++; }
  const profile = mode === 'player' && identity && next.playerProfile;
  if (profile) {
    meRequest++;
    if (profile.status === 401) clearIdentity();
    else if (profile.id === identity.id) { me = profile; reconnecting = false; }
  }
  render({ resetAnswer: questionChanged, force: sessionChanged || questionChanged || !!profile });
  if (mode === 'admin') refreshAdmin();
  if (mode === 'player' && identity && !profile && (!previous || questionChanged || previous.phase !== next.phase || next.phase === 'reveal' || next.phase === 'ranking')) refreshMe();
}

async function perform(operation, success, errorField) {
  if (busy) return;
  busy = true;
  app.querySelectorAll('button').forEach(button => { button.disabled = true; });
  let failure;
  try { await operation(); if (success) toast(success); }
  catch (error) { failure = error; }
  finally { busy = false; render({ force: true }); }
  if (failure) { if (errorField) formError(errorField, failure); else toast(failure.message, true); return false; }
  return true;
}
async function submitAnswer(value) {
  const questionId = state.question.id;
  const expectedRevision = me?.questionId === questionId ? me.answer?.revision || 0 : 0;
  await perform(async () => {
    try {
      const saved = await api.answer(questionId, value, expectedRevision);
      // The acknowledgement already contains the authoritative answer. Avoid a
      // second profile read for every save; phase changes still refresh scoring.
      if (state.question?.id === questionId && state.phase === 'question' && me) {
        meRequest++; // Discard profile reads started before this acknowledgement.
        me = { ...me, answer: { value: saved.value, submittedAt: saved.submittedAt, revision: saved.revision }, result: null };
      } else await refreshMe();
    }
    catch (error) {
      // If the POST response was lost, a read recovers the authoritative answer.
      if (error.status === 0 || error.status === 409) {
        await refreshMe();
        if (me?.questionId === questionId && me.answer?.value === value) return;
      }
      throw error;
    }
  }, 'Your answer is saved.', 'answer-error');
}

async function readQuestionUpload(file) {
  const request = ++questionUploadRequest;
  questionUpload = { filename: file.name, status: 'reading' }; render({ force: true });
  try {
    const { readQuestionFile } = await import('./question-excel.js');
    const config = await readQuestionFile(file, state.title);
    if (request === questionUploadRequest) questionUpload = { filename: file.name, status: 'ready', config };
  } catch (error) {
    if (request === questionUploadRequest) questionUpload = { filename: file.name, status: 'error', errors: error.errors || [error.message] };
  }
  if (request === questionUploadRequest) {
    render({ force: true });
    app.querySelector('.upload-feedback')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

app.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target, data = new FormData(form);
  if (form.id === 'join-form') {
    await perform(async () => {
      identity = await api.join(data.get('name'), data.get('team')); api.setIdentity(identity);
      try { localStorage.setItem(storageKey, JSON.stringify(identity)); } catch { toast('Automatic reconnection is not available in this browser.', true); }
      await refreshMe();
    }, '', 'join-error');
  } else if (form.id === 'answer-form') {
    let value = String(data.get('answer') || '').trim();
    if (state.question.type !== 'text') {
      if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) { formError('answer-error', new Error('Enter a number without thousands separators, e.g. 1234.5.')); return; }
      value = Number(value.replace(',', '.'));
      if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) { formError('answer-error', new Error('This number is too large.')); return; }
    }
    await submitAnswer(value);
  } else if (form.id === 'login-form') {
    await perform(async () => { await api.login(data.get('password')); await refreshAdmin(); }, '', 'login-error');
    const passwordField = document.getElementById('admin-password'); if (passwordField) passwordField.value = '';
  } else if (form.id === 'team-change-form') {
    const changed = await perform(async () => { me = await api.changeTeam(data.get('team')); }, 'Your team has been updated.', 'team-change-error');
    if (changed) form.querySelector('details')?.removeAttribute('open');
  } else if (form.matches('[data-duration-form]')) {
    const durationSeconds = Number(data.get('durationSeconds'));
    if (!Number.isInteger(durationSeconds) || durationSeconds < 5 || durationSeconds > 600) { toast('Enter a whole answer time from 5 to 600 seconds.', true); return; }
    const changed = await perform(async () => { admin = await api.setDuration(form.dataset.questionId, durationSeconds); state = admin; }, 'Answer time saved.');
    // Saved values must replace the previously persisted input draft.
    if (changed) durationFields(form.dataset.questionId).forEach(field => { field.value = String(durationSeconds); });
  } else if (form.id === 'question-editor-form') {
    if (!questionEditor) return;
    const editor = questionEditor;
    let question;
    try { question = questionFromForm(data, editor.original); }
    catch (error) { editor.error = error.message; formError('question-edit-error', error); return; }
    await perform(async () => {
      editor.status = 'saving'; editor.error = ''; render({ force: true });
      try {
        admin = await api.updateQuestion(editor.original.id, question, editor.original);
        state = admin;
        durationFields(editor.original.id).forEach(input => input.removeAttribute('data-persist'));
        questionEditor = null;
      } catch (error) { editor.status = 'editing'; editor.error = error.message; throw error; }
    }, 'Question saved.', 'question-edit-error');
  } else if (form.id === 'reset-form') {
    const confirmed = String(data.get('confirm'));
    if (confirmed !== 'RESET') { toast('Please type RESET in the confirmation field.', true); return; }
    await perform(async () => { admin = await api.action('reset', { confirm: confirmed }); state = admin; questionEditor = null; lastRenderKey = ''; }, 'A new quiz session is ready.');
    const confirm = document.getElementById('reset-confirm'); if (confirm) confirm.value = '';
  }
});
app.addEventListener('change', event => {
  if (event.target.matches('[data-question-type]') && questionEditor) {
    questionEditor.type = event.target.value;
    questionEditor.error = '';
    render({ force: true });
  }
});
app.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (action === 'answer-choice') await submitAnswer(Number(button.dataset.value));
  else if (action === 'control') await perform(async () => { admin = await api.action(button.dataset.control); state = admin; }, 'Presentation and players are up to date.');
  else if (action === 'presentation-ranking') await perform(async () => { admin = await api.action('presentation-ranking', { view: button.dataset.ranking }); state = admin; }, 'Presentation ranking updated.');
  else if (action === 'review') await perform(async () => { admin = await api.action('review', { questionId: state.question.id, playerId: button.dataset.player, correct: JSON.parse(button.dataset.correct) }); }, 'Answer score updated.');
  else if (action === 'start-tiebreaker') {
    const form = button.closest('.final-panel')?.querySelector('[data-duration-form]');
    if (form && !form.reportValidity()) return;
    const durationSeconds = form ? Number(new FormData(form).get('durationSeconds')) : null;
    await perform(async () => {
      if (form && durationSeconds !== admin.questions.find(question => question.id === form.dataset.questionId)?.durationSeconds) {
        admin = await api.setDuration(form.dataset.questionId, durationSeconds); state = admin;
        durationFields(form.dataset.questionId).forEach(field => { field.value = String(durationSeconds); });
      }
      admin = await api.action('tiebreaker'); state = admin;
    }, 'The tiebreaker is live.');
  } else if (action === 'edit-question') {
    const index = admin.questions.findIndex(question => question.id === button.dataset.questionId);
    if (index < admin.questionNumber || index < 0 || admin.questions[index].revealed) return;
    const original = editableQuestion(admin.questions[index]);
    // Opening an editor starts with the latest saved values, including on reopen.
    app.querySelectorAll('#question-editor-form [data-persist]').forEach(input => input.removeAttribute('data-persist'));
    questionEditor = { original, index, type: original.type, status: 'editing' };
    render({ force: true });
    document.getElementById('question-editor-form')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else if (action === 'cancel-question-edit') {
    questionEditor = null; render({ force: true });
  } else if (action === 'choose-question-file') {
    document.getElementById('question-file').click();
  } else if (action === 'cancel-question-import') {
    questionUploadRequest++; questionUpload = null; render({ force: true });
  } else if (action === 'import-questions') {
    if (questionUpload?.status !== 'ready') return;
    await perform(async () => {
      questionUpload.status = 'saving'; delete questionUpload.importError; render({ force: true });
      try {
        admin = await api.importQuestions(questionUpload.config);
        state = admin; lastRenderKey = '';
        app.querySelectorAll('[data-duration-form] [data-persist]').forEach(input => input.removeAttribute('data-persist'));
        questionEditor = null;
        questionUpload = { filename: questionUpload.filename, status: 'saved' };
      } catch (error) { questionUpload.status = 'ready'; questionUpload.importError = error.message; throw error; }
    }, 'Questions imported. The quiz is ready to start.', 'question-import-error');
  } else if (action === 'export-results') {
    await perform(async () => {
      exporting = true; render({ force: true });
      try {
        const [{ downloadResults }, data] = await Promise.all([import('./export-excel.js'), api.exportResults()]);
        await downloadResults(data);
      } finally { exporting = false; }
    }, 'Excel export downloaded.');
  } else if (action === 'logout') await perform(async () => { await api.logout(); admin = null; questionUploadRequest++; questionUpload = null; questionEditor = null; }, 'You’re signed out.');
  else if (action === 'fullscreen') {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { toast('Fullscreen is not available in this browser.', true); }
  }
});
// Build a stable festive background without external image/font requests.
document.querySelector('.snowfall').innerHTML = Array.from({ length: 20 }, (_, i) => `<i style="--x:${(i * 37 + 11) % 100}%;--delay:-${i * 1.7}s;--speed:${17 + i % 9}s;--size:${2 + i % 3}px"></i>`).join('');

api.subscribe(receiveState, value => {
  const wasConnected = connected; connected = value;
  render({ force: true });
  if (value && !wasConnected) { if (!api.includesPlayerProfile) refreshMe(); refreshAdmin(); }
});
try { receiveState(await api.state()); }
catch (error) {
  state = { sessionId: 'offline', phase: 'lobby', playerCount: 0, teams: TEAMS.map(name => ({ name, count: 0, total: 0, average: 0 })) };
  adminChecked = true; render({ force: true }); toast(error.message, true);
}

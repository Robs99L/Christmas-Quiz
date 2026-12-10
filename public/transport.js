import { config } from './config.js';

export async function createTransport() {
  if (config.backend === 'supabase') {
    const { SupabaseTransport } = await import('./supabase-transport.js');
    return new SupabaseTransport(config);
  }
  return new LocalTransport();
}
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export class LocalTransport {
  constructor() { this.identity = null; this.events = null; }
  setIdentity(identity) { this.identity = identity; }
  async request(path, { method = 'GET', data, player = false } = {}) {
    const headers = {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (player && this.identity) { headers['X-Player-Id'] = this.identity.id; headers['X-Player-Token'] = this.identity.token; }
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { response = await fetch(path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), credentials: 'same-origin', cache: 'no-store' }); break; }
      catch {
        if ((method !== 'GET' && path !== '/api/answer') || attempt === 2) throw new ApiError('The connection was lost. Please wait a moment and try again.', 0);
        await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 250));
      }
    }
    let result;
    try { result = await response.json(); } catch { throw new ApiError('The quiz server is unavailable. Please try again later.', response.status); }
    if (!response.ok) throw new ApiError(result.error || 'The request failed.', response.status);
    return result;
  }
  subscribe(onState, onConnection) {
    this.events?.close();
    this.events = new EventSource('/api/events');
    this.events.onopen = () => onConnection(true);
    this.events.onerror = () => onConnection(false);
    this.events.addEventListener('state', event => onState(JSON.parse(event.data)));
    return () => this.events?.close();
  }
  state() { return this.request('/api/state'); }
  join(name, team) { return this.request('/api/join', { method: 'POST', data: { name, team } }); }
  me() { return this.request('/api/me', { player: true }); }
  changeTeam(team) { return this.request('/api/team', { method: 'POST', player: true, data: { team } }); }
  setDuration(questionId, durationSeconds) { return this.request('/api/admin/duration', { method: 'POST', data: { questionId, durationSeconds } }); }
  answer(questionId, value, expectedRevision = 0) { return this.request('/api/answer', { method: 'POST', player: true, data: { questionId, value, expectedRevision } }); }
  adminState() { return this.request('/api/admin/state'); }
  exportResults() { return this.request('/api/admin/export'); }
  importQuestions(config) { return this.request('/api/admin/import-questions', { method: 'POST', data: { config } }); }
  updateQuestion(questionId, question, expectedQuestion) { return this.request('/api/admin/question', { method: 'POST', data: { questionId, question, expectedQuestion } }); }
  login(password) { return this.request('/api/admin/login', { method: 'POST', data: { password } }); }
  logout() { return this.request('/api/admin/logout', { method: 'POST', data: {} }); }
  action(action, payload = {}) { return this.request('/api/admin/action', { method: 'POST', data: { action, payload } }); }
}

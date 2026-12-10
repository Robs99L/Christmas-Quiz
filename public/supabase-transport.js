import { createClient } from './vendor/supabase.js';
import { ApiError } from './transport.js';

const adminStorageKey = 'rb.christmas-quiz.supabase.admin.v1';
function randomToken() { return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join(''); }
export class SupabaseTransport {
  constructor(config) {
    this.client = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    this.identity = null; this.adminToken = null; this.controlRevision = null;
    this.includesPlayerProfile = true; this.stateRequest = null; this.profileGeneration = 0;
    try { this.adminToken = JSON.parse(sessionStorage.getItem(adminStorageKey))?.token || null; } catch { /* In-memory admin login still works. */ }
  }
  setIdentity(identity) { this.identity = identity; this.profileGeneration++; }
  async rpc(name, args = {}, retry = false) {
    for (let attempt = 0; attempt < (retry ? 3 : 1); attempt++) {
      const { data, error, status } = await this.client.rpc(name, args);
      if (error) {
        if ((status === 0 || status >= 500) && retry && attempt < 2) { await new Promise(r => setTimeout(r, 250 * (attempt + 1))); continue; }
        throw new ApiError(status === 0 ? 'The connection was lost. Reconnecting now.' : 'The quiz backend is unavailable. Please try again.', status || 0);
      }
      if (data?.error) throw new ApiError(data.error, data.status || 400);
      return data;
    }
  }
  state() {
    const player = !['/admin', '/presentation'].includes(location.pathname.replace(/\/$/, '')) && this.identity;
    const requestKey = player ? this.identity.id : 'public';
    if (this.stateRequest?.key === requestKey) return this.stateRequest.promise;
    const generation = this.profileGeneration;
    const promise = (player
      ? this.rpc('quiz_player_state', this.playerArgs(), true).then(data => ({ ...data.state, ...(generation === this.profileGeneration ? { playerProfile: data.player } : {}) }))
      : this.rpc('quiz_state', {}, true)).finally(() => {
        if (this.stateRequest?.promise === promise) this.stateRequest = null;
      });
    this.stateRequest = { key: requestKey, promise }; return promise;
  }
  join(name, team) { const token = randomToken(); return this.rpc('quiz_join', { p_name: name, p_team: team, p_join_token: token }, true); }
  playerArgs() {
    if (!this.identity) throw new ApiError('Please join the quiz first.', 401);
    return { p_player_id: this.identity.id, p_player_token: this.identity.token };
  }
  me() { return this.rpc('quiz_me', this.playerArgs(), true); }
  changeTeam(team) { return this.rpc('quiz_change_team', { ...this.playerArgs(), p_team: team }, true).then(value => { this.profileGeneration++; return value; }); }
  setDuration(questionId, durationSeconds) { return this.rpc('quiz_admin_set_duration', { ...this.adminArgs(), p_question_id: questionId, p_duration_seconds: durationSeconds }); }
  answer(questionId, value, expectedRevision = 0) { return this.rpc('quiz_answer', { ...this.playerArgs(), p_question_id: questionId, p_value: value, p_expected_revision: expectedRevision }, true).then(value => { this.profileGeneration++; return value; }); }
  adminArgs() {
    if (!this.adminToken) throw new ApiError('Please sign in as the host.', 401);
    return { p_admin_token: this.adminToken };
  }
  adminState() { return this.rpc('quiz_admin_state', this.adminArgs(), true); }
  exportResults() { return this.rpc('quiz_admin_export', this.adminArgs(), true); }
  importQuestions(config) { return this.rpc('quiz_admin_import_questions', { ...this.adminArgs(), p_config: config }); }
  updateQuestion(questionId, question, expectedQuestion) { return this.rpc('quiz_admin_update_question', { ...this.adminArgs(), p_question_id: questionId, p_question: question, p_expected_question: expectedQuestion }); }
  async login(password) {
    const result = await this.rpc('quiz_admin_login', { p_password: password });
    this.adminToken = result.token;
    try { sessionStorage.setItem(adminStorageKey, JSON.stringify({ token: result.token, expiresAt: result.expiresAt })); } catch { /* Memory fallback. */ }
    return result;
  }
  async logout() {
    const token = this.adminToken;
    this.adminToken = null;
    try { sessionStorage.removeItem(adminStorageKey); } catch { /* Memory fallback. */ }
    if (token) await this.rpc('quiz_admin_logout', { p_admin_token: token });
  }
  action(action, payload = {}) { return this.rpc('quiz_admin_action', { ...this.adminArgs(), p_action: action, p_payload: payload }); }
  subscribe(onState, onConnection) {
    const player = !['/admin', '/presentation'].includes(location.pathname.replace(/\/$/, ''));
    let stopped = false, polling = false, syncRequested = false, timer, deadlineTimer, liveTimer, realtime = false;
    let lastConnection = null, currentPhase = null;
    const connection = value => { if (!stopped && value !== lastConnection) { lastConnection = value; onConnection(value); } };
    const deliver = state => {
      if (stopped) return;
      currentPhase = state.phase;
      onState(state); connection(true);
      clearTimeout(deadlineTimer);
      if (state.phase === 'question' && state.deadline) {
        deadlineTimer = setTimeout(() => poll(true), Math.max(50, state.deadline - state.serverTime + 50 + Math.random() * 200));
      }
    };
    const sync = async () => { const state = await this.state(); deliver(state); };
    const poll = async (force = false) => {
      if (stopped) return;
      if (polling) { if (force) syncRequested = true; return; }
      polling = true;
      try {
        if (player && !force) {
          const { data, error } = await this.client.from('quiz_live').select('control_revision').eq('id', true).single();
          if (error) throw error;
          if (data.control_revision !== this.controlRevision) { await sync(); this.controlRevision = data.control_revision; }
          else connection(true);
        } else await sync();
      } catch { if (!realtime) connection(false); }
      finally {
        polling = false; clearTimeout(timer);
        if (!stopped) {
          if (syncRequested) { syncRequested = false; timer = setTimeout(() => poll(true), 0); }
          // Phones need only control changes. Two host screens read live counts
          // during a question; Realtime still delivers host actions immediately.
          else timer = setTimeout(poll, player ? 1350 + Math.random() * 300 : !realtime || currentPhase === 'question' ? 850 + Math.random() * 300 : 5000);
        }
      }
    };
    let channel;
    if (!player) {
      channel = this.client.channel('quiz-live-' + randomToken().slice(0, 12))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quiz_live', filter: 'id=eq.true' }, () => {
          clearTimeout(liveTimer); liveTimer = setTimeout(() => poll(true), 80);
        }).subscribe(status => {
          realtime = status === 'SUBSCRIBED';
          if (realtime) poll(true);
          else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) poll(true);
        });
    }
    const reconnect = () => poll(true);
    const visible = () => { if (!document.hidden) poll(true); };
    addEventListener('online', reconnect); addEventListener('focus', reconnect); document.addEventListener('visibilitychange', visible);
    poll(true);
    return () => {
      stopped = true; clearTimeout(timer); clearTimeout(deadlineTimer); clearTimeout(liveTimer);
      removeEventListener('online', reconnect); removeEventListener('focus', reconnect); document.removeEventListener('visibilitychange', visible);
      if (channel) this.client.removeChannel(channel);
    };
  }
}

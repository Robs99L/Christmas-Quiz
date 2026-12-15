import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { TEAMS, publicQuestion } from './questions.mjs';
import { createRanking, createTiebreakerRanking, scoreQuestion } from './scoring.mjs';
import { validateQuestionBank, validateQuestion } from '../public/question-validation.js';

export class QuizError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const tokenHash = token => createHash('sha256').update(token).digest('hex');
const freshState = (questionSource = 'json') => ({ sessionId: randomUUID(), phase: 'lobby', currentIndex: -1, deadline: null, players: [], answers: {}, revealed: [], finalists: [], presentationRanking: 'tiebreaker', regularRankings: null, qrDataUrl: null, playerUrl: '', questionSource });

export class Quiz {
  constructor(config, saved, onChange = () => {}, now = Date.now) {
    this.config = config;
    this.state = saved || freshState();
    this.onChange = onChange;
    this.now = now;
    // Recover the twelve-question baseline when restoring older saved finals.
    if (this.state.currentIndex === 12 && !this.state.regularRankings) {
      const scores = {};
      for (const q of this.config.questions.slice(0, 12)) {
        if (!this.state.revealed.includes(q.id)) continue;
        for (const row of scoreQuestion(q, this.state.answers[q.id] || [])) scores[row.playerId] = (scores[row.playerId] || 0) + row.points;
      }
      const ranking = createRanking(this.state.players, scores, TEAMS);
      this.state.regularRankings = { teams: ranking.teams, topPlayers: ranking.players.slice(0, 10), playerCount: this.state.players.length };
    }
    // Keep archived regular scores while showing teams added since the snapshot.
    if (this.state.regularRankings) {
      for (const name of TEAMS) {
        if (!this.state.regularRankings.teams.some(team => team.name === name)) {
          this.state.regularRankings.teams.push({ name, count: 0, total: 0, average: 0, rank: null });
        }
      }
    }
    this.recalculate();
  }
  get question() { return this.config.questions[this.state.currentIndex] || null; }
  changed() { this.recalculate(); this.onChange(this.state); }
  recalculate() {
    this.scores = {};
    this.results = {};
    for (const q of this.config.questions) {
      if (!this.state.revealed.includes(q.id)) continue;
      const results = scoreQuestion(q, this.state.answers[q.id] || []);
      this.results[q.id] = results;
      for (const row of results) this.scores[row.playerId] = (this.scores[row.playerId] || 0) + row.points;
    }
    this.ranking = createRanking(this.state.players, this.scores, TEAMS);
    if (this.state.currentIndex === 12) this.state.finalists = this.state.players.map(player => player.id);
  }
  expire() {
    if (this.state.phase === 'question' && this.state.deadline <= this.now()) {
      this.state.phase = 'locked'; this.changed(); return true;
    }
    return false;
  }
  join(name, team) {
    name = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/u.test(name)) throw new QuizError('Please enter a name with 1 to 40 characters.');
    if (!TEAMS.includes(team)) throw new QuizError('Please select a valid team.');
    const matches = this.state.players.filter(p => p.team === team && p.name.trim().replace(/\s+/g, ' ').toLowerCase() === name.toLowerCase());
    if (matches.length > 1) throw new QuizError('More than one registration matches this name and team. Please use your original browser or ask the host.', 409);
    const token = randomBytes(32).toString('base64url');
    if (matches.length === 1) {
      const existing = matches[0];
      (existing.accessTokenHashes ||= []).push(tokenHash(token));
      this.changed();
      return { id: existing.id, token, sessionId: this.state.sessionId };
    }
    if (this.state.phase !== 'lobby' || this.state.currentIndex !== -1) throw new QuizError('New registrations are closed. Only players registered before the quiz started can reconnect with the same full name and team.', 409);
    const player = { id: randomUUID(), name, team, tokenHash: tokenHash(token), joinedAt: this.now() };
    this.state.players.push(player); this.changed();
    return { id: player.id, token, sessionId: this.state.sessionId };
  }
  authenticate(id, token) {
    const player = this.state.players.find(p => p.id === id);
    if (!player || typeof token !== 'string' || ![player.tokenHash, ...(player.accessTokenHashes || [])].some(hash => timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(tokenHash(token), 'hex')))) throw new QuizError('Your player registration has expired. Please join again.', 401);
    return player;
  }
  changeTeam(player, team) {
    if (!this.state.players.includes(player)) throw new QuizError('Your player registration has expired. Please join again.', 401);
    if (this.state.phase !== 'lobby' || this.state.currentIndex !== -1) throw new QuizError('Teams can only be changed before question 1 starts.', 409);
    if (!TEAMS.includes(team)) throw new QuizError('Please select a valid team.');
    // The authenticated player object belongs to the current session.
    player.team = team;
    this.changed();
    return this.me(player);
  }
  setDuration(questionId, durationSeconds) {
    const index = this.config.questions.findIndex(q => q.id === questionId);
    if (index < 0) throw new QuizError('Please select a valid question.');
    if (index <= this.state.currentIndex || this.state.revealed.includes(questionId)) throw new QuizError('The answer time can only be changed before that question starts.', 409);
    if (!Number.isInteger(durationSeconds) || durationSeconds < 5 || durationSeconds > 600) throw new QuizError('Enter a whole answer time from 5 to 600 seconds.');
    this.config = { ...this.config, questions: this.config.questions.map((q, i) => i === index ? { ...q, durationSeconds } : q) };
    this.state.questionSource = 'admin';
    this.changed();
    return this.adminSnapshot();
  }
  updateQuestion(questionId, question, expectedQuestion) {
    const index = this.config.questions.findIndex(q => q.id === questionId);
    if (index < 0) throw new QuizError('Please select a valid question.');
    if (index <= this.state.currentIndex || this.state.revealed.includes(questionId) || this.state.answers[questionId]?.length) throw new QuizError('A question can only be edited before it starts.', 409);
    const current = this.config.questions[index];
    if (!isDeepStrictEqual(current, expectedQuestion)) throw new QuizError('This question changed while you were editing. Cancel and reopen it to load the latest version.', 409);
    if (!question || question.id !== questionId || !['multiple-choice', 'number', 'tiebreaker'].includes(question.type) || (index === 12) !== (question.type === 'tiebreaker')) throw new QuizError('Use Multiple choice or Estimate for questions 1–12 and Tiebreaker for question 13.');
    let validated;
    try { validated = validateQuestion(question, index); } catch (error) { throw new QuizError(error.message); }
    this.config = { ...this.config, questions: this.config.questions.map((q, i) => i === index ? validated : q) };
    this.state.questionSource = 'admin';
    this.changed();
    return this.adminSnapshot();
  }
  submit(player, questionId, value, expectedRevision = 0) {
    this.expire();
    if (!this.state.players.includes(player)) throw new QuizError('Your player registration has expired. Please join again.', 401);
    const existing = this.state.answers[questionId]?.find(a => a.playerId === player.id);
    // A lost response can be acknowledged again without changing a saved answer.
    if (existing && existing.value === value) return { ...existing, revision: existing.revision || 1 };
    const q = this.question;
    if (!q || q.id !== questionId || this.state.phase !== 'question') throw new QuizError('Answers for this question are already locked.', 409);
    if (q.type === 'multiple-choice' && (!Number.isInteger(value) || value < 0 || value >= q.options.length)) throw new QuizError('Please choose a valid answer.');
    if (['number', 'tiebreaker'].includes(q.type) && (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) throw new QuizError('Please enter a valid number.');
    if (q.type === 'text') {
      if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new QuizError('Please enter an answer with 1 to 200 characters.');
      value = value.trim();
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new QuizError('Please refresh your saved answer and try again.');
    if (expectedRevision !== (existing?.revision || (existing ? 1 : 0))) throw new QuizError('Your saved answer changed. Please check it and try again.', 409);
    const answers = this.state.answers[q.id] ||= [];
    if (existing) {
      existing.value = value; existing.submittedAt = this.now(); existing.revision = (existing.revision || 1) + 1;
      delete existing.override;
      this.changed(); return existing;
    }
    const answer = { playerId: player.id, value, submittedAt: this.now(), revision: 1 };
    answers.push(answer); this.changed(); return answer;
  }
  start(index, finalists = []) {
    this.state.currentIndex = index;
    this.state.phase = 'question';
    this.state.deadline = this.now() + this.question.durationSeconds * 1000;
    this.state.finalists = finalists;
    this.state.presentationRanking = 'tiebreaker';
    if (index !== 12) this.state.regularRankings = null;
    this.changed();
  }
  importQuestions(config) {
    if (this.state.phase !== 'lobby' || this.state.currentIndex !== -1 || Object.values(this.state.answers).some(rows => rows.length)) throw new QuizError('Export results and reset the quiz before replacing questions.', 409);
    let validated;
    try { validated = validateQuestionBank(config); } catch (error) { throw new QuizError(error.message); }
    if (validated.questions.some(q => q.type === 'text')) throw new QuizError('Use Multiple choice, Estimate or Tiebreaker. Free-text questions are not supported for this quiz.');
    this.config = { ...validated, questions: validated.questions.map((q, index) => ({ ...q, id: 'q' + String(index + 1).padStart(2, '0') })) };
    this.state.questionSource = 'excel';
    this.state.revealed = []; this.state.finalists = []; this.state.deadline = null;
    this.changed();
    return this.adminSnapshot();
  }
  control(action, payload = {}) {
    this.expire();
    const { phase, currentIndex } = this.state;
    if (action === 'next') {
      if (!['lobby', 'reveal', 'ranking'].includes(phase)) throw new QuizError('Please lock answers and reveal the answer first.', 409);
      if (currentIndex >= 11) throw new QuizError('All twelve questions are complete. You can now start the tiebreaker.', 409);
      this.start(currentIndex + 1); return;
    }
    if (action === 'lock') {
      if (phase !== 'question') throw new QuizError('No question is currently open.', 409);
      this.state.phase = 'locked';
    } else if (action === 'reveal') {
      if (!['locked', 'reveal', 'ranking'].includes(phase) || !this.question) throw new QuizError('Please lock answers first.', 409);
      if (!this.state.revealed.includes(this.question.id)) this.state.revealed.push(this.question.id);
      this.state.phase = 'reveal';
    } else if (action === 'ranking') {
      if (!['reveal', 'ranking'].includes(phase)) throw new QuizError('Please reveal the answer first.', 409);
      this.state.phase = 'ranking';
    } else if (action === 'tiebreaker') {
      if (currentIndex !== 11 || !this.state.revealed.includes(this.question.id) || !['reveal', 'ranking'].includes(phase)) throw new QuizError('The tiebreaker is available after revealing question 12.', 409);
      const finalists = this.state.players.map(player => player.id);
      if (!finalists.length) throw new QuizError('The tiebreaker requires at least one registered player.', 409);
      this.state.regularRankings = structuredClone({ teams: this.ranking.teams, topPlayers: this.ranking.players.slice(0, 10), playerCount: this.state.players.length });
      this.start(12, finalists); return;
    } else if (action === 'presentation-ranking') {
      if (this.question?.type !== 'tiebreaker' || !this.state.revealed.includes(this.question.id) || !['reveal', 'ranking'].includes(phase)) throw new QuizError('Presentation rankings can be switched after revealing the tiebreaker.', 409);
      if (!['regular', 'tiebreaker'].includes(payload.view)) throw new QuizError('Choose the regular quiz ranking or the tiebreaker ranking.');
      this.state.presentationRanking = payload.view;
    } else if (action === 'review') {
      const q = this.config.questions.find(q => q.id === payload.questionId);
      if (q?.type !== 'text' || !['locked', 'reveal', 'ranking'].includes(phase)) throw new QuizError('Text answers can be reviewed after submissions are locked.', 409);
      const answer = this.state.answers[q.id]?.find(a => a.playerId === payload.playerId);
      if (!answer || ![true, false, null].includes(payload.correct)) throw new QuizError('Invalid answer correction.');
      if (payload.correct === null) delete answer.override; else answer.override = payload.correct;
    } else if (action === 'settings') {
      if (payload.playerUrl !== undefined) {
        if (payload.playerUrl !== '') {
          let url; try { url = new URL(payload.playerUrl); } catch { throw new QuizError('Please enter a valid player URL.'); }
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || payload.playerUrl.length > 500) throw new QuizError('Please enter an http or https URL without credentials.');
        }
        this.state.playerUrl = payload.playerUrl;
      }
      if (payload.qrDataUrl !== undefined) {
        if (payload.qrDataUrl !== null && (typeof payload.qrDataUrl !== 'string' || payload.qrDataUrl.length > 1_500_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(payload.qrDataUrl))) throw new QuizError('Please use a PNG, JPG or WebP file up to 1 MB.');
        this.state.qrDataUrl = payload.qrDataUrl;
      }
    } else if (action === 'reset') {
      if (payload.confirm !== 'RESET') throw new QuizError('Please type RESET to reset the quiz.');
      this.state = freshState(this.state.questionSource);
    } else throw new QuizError('Unknown action.');
    this.changed();
  }
  snapshot() {
    const q = this.question;
    const revealed = !!q && this.state.revealed.includes(q.id);
    const results = q && revealed ? this.results[q.id] || [] : [];
    return {
      sessionId: this.state.sessionId, title: this.config.title, phase: this.state.phase,
      question: publicQuestion(q, revealed), questionNumber: this.state.currentIndex + 1,
      regularQuestionCount: 12, deadline: this.state.deadline, serverTime: this.now(),
      playerCount: this.state.players.length, answerCount: q ? (this.state.answers[q.id] || []).length : 0,
      eligibleCount: this.state.players.length,
      teams: this.ranking.teams, topPlayers: this.ranking.players.slice(0, 10),
      presentationRanking: this.state.presentationRanking || 'tiebreaker', regularRankings: this.state.regularRankings || null,
      correctCount: revealed ? results.filter(r => r.correct || r.points > 0).length : null,
      estimateResults: revealed && ['number', 'tiebreaker'].includes(q.type)
        ? results.slice(0, 10).map(r => ({ ...r, name: this.state.players.find(p => p.id === r.playerId)?.name, team: this.state.players.find(p => p.id === r.playerId)?.team, submittedAt: undefined })) : [],
      tiebreakerResults: revealed && q.type === 'tiebreaker'
        ? createTiebreakerRanking(this.state.players, results, TEAMS) : null,
      qrUrl: this.state.qrDataUrl ? `/api/qr?v=${createHash('sha256').update(this.state.qrDataUrl).digest('hex').slice(0, 12)}` : null, playerUrl: this.state.playerUrl,
    };
  }
  exportSnapshot() {
    return {
      title: this.config.title, sessionId: this.state.sessionId, phase: this.state.phase,
      questionNumber: this.state.currentIndex + 1, exportedAt: this.now(),
      finalists: [...this.state.finalists], teams: structuredClone(this.ranking.teams),
      players: this.ranking.players.map(p => ({ ...p, joinedAt: this.state.players.find(row => row.id === p.id).joinedAt })),
      questions: this.config.questions.map((q, index) => ({ ...structuredClone(q), position: index + 1, revealed: this.state.revealed.includes(q.id) })),
      answers: this.config.questions.flatMap(q => (this.state.answers[q.id] || []).map(a => {
        const result = this.results[q.id]?.find(row => row.playerId === a.playerId);
        return {
          questionId: q.id, playerId: a.playerId, value: a.value, submittedAt: a.submittedAt,
          override: a.override ?? null, correct: result?.correct ?? null, points: result?.points ?? 0,
          difference: result?.difference ?? null, rank: result?.rank ?? null,
        };
      })),
    };
  }
  me(player) {
    const q = this.question;
    const answer = q ? this.state.answers[q.id]?.find(a => a.playerId === player.id) : null;
    return {
      id: player.id, name: player.name, team: player.team, points: this.scores[player.id] || 0,
      rank: this.ranking.players.find(p => p.id === player.id)?.rank,
      questionId: q?.id || null,
      eligible: true,
      answer: answer ? { value: answer.value, submittedAt: answer.submittedAt, revision: answer.revision || 1 } : null,
      result: q ? this.results[q.id]?.find(r => r.playerId === player.id) || null : null,
    };
  }
  adminSnapshot() {
    return {
      ...this.snapshot(), question: this.question, players: this.ranking.players,
      questions: this.config.questions.map(q => ({ ...q, answered: (this.state.answers[q.id] || []).length, revealed: this.state.revealed.includes(q.id) })),
      answers: this.question ? (this.state.answers[this.question.id] || []).map(a => ({ ...a, name: this.state.players.find(p => p.id === a.playerId)?.name, team: this.state.players.find(p => p.id === a.playerId)?.team })) : [],
      finalists: this.state.finalists,
    };
  }
}

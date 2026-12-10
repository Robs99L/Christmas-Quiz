import { createServer } from 'node:http';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { loadQuestions } from './questions.mjs';
import { Quiz, QuizError } from './quiz.mjs';
import { publicConfig } from './config.mjs';
import { validateQuestionBank } from '../public/question-validation.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const digest = value => createHash('sha256').update(value).digest();

export async function createQuizServer({ config, password, dataDir = null, secureCookie = false, broadcastMs = 150 } = {}) {
  config ||= await loadQuestions(resolve(root, 'questions.json'));
  password ||= randomBytes(12).toString('base64url');
  const configHash = digest(JSON.stringify(config)).toString('hex');
  let saved;
  if (dataDir) {
    await mkdir(dataDir, { recursive: true });
    try {
      const envelope = JSON.parse(await readFile(resolve(dataDir, 'quiz-state.json'), 'utf8'));
      if (['excel', 'admin'].includes(envelope.state?.questionSource)) config = validateQuestionBank(envelope.config);
      else if (envelope.configHash !== configHash) throw new Error('questions.json has changed. Before starting a new quiz, stop the server and archive or remove .data/quiz-state.json.');
      saved = envelope.state;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const streams = new Set(), sessions = new Map(), loginAttempts = new Map(), joinAttempts = new Map();
  let broadcastTimer, saveTimer, persistence = Promise.resolve(), persistenceError = null;
  const persist = () => {
    clearTimeout(saveTimer); saveTimer = null;
    if (!dataDir) return persistence;
    const serialized = JSON.stringify({ configHash, config: ['excel', 'admin'].includes(quiz.state.questionSource) ? quiz.config : undefined, state: quiz.state });
    persistence = persistence.then(async () => {
      const path = resolve(dataDir, 'quiz-state.json');
      await writeFile(`${path}.tmp`, serialized, { mode: 0o600 });
      await rename(`${path}.tmp`, path);
      persistenceError = null;
    }).catch(error => { persistenceError = error.message; console.error('Could not save the quiz state:', error.message); });
    return persistence;
  };
  const broadcast = () => {
    broadcastTimer = null;
    const event = `event: state\ndata: ${JSON.stringify(quiz.snapshot())}\n\n`;
    for (const stream of streams) {
      if (stream.writableLength > 256 * 1024 || stream.destroyed) { stream.destroy(); streams.delete(stream); }
      else stream.write(event);
    }
  };
  const quiz = new Quiz(config, saved, () => {
    if (!broadcastTimer) broadcastTimer = setTimeout(broadcast, broadcastMs);
    clearTimeout(saveTimer); saveTimer = setTimeout(persist, 100);
  });
  quiz.expire();
  function requireAdmin(req) {
    const cookie = /(?:^|;\s*)quiz_admin=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1];
    if (!cookie || !sessions.has(cookie) || sessions.get(cookie) < Date.now()) { if (cookie) sessions.delete(cookie); throw new QuizError('Please sign in as the host.', 401); }
  }
  function player(req) { return quiz.authenticate(req.headers['x-player-id'], req.headers['x-player-token']); }
  function throttle(map, key, limit, period) {
    const now = Date.now(), window = map.get(key);
    if (!window || window.until <= now) { map.set(key, { count: 1, until: now + period }); return; }
    if (window.count >= limit) throw new QuizError('Too many attempts. Please try again later.', 429);
    window.count++;
  }
  function json(res, value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value));
  }
  async function body(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new QuizError('JSON is required.', 415);
    let size = 0, chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1_600_000) throw new QuizError('The request is too large.', 413);
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new QuizError('Invalid JSON.'); }
  }
  const server = createServer(async (req, res) => {
    const frontendConfig = publicConfig();
    const connect = frontendConfig.backend === 'supabase' ? ` ${frontendConfig.supabaseUrl} ${frontendConfig.supabaseUrl.replace('https:', 'wss:')}` : '';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'${connect}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'GET' && url.pathname === '/config.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`export const config = ${JSON.stringify(frontendConfig)};`); return;
      }
      if (req.method === 'POST' && req.headers.origin) {
        const origin = new URL(req.headers.origin);
        if (origin.host !== req.headers.host || !['http:', 'https:'].includes(origin.protocol)) throw new QuizError('Requests are only allowed from this quiz site.', 403);
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        if (streams.size >= 450) throw new QuizError('Too many live connections.', 503);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(quiz.snapshot())}\n\n`);
        streams.add(res); res.on('close', () => streams.delete(res)); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') { quiz.expire(); json(res, quiz.snapshot()); return; }
      if (req.method === 'GET' && url.pathname === '/api/me') { quiz.expire(); json(res, quiz.me(player(req))); return; }
      if (req.method === 'GET' && url.pathname === '/api/admin/state') {
        requireAdmin(req); quiz.expire(); json(res, { ...quiz.adminSnapshot(), persistenceError }); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/export') {
        requireAdmin(req); json(res, quiz.exportSnapshot()); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/qr') {
        if (!quiz.state.qrDataUrl) throw new QuizError('No QR code has been uploaded yet.', 404);
        const [, mime, encoded] = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(quiz.state.qrDataUrl);
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=3600' }); res.end(Buffer.from(encoded, 'base64')); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/join') {
        throttle(joinAttempts, req.socket.remoteAddress, 350, 60_000);
        const input = await body(req); json(res, quiz.join(input.name, input.team), 201); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/answer') {
        const p = player(req), input = await body(req); json(res, quiz.submit(p, input.questionId, input.value, input.expectedRevision)); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/team') {
        const p = player(req), input = await body(req); json(res, quiz.changeTeam(p, input.team)); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/duration') {
        requireAdmin(req); const input = await body(req);
        const snapshot = quiz.setDuration(input.questionId, input.durationSeconds);
        await persist();
        if (persistenceError) throw new QuizError('The answer time could not be saved. Please try again.', 503);
        json(res, snapshot); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/question') {
        requireAdmin(req); const input = await body(req);
        const snapshot = quiz.updateQuestion(input.questionId, input.question, input.expectedQuestion);
        await persist();
        if (persistenceError) throw new QuizError('The question could not be saved. Please try again.', 503);
        json(res, snapshot); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/login') {
        throttle(loginAttempts, req.socket.remoteAddress, 10, 600_000);
        const input = await body(req);
        if (typeof input.password !== 'string' || !timingSafeEqual(digest(input.password), digest(password))) throw new QuizError('The password is incorrect.', 401);
        const token = randomBytes(32).toString('base64url'); sessions.set(token, Date.now() + 12 * 60 * 60 * 1000);
        res.setHeader('Set-Cookie', `quiz_admin=${token}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=43200${secureCookie ? '; Secure' : ''}`);
        json(res, { ok: true }); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/logout') {
        const token = /quiz_admin=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1]; sessions.delete(token);
        res.setHeader('Set-Cookie', 'quiz_admin=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0'); json(res, { ok: true }); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/action') {
        requireAdmin(req); const input = await body(req); quiz.control(input.action, input.payload); json(res, quiz.adminSnapshot()); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/import-questions') {
        requireAdmin(req); const input = await body(req);
        const snapshot = quiz.importQuestions(input.config);
        await persist();
        if (persistenceError) throw new QuizError('Questions were loaded but could not be saved. Please try again.',503);
        json(res, snapshot); return;
      }
      if (url.pathname.startsWith('/api/')) throw new QuizError('This API route does not exist.', 404);
      if (!['GET', 'HEAD'].includes(req.method)) throw new QuizError('Method not allowed.', 405);
      let file = ['/','/admin','/admin/','/presentation','/presentation/'].includes(url.pathname) ? '/index.html' : decodeURIComponent(url.pathname);
      const publicRoot = resolve(root, 'public'), filePath = resolve(publicRoot, `.${file}`);
      if (!filePath.startsWith(publicRoot + sep) || !types[extname(filePath)]) throw new QuizError('File not found.', 404);
      try {
        if (!(await stat(filePath)).isFile()) throw new QuizError('File not found.', 404);
        const content = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': types[extname(filePath)], 'Cache-Control': 'no-cache' }); res.end(req.method === 'HEAD' ? undefined : content);
      } catch (error) { if (error.code === 'ENOENT') throw new QuizError('File not found.', 404); throw error; }
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (!(error instanceof QuizError)) console.error(error);
      json(res, { error: error instanceof QuizError ? error.message : 'A server error occurred.' }, error.status || 500);
    }
  });
  const clock = setInterval(() => quiz.expire(), 100);
  const heartbeat = setInterval(() => {
    for (const stream of streams) stream.write(': heartbeat\n\n');
    for (const [token, expires] of sessions) if (expires < Date.now()) sessions.delete(token);
    for (const map of [joinAttempts, loginAttempts]) for (const [key, value] of map) if (value.until < Date.now()) map.delete(key);
  }, 15_000);
  return {
    server, quiz, password,
    async close() {
      clearInterval(clock); clearInterval(heartbeat); clearTimeout(broadcastTimer);
      for (const stream of streams) stream.end(); streams.clear();
      await persist();
      await new Promise(resolveClose => { server.close(resolveClose); server.closeIdleConnections(); });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    for (const file of ['.env', '.env.local']) {
      try { process.loadEnvFile(resolve(root, file)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const frontendConfig = publicConfig();
    const { bundleBrowserClients } = await import('../scripts/browser-client.mjs');
    await bundleBrowserClients();
    const app = await createQuizServer({ password: process.env.QUIZ_ADMIN_PASSWORD, dataDir: frontendConfig.backend === 'supabase' ? null : resolve(root, process.env.QUIZ_DATA_DIR || '.data'), secureCookie: process.env.QUIZ_SECURE_COOKIE === 'true' });
    const port = Number(process.env.PORT || 3000);
    app.server.listen({ port, host: process.env.HOST || '0.0.0.0', backlog: 2048 }, () => {
      console.log(`\n${app.quiz.config.title} is running at http://localhost:${port}`);
      console.log(`Quiz backend: ${frontendConfig.backend}`);
      console.log(`Players: /  ·  Presentation: /presentation  ·  Host: /admin`);
      if (!process.env.QUIZ_ADMIN_PASSWORD) console.log(`Host password for this run: ${app.password}`);
      console.log('For phones, use this computer’s LAN IP instead of localhost.\n');
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await app.close(); process.exit(0); });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

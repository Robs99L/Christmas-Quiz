import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
export function loadEnvironment() {
  for (const file of ['.env', '.env.local']) {
    try { process.loadEnvFile(resolve(file)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
export function projectConfig() {
  const ref = process.env.SUPABASE_PROJECT_REF || 'nnndfatuvmramzueexof';
  if (!/^[a-z]{20}$/.test(ref)) throw new Error('SUPABASE_PROJECT_REF must be a valid project reference.');
  return { ref, url: process.env.SUPABASE_URL || `https://${ref}.supabase.co`, key: process.env.SUPABASE_PUBLISHABLE_KEY };
}
export async function management(path, { method = 'GET', body } = {}) {
  const { ref } = projectConfig();
  if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('Add SUPABASE_ACCESS_TOKEN to .env.local before running setup.');
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, {
    method, headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json', Connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    // SQL errors may quote a query containing credentials. Never print query/body.
    const safeMessage = String(result.message || result.error || '').replace(/sbp_[a-zA-Z0-9]+|sb_secret_[a-zA-Z0-9_-]+/g, '[redacted]');
    throw new Error(`Supabase Management API: HTTP ${response.status}${safeMessage && !safeMessage.includes(process.env.QUIZ_ADMIN_PASSWORD || '\u0000') ? ` (${safeMessage.slice(0, 350)})` : ''}`);
  }
  return response.json();
}
export function query(sql) { return management('/database/query', { method: 'POST', body: { query: sql } }); }
export async function savePublicKey() {
  const keys = await management('/api-keys?reveal=true');
  const key = keys.find(k => k.type === 'publishable') || keys.find(k => k.name === 'anon');
  if (!key?.api_key) throw new Error('The project has no publishable/anon API key.');
  const path = resolve('.env.local');
  let text = await readFile(path, 'utf8').catch(() => '');
  text = /^SUPABASE_PUBLISHABLE_KEY=/m.test(text)
    ? text.replace(/^SUPABASE_PUBLISHABLE_KEY=.*$/m, `SUPABASE_PUBLISHABLE_KEY=${key.api_key}`)
    : `${text}\nSUPABASE_PUBLISHABLE_KEY=${key.api_key}\n`;
  await writeFile(path, text);
  process.env.SUPABASE_PUBLISHABLE_KEY = key.api_key;
  return key.api_key;
}
export const sqlLiteral = value => `'${String(value).replaceAll("'", "''")}'`;

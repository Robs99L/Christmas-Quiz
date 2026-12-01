export function publicConfig(env = process.env) {
  const url = env.SUPABASE_URL || 'https://nnndfatuvmramzueexof.supabase.co';
  const key = env.SUPABASE_PUBLISHABLE_KEY || '';
  const backend = env.QUIZ_BACKEND || (key ? 'supabase' : 'local');
  if (!['local', 'supabase'].includes(backend)) throw new Error('QUIZ_BACKEND must be local or supabase.');
  if (backend === 'supabase') {
    if (!/^https:\/\/[a-z]{20}\.supabase\.co\/?$/.test(url) || !key) throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.');
    if (key.startsWith('sb_secret_') || key.startsWith('sbp_')) throw new Error('Only a public Supabase key may be used in the frontend.');
    if (key.startsWith('eyJ')) {
      try { if (JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role !== 'anon') throw new Error(); }
      catch { throw new Error('A legacy frontend key must have the anon role.'); }
    } else if (!key.startsWith('sb_publishable_')) throw new Error('Invalid publishable key.');
  }
  return { backend, supabaseUrl: backend === 'supabase' ? url.replace(/\/$/, '') : '', supabaseKey: backend === 'supabase' ? key : '' };
}

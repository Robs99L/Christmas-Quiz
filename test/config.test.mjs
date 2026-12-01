import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicConfig } from '../server/config.mjs';

test('Public config includes only the browser key and never privileged credentials', () => {
  const key = 'sb_publishable_example';
  const result = publicConfig({ SUPABASE_PUBLISHABLE_KEY: key, SUPABASE_ACCESS_TOKEN: 'sbp_private', QUIZ_ADMIN_PASSWORD: 'private-password' });
  assert.deepEqual(Object.keys(result).sort(), ['backend', 'supabaseKey', 'supabaseUrl']);
  assert.equal(result.supabaseKey, key);
  assert.ok(!JSON.stringify(result).includes('private'));
});
test('Public config rejects privileged keys and still supports isolated local games', () => {
  for (const key of ['sb_secret_example', 'sbp_example', 'not-a-key']) assert.throws(() => publicConfig({ SUPABASE_PUBLISHABLE_KEY: key }));
  const serviceKey = `eyJheader.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.signature`;
  assert.throws(() => publicConfig({ SUPABASE_PUBLISHABLE_KEY: serviceKey }));
  assert.equal(publicConfig({}).backend, 'local');
  assert.equal(publicConfig({ QUIZ_BACKEND: 'local', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example' }).supabaseKey, '');
});

import { build } from 'esbuild';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export async function bundleSupabaseClient() {
  await build({
    stdin: { contents: "export { createClient } from '@supabase/supabase-js';", resolveDir: root },
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true,
    outfile: resolve(root, 'public/vendor/supabase.js'), logLevel: 'silent',
  });
}

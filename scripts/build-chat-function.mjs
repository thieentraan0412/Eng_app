// ============================================================
// Gộp supabase/functions/chat/*.ts thành một file để dán vào Supabase Dashboard.
//
//   node scripts/build-chat-function.mjs
//
// Sửa hàm: sửa trong supabase/functions/chat/ rồi chạy lại script, ĐỪNG sửa chat-dashboard.js.
// ============================================================
import { build } from 'esbuild'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

await build({
  entryPoints: [resolve(root, 'supabase/functions/chat/index.ts')],
  outfile: resolve(root, 'supabase/chat-dashboard.js'),
  bundle: true,
  format: 'esm',
  target: 'esnext',
  charset: 'utf8',
  external: ['npm:*'],
  banner: {
    js: [
      '// FILE TỰ SINH từ supabase/functions/chat/ bằng: node scripts/build-chat-function.mjs',
      '// Dán toàn bộ vào Supabase Dashboard → Edge Functions → chat → index.ts. ĐỪNG sửa ở đây.',
    ].join('\n'),
  },
})
console.log('Đã tạo supabase/chat-dashboard.js')

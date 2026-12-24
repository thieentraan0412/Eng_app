// Edge Function "chat": cầu nối giữa mục Trợ lý và AI, giữ API key ngoài app.
// Triển khai: dán supabase/chat-dashboard.js (bản gộp, cách sinh ghi ở đầu file đó) lên Dashboard,
// hoặc npx supabase functions deploy chat --use-api nếu đã đăng nhập CLI.
// Secret cần có: GROQ_API_KEY, GEMINI_API_KEY (tùy chọn CHAT_PRIMARY_MODEL, CHAT_FALLBACK_MODEL).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { supabaseDb } from './db.ts'
import { handleChat } from './handler.ts'
import { buildProviders } from './provider.ts'

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined

const env = (name: string) => Deno.env.get(name)

// SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY do Supabase tự cung cấp
const client = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const deps = {
  db: supabaseDb(client),
  providers: buildProviders(env),
  fetch,
  timeouts: { first: 15_000, idle: 20_000 },
  retryDelay: 1500,
  waitUntil: (work: Promise<unknown>) => {
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work)
  },
  log: (entry: Record<string, unknown>) => console.log(JSON.stringify(entry)),
}

Deno.serve((req) => handleChat(req, deps))

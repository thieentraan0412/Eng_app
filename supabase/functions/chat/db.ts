// Đọc/ghi database bằng service_role (bỏ qua RLS), nên MỌI câu lệnh phải lọc theo user_id.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Practice } from './practice.ts'
import type { VocabItem } from './vocab.ts'

export interface MessageData {
  vocab?: VocabItem[]
  stopped?: boolean // người dùng bấm Dừng giữa chừng
  cut?: boolean // hết độ dài cho phép
  practice?: Practice // luyện viết câu: ở cả tin của người dùng lẫn câu trả lời
  study?: unknown // cả buổi Học từ vựng, do app soạn và đọc lại (src/services/vocabStudy.ts)
}

export interface MessageRow {
  id: string
  role: 'user' | 'assistant'
  content: string
  data: MessageData
  created_at: string
}

/** Một lần gọi AI, không kèm nội dung. Tên trường trùng cột của bảng ai_usage. */
export interface AiCallRow {
  provider: string
  model: string
  error: string | null
  tokens: number | null
  day_limit: number | null
  day_left: number | null
  retry_at: string | null
}

export interface ChatDb {
  userId(token: string): Promise<string | null>
  hasAccess(userId: string): Promise<boolean>
  /** Tạo cuộc trò chuyện nếu chưa có. false = id này thuộc về người khác. */
  ensureThread(id: string, userId: string, title: string): Promise<boolean>
  /** Lưu tin của người dùng; gửi lại cùng id thì bỏ qua, không tạo tin trùng. */
  saveUserMessage(id: string, threadId: string, userId: string, content: string, data: MessageData): Promise<void>
  /** Các tin gần nhất, cũ trước mới sau. */
  recentMessages(threadId: string, userId: string): Promise<MessageRow[]>
  saveAnswer(threadId: string, userId: string, content: string, data: MessageData): Promise<MessageRow>
  deleteMessage(id: string, userId: string): Promise<void>
  /** Ghi đè buổi học từ vựng: mỗi cuộc trò chuyện một dòng, id trùng id cuộc trò chuyện. */
  saveStudy(threadId: string, userId: string, title: string, study: unknown): Promise<void>
  /** Ghi một lần gọi AI để trang Thống kê tính lượt còn lại. */
  saveAiCall(row: AiCallRow): Promise<void>
  /** Ảnh đề Task 1 dạng data URL. null = không có ảnh này, hoặc ảnh của người khác. */
  chartImage(path: string, userId: string): Promise<string | null>
}

const COLUMNS = 'id, role, content, data, created_at'
const IMAGE_BUCKET = 'task1-images' // supabase/task1_images.sql: thư mục đầu của đường dẫn là id chủ ảnh

function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 32_768) out += String.fromCharCode(...bytes.subarray(i, i + 32_768))
  return btoa(out)
}

export function supabaseDb(client: SupabaseClient): ChatDb {
  const check = (error: { code?: string; message: string } | null) => {
    if (error) throw new Error(`db ${error.code ?? ''} ${error.message}`)
  }
  return {
    async userId(token) {
      const { data, error } = await client.auth.getUser(token)
      // Token sai/hết hạn là 4xx; lỗi máy chủ thì phải báo lỗi, không coi là chưa đăng nhập
      if (error && !(error.status && error.status >= 400 && error.status < 500)) throw error
      return data.user?.id ?? null
    },
    async hasAccess(userId) {
      const { data, error } = await client
        .from('chat_access').select('user_id').eq('user_id', userId).maybeSingle()
      check(error)
      return data !== null
    },
    async ensureThread(id, userId, title) {
      const created = await client
        .from('chat_threads')
        .upsert({ id, user_id: userId, title }, { onConflict: 'id', ignoreDuplicates: true })
      check(created.error)
      const { data, error } = await client
        .from('chat_threads').select('id').eq('id', id).eq('user_id', userId).maybeSingle()
      check(error)
      return data !== null
    },
    async saveUserMessage(id, threadId, userId, content, extra) {
      const { error } = await client.from('chat_messages').upsert(
        { id, thread_id: threadId, user_id: userId, role: 'user', content, data: extra },
        { onConflict: 'id', ignoreDuplicates: true },
      )
      check(error)
    },
    async recentMessages(threadId, userId) {
      const { data, error } = await client
        .from('chat_messages').select(COLUMNS)
        .eq('thread_id', threadId).eq('user_id', userId)
        .order('created_at', { ascending: false }).limit(20)
      check(error)
      return ((data ?? []) as MessageRow[]).reverse()
    },
    async saveAnswer(threadId, userId, content, extra) {
      const { data, error } = await client
        .from('chat_messages')
        .insert({ thread_id: threadId, user_id: userId, role: 'assistant', content, data: extra })
        .select(COLUMNS).single()
      check(error)
      const touched = await client
        .from('chat_threads').update({ updated_at: new Date().toISOString() })
        .eq('id', threadId).eq('user_id', userId)
      check(touched.error)
      return data as MessageRow
    },
    async deleteMessage(id, userId) {
      const { error } = await client.from('chat_messages').delete().eq('id', id).eq('user_id', userId)
      check(error)
    },
    async saveStudy(threadId, userId, title, study) {
      const old = await client
        .from('chat_messages').update({ data: { study } })
        .eq('id', threadId).eq('thread_id', threadId).eq('user_id', userId).select('id')
      check(old.error)
      if (!old.data?.length) {
        const { error } = await client.from('chat_messages').insert(
          { id: threadId, thread_id: threadId, user_id: userId, role: 'assistant', content: title, data: { study } },
        )
        check(error)
      }
      const touched = await client
        .from('chat_threads').update({ updated_at: new Date().toISOString() })
        .eq('id', threadId).eq('user_id', userId)
      check(touched.error)
    },
    async saveAiCall(row) {
      const { error } = await client.from('ai_usage').insert(row)
      check(error)
    },
    async chartImage(path, userId) {
      if (!path.startsWith(`${userId}/`) || path.split('/').includes('..')) return null
      const { data, error } = await client.storage.from(IMAGE_BUCKET).download(path)
      if (error || !data) return null
      return `data:${data.type || 'image/png'};base64,${toBase64(new Uint8Array(await data.arrayBuffer()))}`
    },
  }
}

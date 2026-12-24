// ============================================================
// Trợ lý (chatbot): đọc/đổi tên/xóa cuộc trò chuyện và gửi tin nhắn.
// App chỉ được ĐỌC tin nhắn; việc ghi do Edge Function "chat" làm
// (supabase/functions/chat/handler.ts mô tả đầy đủ cách hai bên nói chuyện).
// ============================================================
import { supabase } from './supabaseClient'

export interface VocabItem {
  word: string
  pos: string
  meaning: string
  example: string
}

// ---------- Luyện viết câu (khớp với supabase/functions/chat/practice.ts) ----------
export interface PracticeSeed {
  no: number
  pattern: string
  meaning: string
  example: string
  topic: string
  level: string
}
export interface PracticeTask extends PracticeSeed {
  vi: string // câu tiếng Việt cần viết sang tiếng Anh
  redo?: boolean // làm lại câu chưa đạt
}
export interface PracticeAnswer extends PracticeTask {
  answer: string
}
interface Note {
  text: string
  why: string
}
export interface PracticeResult extends PracticeAnswer {
  score: number
  passed: boolean
  comment: string
  fixes: { from: string; to: string; why: string }[]
  good: Note[]
  corrected: string
  better: string
  betterNotes: Note[]
}
export interface PracticeReview {
  kind: 'review'
  results: PracticeResult[]
  structures: { name: string; meaning: string; examples: string[] }[]
  tasks: PracticeTask[]
}
/** Gửi kèm tin nhắn: xin câu mới, hoặc nộp bài */
export type PracticeRequest =
  | ({ kind: 'new' } & PracticeSeed)
  | { kind: 'submit'; answers: PracticeAnswer[]; next: PracticeSeed }
/** Lưu cùng tin (data.practice), ở cả tin của người dùng lẫn câu trả lời */
export type Practice = PracticeRequest | { kind: 'task'; tasks: PracticeTask[] } | PracticeReview

export interface ChatThread {
  id: string
  title: string
  updated_at: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  data: { vocab?: VocabItem[]; stopped?: boolean; cut?: boolean; practice?: Practice }
  created_at: string
}

/** Số tin tối đa tải về khi mở một cuộc trò chuyện */
export const MESSAGE_PAGE = 200
export const MAX_MESSAGE = 2000

export class ChatError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/** Tài khoản đang đăng nhập có được dùng trợ lý không (bảng chat_access) */
export async function hasChatAccess(): Promise<boolean> {
  const { data, error } = await supabase.from('chat_access').select('user_id').limit(1)
  if (error) throw error
  return data.length > 0
}

export async function listThreads(): Promise<ChatThread[]> {
  const { data, error } = await supabase
    .from('chat_threads')
    .select('id, title, updated_at')
    .order('updated_at', { ascending: false })
  if (error) throw error
  return data as ChatThread[]
}

export async function listMessages(threadId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, role, content, data, created_at')
    .eq('thread_id', threadId)
    .order('created_at', { ascending: false })
    .limit(MESSAGE_PAGE)
  if (error) throw error
  return (data as ChatMessage[]).reverse()
}

export async function renameThread(id: string, title: string): Promise<void> {
  const { error } = await supabase.from('chat_threads').update({ title }).eq('id', id)
  if (error) throw error
}

export async function deleteThread(id: string): Promise<void> {
  const { error } = await supabase.from('chat_threads').delete().eq('id', id)
  if (error) throw error
}

/**
 * Gửi một tin và nhận câu trả lời chạy dần qua onText.
 * Gửi lại cùng threadId + messageId là "Thử lại": máy chủ không tạo tin trùng.
 * Lỗi: ném ChatError với mã do máy chủ trả về, hoặc 'network' / 'interrupted'.
 */
export async function sendMessage(
  input: { threadId: string; messageId: string; message: string; practice?: PracticeRequest },
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<ChatMessage> {
  const { data, error } = await supabase.functions.invoke('chat', { body: input, signal })
  if (error) {
    const res: unknown = (error as { context?: unknown }).context
    if (res instanceof Response) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      throw new ChatError(body?.error ?? 'server')
    }
    throw new ChatError('network')
  }
  const stream = (data as Response).body
  if (!stream) throw new ChatError('server')

  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let started = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split('\n\n')
      buffer = events.pop() ?? ''
      for (const raw of events) {
        if (!raw.startsWith('data: ')) continue
        const event = JSON.parse(raw.slice(6)) as
          | { type: 'delta'; text: string }
          | { type: 'done'; message: ChatMessage }
          | { type: 'error'; error: string }
        if (event.type === 'done') return event.message
        if (event.type === 'error') throw new ChatError(event.error)
        started = true
        onText(event.text)
      }
    }
  } catch (e) {
    if (e instanceof ChatError) throw e
    throw new ChatError(started ? 'interrupted' : 'network')
  }
  throw new ChatError('interrupted') // luồng đóng mà không có câu kết
}

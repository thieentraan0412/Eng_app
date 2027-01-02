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
  use?: string // pattern hoặc collocation của từ, chỉ có ở gợi ý luyện viết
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
/** Một cụm từ của câu tiếng Việt và cách nói tiếng Anh, chỉ hiện khi bấm Gợi ý */
export interface PracticeHint {
  vi: string
  word: string
  pos: string
  use?: string // pattern hoặc collocation của từ; không có: AI quên, hoặc câu ra từ bản cũ
}
export interface PracticeTask extends PracticeSeed {
  vi: string // câu tiếng Việt cần viết sang tiếng Anh
  hints?: PracticeHint[] // không có: câu ra từ bản cũ, hoặc AI quên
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
  nextOptional?: boolean // hàm chat bản này nhận lượt nộp không kèm câu mới (next rỗng); bản cũ không có
}
/** Gửi kèm tin nhắn: xin câu mới, hoặc nộp bài. Một câu thì gửi thẳng, không bọc mảng: hàm chat bản cũ chỉ hiểu dạng đó. */
export type PracticeRequest =
  | ({ kind: 'new' } & PracticeSeed)
  | { kind: 'new'; seeds: PracticeSeed[] }
  | { kind: 'submit'; answers: PracticeAnswer[]; next: PracticeSeed | PracticeSeed[] }
/** Lưu cùng tin (data.practice), ở cả tin của người dùng lẫn câu trả lời */
export type Practice = PracticeRequest | { kind: 'task'; tasks: PracticeTask[] } | PracticeReview

// ---------- Trợ lý ở trang Luyện Task (khớp với supabase/functions/chat/coach.ts) ----------
export interface CoachDirection {
  id: string
  name: string
  hint: string
}
export interface CoachRequest {
  kind: 'chart' | 'ideas' | 'plan' | 'line' | 'vocab' | 'next' | 'fix' | 'essay'
  task: 1 | 2
  prompt: string
  type?: string
  stance?: string
  data?: string
  bodies?: string[]
  lines?: { no: number; part: string; role: string; frame: string; guide: string; idea?: string }[]
  directions?: CoachDirection[]
  phrases?: string[]
  essay?: string
  text?: string
  no?: number
  image?: string
}
export interface CoachIdea {
  id: string
  body: number // hợp với thân bài 1 hay 2; 0 = không gắn với thân bài nào
  why: string
  points: { vi: string; en: string }[]
  chain: string
}
export interface CoachOption {
  en: string
  vi: string
  use: string
}
export interface CoachWord {
  word: string
  pos: string
  meaning: string
  use: string
  example: string
  vi: string
}
export interface CoachParagraph {
  part: string
  en: string
  vi: string
}
export interface CoachFix {
  comment: string
  fixes: { from: string; to: string; why: string }[]
  corrected: string // rỗng nếu đoạn không có lỗi
  better: string
  notes: Note[]
}
export type CoachReply =
  | { kind: 'chart'; question: string; data: string }
  | { kind: 'ideas'; ideas: CoachIdea[] }
  | { kind: 'plan'; ideas: Record<string, string> }
  | { kind: 'line'; options: CoachOption[] }
  | { kind: 'next'; no: number; options: CoachOption[] }
  | { kind: 'vocab'; words: CoachWord[] }
  | ({ kind: 'fix' } & CoachFix)
  | { kind: 'essay'; paragraphs: CoachParagraph[] }

export interface ChatThread {
  id: string
  title: string
  updated_at: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  data: { vocab?: VocabItem[]; stopped?: boolean; cut?: boolean; practice?: Practice; study?: unknown } // study: xem vocabStudy.ts
  created_at: string
}

/** Một lần gọi AI (bảng ai_usage, do Edge Function ghi, không kèm nội dung chat) */
export interface AiCall {
  created_at: string
  provider: string
  model: string
  error: string | null
  tokens: number | null
  day_limit: number | null // lượt/ngày do AI báo
  day_left: number | null // lượt còn lại ngay sau lần gọi này
  retry_at: string | null // bị từ chối vì hết hạn mức: lúc gọi lại được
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

// ---------- Chủ đề và pattern đã đổi ở màn Quản lý của Trợ lý (services/practiceLibrary.ts) ----------
// Cột chưa có (chưa chạy supabase/practice_library.sql) thì ném lỗi, phía gọi báo cách bật.
export async function loadPracticeEdits(): Promise<unknown> {
  const { data, error } = await supabase.from('settings').select('practice_library').maybeSingle()
  if (error) throw error
  return data?.practice_library ?? null
}

export async function savePracticeEdits(userId: string, edits: unknown): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .upsert({ user_id: userId, practice_library: edits }, { onConflict: 'user_id' })
  if (error) throw error
}

/** Các lần gọi AI trong 2 ngày qua, mới trước cũ sau; lâu không dùng thì chỉ lần cuối cùng */
export async function listAiCalls(): Promise<AiCall[]> {
  const newest = () =>
    supabase
      .from('ai_usage')
      .select('created_at, provider, model, error, tokens, day_limit, day_left, retry_at')
      .order('created_at', { ascending: false })
  const recent = await newest().gte('created_at', new Date(Date.now() - 2 * 86_400_000).toISOString())
  if (recent.error) throw recent.error
  if (recent.data.length) return recent.data
  const last = await newest().limit(1)
  if (last.error) throw last.error
  return last.data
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

/** Mã lỗi của Edge Function: do máy chủ trả về, không tới được máy chủ thì là 'network' */
async function invokeError(error: unknown): Promise<ChatError> {
  const res = (error as { context?: unknown }).context
  if (!(res instanceof Response)) return new ChatError('network')
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  return new ChatError(body?.error ?? 'server')
}

/** Lưu (ghi đè) một buổi học từ vựng thành cuộc trò chuyện */
export async function saveStudy(userId: string, threadId: string, title: string, study: unknown): Promise<void> {
  // Vừa đổi tài khoản: đừng ghi buổi học của người trước vào tài khoản mới
  const { data } = await supabase.auth.getSession()
  if (data.session?.user.id !== userId) throw new ChatError('unauthorized')
  const { error } = await supabase.functions.invoke('chat', { body: { threadId, title, study } })
  if (error) throw await invokeError(error)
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
  if (error) throw await invokeError(error)
  return readReply(data, (event) => {
    if (event.type === 'delta') onText(event.text)
    else return event.message
  })
}

/** Một việc của trợ lý ở trang Luyện Task. Máy chủ không lưu gì, bấm Dừng thì bỏ luôn. */
export async function askCoach(coach: CoachRequest, signal: AbortSignal): Promise<CoachReply> {
  const { data, error } = await supabase.functions.invoke('chat', { body: { coach }, signal })
  if (error) {
    const e = await invokeError(error)
    // Hàm chat bản cũ không biết "coach", coi như tin nhắn thiếu dữ liệu
    throw e.code === 'bad_request' ? new ChatError('outdated') : e
  }
  return readReply(data, (event) => (event.type === 'done' ? event.coach : undefined))
}

type ReplyEvent = { type: 'delta'; text: string } | { type: 'done'; message?: ChatMessage; coach?: CoachReply }

/** Đọc các sự kiện của hàm chat tới khi onEvent trả về kết quả */
async function readReply<T>(data: unknown, onEvent: (event: ReplyEvent) => T | undefined): Promise<T> {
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
        const event = JSON.parse(raw.slice(6)) as ReplyEvent | { type: 'error'; error: string }
        if (event.type === 'error') throw new ChatError(event.error)
        const result = onEvent(event)
        if (result !== undefined) return result
        started = true
      }
    }
  } catch (e) {
    if (e instanceof ChatError) throw e
    throw new ChatError(started ? 'interrupted' : 'network')
  }
  throw new ChatError('interrupted') // luồng đóng mà không có câu kết
}

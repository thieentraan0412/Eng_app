// ============================================================
// Trạng thái của mục Trợ lý, nằm ngoài component để chuyển sang trang khác
// rồi quay lại vẫn thấy câu trả lời đang chạy, tin gõ dở và cuộc trò chuyện
// đang mở. Mỗi lúc chỉ gửi một tin.
// ============================================================
import { useSyncExternalStore } from 'react'
import {
  ChatError,
  deleteThread,
  listMessages,
  listThreads,
  renameThread,
  sendMessage,
  type ChatMessage,
  type ChatThread,
  type PracticeRequest,
} from './cloud/chatCloud'
import { loadDrafts, saveDrafts, studyKey, type Drafts } from './chatDrafts'
import { answerKey, practiceView, tasksOf } from './chatPractice'

export interface FailedReply {
  code: string
  partial: string // phần đã hiện trước khi đứt
}

interface ChatState {
  userId: string | null
  threads: ChatThread[] | null // null = đang tải lần đầu
  threadsError: unknown
  activeId: string | null // null = cuộc trò chuyện mới, chưa gửi tin nào
  messages: Record<string, ChatMessage[]>
  loadingId: string | null
  messagesError: unknown
  pending: { threadId: string; messageId: string; text: string } | null
  failed: Record<string, FailedReply> // theo id tin của người dùng
  drafts: Drafts // chữ đang gõ dở, cũng được giữ trên máy (chatDrafts)
  savedWords: Record<string, true> // từ đã lưu vào bộ từ, theo khóa trong VocabCards
}

const empty = (userId: string | null): ChatState => ({
  userId,
  threads: null,
  threadsError: null,
  activeId: null,
  messages: {},
  loadingId: null,
  messagesError: null,
  pending: null,
  failed: {},
  drafts: userId ? loadDrafts(userId) : {},
  savedWords: {},
})

let state = empty(null)
let abort: AbortController | null = null
const listeners = new Set<() => void>()

function set(patch: Partial<ChatState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function useChat(): ChatState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => state,
  )
}

/** Khóa của tin gõ dở: theo cuộc trò chuyện, '' cho cuộc trò chuyện mới */
export const draftKey = (threadId: string | null) => threadId ?? ''

const without = <T>(map: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...map }
  delete next[key]
  return next
}

function setDrafts(patch: Drafts) {
  if (state.userId) saveDrafts(state.userId, patch)
  set({ drafts: { ...state.drafts, ...patch } })
}

/** Các câu đang viết dở của mọi bài trong một cuộc trò chuyện, đổi thành trống. Câu mới có thể hiện ở tin khác tin đã ra nó */
function noAnswers(threadId: string): Drafts {
  const messages = state.messages[threadId] ?? []
  const { shown } = practiceView(messages)
  return Object.fromEntries(
    messages.flatMap((m) => [...tasksOf(m), ...(shown.get(m.id) ?? [])].map((t) => [answerKey(m.id, t.no), ''])))
}

const titleOf = (text: string) => [...text.replace(/\s+/g, ' ')].slice(0, 60).join('')

export const chat = {
  /** Gọi khi mở trang. Đổi tài khoản thì xóa sạch dữ liệu của tài khoản trước. */
  open(userId: string) {
    if (state.userId !== userId) {
      abort?.abort()
      set(empty(userId))
    }
    void chat.refreshThreads()
    if (state.activeId) void chat.loadMessages(state.activeId)
  },

  async refreshThreads() {
    const owner = state.userId
    set({ threadsError: null })
    try {
      const remote = await listThreads()
      if (state.userId !== owner) return
      // Cuộc trò chuyện vừa tạo có thể chưa tới máy chủ (mất mạng, đang gửi): giữ lại
      const ids = new Set(remote.map((t) => t.id))
      const local = (state.threads ?? []).filter((t) => {
        if (ids.has(t.id)) return false
        const last = state.messages[t.id]?.at(-1)
        return state.pending?.threadId === t.id || Boolean(last && state.failed[last.id])
      })
      set({ threads: [...local, ...remote] })
    } catch (e) {
      if (state.userId === owner) set({ threadsError: e })
    }
  },

  async loadMessages(threadId: string) {
    const last = state.messages[threadId]?.at(-1)
    // Đang trả lời hoặc có tin chưa gửi được: bản trên máy mới hơn bản máy chủ
    if (state.pending?.threadId === threadId || (last && state.failed[last.id])) return
    const owner = state.userId
    set({ loadingId: threadId, messagesError: null })
    try {
      const rows = await listMessages(threadId)
      // Trong lúc tải, người dùng có thể đã gửi tin mới hoặc xóa cuộc trò chuyện này
      const stale =
        state.userId !== owner ||
        state.pending?.threadId === threadId ||
        state.messages[threadId]?.at(-1) !== last
      if (!stale) set({ messages: { ...state.messages, [threadId]: rows } })
    } catch (e) {
      if (state.userId === owner && state.activeId === threadId) set({ messagesError: e })
    } finally {
      if (state.loadingId === threadId) set({ loadingId: null })
    }
  },

  select(threadId: string | null) {
    set({ activeId: threadId, messagesError: null })
    if (threadId) void chat.loadMessages(threadId)
  },

  setDraft(text: string) {
    setDrafts({ [draftKey(state.activeId)]: text })
  },

  /** Câu đang viết dở trong phiếu luyện viết */
  setAnswer(key: string, text: string) {
    setDrafts({ [key]: text })
  },

  send(text: string, practice?: PracticeRequest) {
    const content = text.trim()
    if (!content || state.pending) return
    const now = new Date().toISOString()
    const threadId = state.activeId ?? crypto.randomUUID()
    const message: ChatMessage = {
      id: crypto.randomUUID(), role: 'user', content, data: practice ? { practice } : {}, created_at: now,
    }
    const known = state.threads?.find((t) => t.id === threadId)
    // Luyện viết có ô nhập riêng, không động tới tin đang gõ dở
    if (!practice) setDrafts({ [draftKey(state.activeId)]: '' })
    set({
      activeId: threadId,
      threads: [
        { id: threadId, title: known?.title ?? titleOf(content), updated_at: now },
        ...(state.threads ?? []).filter((t) => t.id !== threadId),
      ],
      messages: { ...state.messages, [threadId]: [...(state.messages[threadId] ?? []), message] },
    })
    void run(threadId, message)
  },

  /** Trả lời lại tin cuối của người dùng (bị lỗi, bị dừng, hoặc chưa có câu trả lời) */
  retry() {
    const threadId = state.activeId
    if (!threadId || state.pending) return
    const list = state.messages[threadId] ?? []
    const at = list.map((m) => m.role).lastIndexOf('user')
    if (at < 0) return
    set({ messages: { ...state.messages, [threadId]: list.slice(0, at + 1) } })
    void run(threadId, list[at])
  },

  stop() {
    abort?.abort()
  },

  async rename(threadId: string, title: string) {
    await renameThread(threadId, title)
    set({ threads: (state.threads ?? []).map((t) => (t.id === threadId ? { ...t, title } : t)) })
  },

  async remove(threadId: string) {
    if (state.pending?.threadId === threadId) abort?.abort()
    await deleteThread(threadId)
    setDrafts({ ...noAnswers(threadId), [draftKey(threadId)]: '', [studyKey(threadId)]: '' })
    set({
      threads: (state.threads ?? []).filter((t) => t.id !== threadId),
      messages: without(state.messages, threadId),
      activeId: state.activeId === threadId ? null : state.activeId,
    })
  },

  markSaved(key: string) {
    set({ savedWords: { ...state.savedWords, [key]: true } })
  },
}

async function run(threadId: string, message: ChatMessage) {
  const owner = state.userId
  const ctrl = new AbortController()
  abort = ctrl
  let text = ''
  set({
    pending: { threadId, messageId: message.id, text: '' },
    failed: without(state.failed, message.id),
  })
  const append = (reply: ChatMessage) => {
    const list = state.messages[threadId]
    if (list) set({ messages: { ...state.messages, [threadId]: [...list, reply] } })
  }
  let conflict = false
  const asked = message.data.practice
  const practice = asked?.kind === 'new' || asked?.kind === 'submit' ? asked : undefined
  try {
    const reply = await sendMessage(
      { threadId, messageId: message.id, message: message.content, practice },
      (part) => {
        if (ctrl.signal.aborted) return
        text += part
        set({ pending: { threadId, messageId: message.id, text } })
      },
      ctrl.signal,
    )
    // Hàm chat bản cũ không biết phần luyện viết nên trả lời như tin thường
    if (practice && !reply.data.practice) throw new ChatError('outdated')
    if (state.userId === owner) {
      // Có lời chấm rồi mới bỏ các câu đã viết: nộp hỏng mà tắt app thì mở lại vẫn còn bài
      if (practice) setDrafts(noAnswers(threadId))
      append(reply)
    }
  } catch (e) {
    if (state.userId !== owner) return // đã đổi tài khoản, trạng thái mới không liên quan
    let code = e instanceof ChatError ? e.code : 'server'
    if (code === 'bad_request' && practice) code = 'outdated' // hàm bản cũ từ chối kiểu bài này
    if (ctrl.signal.aborted) {
      // Máy chủ cũng giữ phần này lại với dấu "đã dừng"
      if (text.trim()) {
        append({
          id: crypto.randomUUID(), role: 'assistant', content: text.trim(),
          data: { stopped: true }, created_at: new Date().toISOString(),
        })
      }
    } else if (code === 'conflict') {
      conflict = true // máy khác đã nhắn tiếp ở đây: lấy bản mới nhất
    } else {
      set({ failed: { ...state.failed, [message.id]: { code, partial: text } } })
    }
  } finally {
    if (abort === ctrl) {
      abort = null
      if (state.userId === owner) set({ pending: null })
    }
  }
  if (conflict) void chat.loadMessages(threadId)
}

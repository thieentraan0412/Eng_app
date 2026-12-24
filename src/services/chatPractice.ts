// Luyện viết câu trong mục Trợ lý: chọn pattern + chủ đề cho câu mới, và biết
// bài nào đang chờ nộp. AI đặt câu và chấm (supabase/functions/chat/practice.ts).
import { PATTERN_GROUPS, type PatternItem, type PatternLevel } from '../data/task2Patterns'
import type { ChatMessage, PracticeAnswer, PracticeSeed, PracticeTask } from './cloud/chatCloud'

export const TOPICS = [
  'Giáo dục', 'Môi trường', 'Công nghệ', 'Sức khỏe', 'Việc làm', 'Giao thông và đô thị',
  'Gia đình và trẻ em', 'Tội phạm và luật pháp', 'Truyền thông và quảng cáo', 'Du lịch và văn hóa',
  'Kinh tế và tiêu dùng', 'Chính phủ và xã hội',
]

export const LEVELS: { id: PatternLevel; label: string }[] = [
  { id: 'basic', label: 'Cơ bản' },
  { id: 'mid', label: 'Trung cấp' },
  { id: 'adv', label: 'Nâng cao' },
]

/** Chuỗi rỗng = lấy ngẫu nhiên */
export interface PracticeSetup {
  topic: string
  group: string
  level: string
}

const KEY = 'chat_practice_setup'

export function loadSetup(): PracticeSetup {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PracticeSetup>
    return {
      topic: TOPICS.includes(s.topic ?? '') ? s.topic! : '',
      group: PATTERN_GROUPS.some((g) => g.id === s.group) ? s.group! : '',
      level: LEVELS.some((l) => l.id === s.level) ? s.level! : '',
    }
  } catch {
    return { topic: '', group: '', level: '' }
  }
}

export const saveSetup = (s: PracticeSetup) => localStorage.setItem(KEY, JSON.stringify(s))

export function patternsFor(s: PracticeSetup): PatternItem[] {
  return PATTERN_GROUPS.filter((g) => !s.group || g.id === s.group)
    .flatMap((g) => g.items)
    .filter((i) => !s.level || i.level === s.level)
}

/** Số lần đã luyện từng giá trị trong cuộc trò chuyện này; ưu tiên cái ít gặp nhất */
function leastUsed<T>(items: T[], name: (x: T) => string, used: string[]): T {
  const times = (x: T) => used.filter((u) => u === name(x)).length
  const min = Math.min(...items.map(times))
  const pool = items.filter((x) => times(x) === min)
  return pool[Math.floor(Math.random() * pool.length)]
}

/**
 * Đề bài trong câu trả lời của trợ lý. Tin của bản đầu tiên lưu một câu duy nhất
 * dạng {kind: 'new', pattern, …, vi} nên phải đổi sang dạng hiện nay.
 */
export function tasksOf(m: ChatMessage): PracticeTask[] {
  const p = m.data.practice
  if (m.role !== 'assistant' || !p) return []
  if (p.kind === 'task' || p.kind === 'review') return p.tasks
  const old = p as Partial<PracticeTask>
  return p.kind === 'new' && old.vi ? [{ ...p, no: p.no ?? 1, level: p.level ?? '', vi: old.vi }] : []
}

/** null = không có pattern nào hợp lựa chọn */
export function nextSeed(setup: PracticeSetup, messages: ChatMessage[]): PracticeSeed | null {
  const done = messages.flatMap(tasksOf)
  const fresh = done.filter((t) => !t.redo)
  const pool = patternsFor(setup)
  if (!pool.length) return null
  const item = leastUsed(pool, (i) => i.pattern, fresh.map((t) => t.pattern))
  const topic = setup.topic || leastUsed(TOPICS, (t) => t, fresh.map((t) => t.topic))
  return {
    no: Math.max(0, ...done.map((t) => t.no)) + 1,
    pattern: item.pattern, meaning: item.vi, example: item.ex, topic,
    level: LEVELS.find((l) => l.id === item.level)?.label ?? '',
  }
}

export const newSentenceText = (s: PracticeSeed) => `Câu mới · ${s.topic} · ${s.pattern}`
export const submitText = (answers: PracticeAnswer[]) => answers.map((a) => `Câu ${a.no}: ${a.answer}`).join('\n')

/** Id của tin có bài đang chờ nộp: bài mới nhất, và chưa nộp lần nào */
export function openTaskId(messages: ChatMessage[]): string | null {
  for (const m of [...messages].reverse()) {
    if (tasksOf(m).length) return m.id
    if (m.role === 'user' && m.data.practice) return null // đã nộp, hoặc đang xin câu mới
  }
  return null
}

/** Khóa lưu câu đang viết dở trong chatStore.drafts */
export const answerKey = (messageId: string, no: number) => `task:${messageId}:${no}`

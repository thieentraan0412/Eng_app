// Trợ lý AI của Luyện Task 1, Task 2: lấy khung bài, hướng phát triển và cụm từ trong phần Tài liệu, soạn thành yêu cầu
// gửi hàm chat (supabase/functions/chat/coach.ts). Kết quả AI lưu trong bài (trường "ai") nên mở lại không tốn lượt gọi.
import { DIRECTIONS } from '../data/task2MindMap'
import { DIRECTION_GUIDES } from '../data/task2DirectionGuides'
import { segsToText, type Outline, type Tone } from '../data/task2Outlines'
import type { T1Type } from '../data/task1Outlines'
import { VOCAB_TOPICS } from '../data/topicVocab'
import type { CoachDirection, CoachIdea, CoachOption, CoachParagraph, CoachWord } from './cloud/chatCloud'

// ------------------------------------------------------------------ Khung bài theo tài liệu
export interface FrameLine {
  no: number
  part: string
  tone: Tone | 'm'
  role: string
  /** Câu khung; câu Expand / Example thì là các mẫu mở câu. */
  frame: string
  guide: string
  /** Mẫu theo tình huống số liệu (Task 1): chỉ gửi AI, người học xem trong Tài liệu. */
  cases?: string
}

/** Khung 13 câu: câu 1–2 mở bài, 3–7 thân bài 1, 8–12 thân bài 2, 13 kết bài. */
export function task2Frame(o: Outline, stance?: string): FrameLine[] {
  const parts: [last: number, name: string, tone: Tone | 'm'][] = [
    [2, 'Mở bài', 'm'],
    [7, `Thân bài 1: ${o.bodyNames[0]}`, o.threads[0]],
    [12, `Thân bài 2: ${o.bodyNames[1]}`, o.threads[1]],
    [Infinity, 'Kết bài', 'm'],
  ]
  return o.lines.map((l) => {
    const [, part, tone] = parts.find(([last]) => l.no <= last)!
    return {
      no: l.no,
      part,
      tone,
      role: l.role,
      frame: l.minor && l.patterns ? l.patterns.join(' / ') : segsToText(l.text, stance),
      guide: [l.guide, l.hint].filter(Boolean).join(' '),
    }
  })
}

export function task1Frame(t: T1Type): FrameLine[] {
  return t.parts.flatMap((p) =>
    p.lines.map((l) => ({
      no: l.no,
      part: p.title,
      tone: p.tone,
      role: l.role,
      frame: segsToText(l.text),
      guide: l.guide,
      cases: l.cases?.map((c) => `${c.when}: ${c.en}`).join(' / '),
    })),
  )
}

// ------------------------------------------------------------------ Hướng phát triển
/** 12 hướng trong tài liệu, kèm câu hỏi chính và vài ý triển khai để AI chọn cho đúng. */
export const TASK2_DIRECTIONS: CoachDirection[] = DIRECTIONS.flatMap((d) => {
  const g = DIRECTION_GUIDES[d.id]
  return g ? [{ id: d.id, name: g.name.vi, hint: `${g.question.vi} ${g.ideas.slice(0, 3).map((i) => i.vi).join(' ')}` }] : []
})

/** Task 1 không có 12 hướng: mỗi phần sau mở bài là một mục cần biết viết gì. */
export const task1Directions = (t: T1Type): CoachDirection[] =>
  t.parts.slice(1).map((p, i) => ({ id: i === 0 ? 'overview' : `body${i}`, name: p.title, hint: p.lines.map((l) => l.guide).join(' ') }))

// ------------------------------------------------------------------ Cụm từ trong tài liệu
const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/^to /, '').trim()
const KNOWN = new Set(VOCAB_TOPICS.flatMap((t) => [...t.basic, ...t.mid].map(([en]) => norm(en))))
/** Cụm này có trong 20 chủ đề của tài liệu không. */
export const inTopicVocab = (phrase: string) => KNOWN.has(norm(phrase))

export const topicPhrases = (id: string): string[] => {
  const t = VOCAB_TOPICS.find((x) => x.id === id)
  return t ? [...t.mid, ...t.basic].map(([en]) => en) : []
}

// Chữ có ở hầu hết các đề nên không nói lên chủ đề
const COMMON = new Set(
  ('some many more most people person think believe argue others should would could must that this these those with from have been will their there they them what which when where while than into about over other only also such very much your give opinion view views discuss both extent agree disagree advantages disadvantages ' +
    'outweigh benefits drawbacks causes cause reason reasons problem problems solution solutions solve measures taken positive negative development country countries world nowadays today years year number increasing increasingly become becoming important way ways good better best take make made making need needs using used part time life live living having being order like same different graph chart table shows show shown illustrates below percentage proportion between information compare comparisons summarise selecting reporting main features relevant').split(' '),
)
const stems = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.slice(0, 5)))
const TOPIC_STEMS = VOCAB_TOPICS.map((t) => ({
  id: t.id,
  name: stems(t.name),
  all: stems([...t.basic, ...t.mid].map(([en]) => en).join(' ')),
}))

/** Đoán chủ đề của đề theo chữ trùng với tài liệu. null = không đoán được, người học tự chọn. */
export function guessTopic(prompt: string): string | null {
  const words = [...stems(prompt)]
  const scored = TOPIC_STEMS.map((t) => ({ id: t.id, score: words.reduce((n, w) => n + (t.name.has(w) ? 3 : t.all.has(w) ? 1 : 0), 0) }))
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a))
  return best.score > 0 ? best.id : null
}

// ------------------------------------------------------------------ Kết quả AI lưu trong bài
export interface CoachMemo {
  /** Đề lúc AI gợi ý: đề đổi thì báo các gợi ý đã cũ. */
  prompt?: string
  /** Khung lúc AI gợi ý (dạng đề + quan điểm): đổi khung thì ý và câu mẫu không còn khớp. */
  frame?: string
  stance?: string
  /** Task 1: số liệu đọc từ ảnh hoặc tự nhập. */
  data?: string
  /** Ảnh mà số liệu được đọc ra: thay ảnh khác thì nhắc đọc lại. */
  dataOf?: string
  /** Chủ đề từ vựng đang chọn, chỉ đúng với đề topicOf; đề khác thì đoán lại. */
  topic?: string
  topicOf?: string
  ideas?: CoachIdea[]
  /** Hướng đã chọn để lên ý cho khung. */
  picked?: string[]
  plan?: Record<string, string>
  samples?: Record<string, CoachOption[]>
  words?: (CoachWord & { saved?: boolean })[]
  essay?: CoachParagraph[]
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** Trường "ai" đọc từ cloud: sai dạng ở mục nào thì bỏ riêng mục đó. */
export function asMemo(raw: unknown): CoachMemo {
  if (!isObj(raw)) return {}
  const m: CoachMemo = {}
  for (const k of ['prompt', 'frame', 'stance', 'data', 'dataOf', 'topic', 'topicOf'] as const) if (typeof raw[k] === 'string') m[k] = raw[k]
  for (const k of ['ideas', 'picked', 'words', 'essay'] as const) if (Array.isArray(raw[k])) m[k] = raw[k] as never
  for (const k of ['plan', 'samples'] as const) if (isObj(raw[k])) m[k] = raw[k] as never
  return m
}

// ------------------------------------------------------------------ Ghi vào trang giấy
/** Thay đoạn [from, to) của ô viết qua lệnh soạn thảo để Ctrl+Z hoàn tác được. */
function write(el: HTMLTextAreaElement, from: number, to: number, text: string) {
  el.focus()
  el.setSelectionRange(from, to)
  document.execCommand('insertText', false, text)
}

/** Chèn vào chỗ con trỏ, tự thêm dấu cách; newPart = câu mở đầu một đoạn mới. */
export function insertAtCaret(el: HTMLTextAreaElement, text: string, newPart = false) {
  const at = el.selectionEnd
  const before = el.value.slice(0, at)
  const after = el.value.slice(at)
  const lead = !before.trim() ? '' : newPart ? '\n\n'.slice(/\n*$/.exec(before)![0].length) : /\s$/.test(before) ? '' : ' '
  write(el, at, at, lead + text + (/^[^\s.,;:!?)]/.test(after) ? ' ' : ''))
}

/** Thay một đoạn đang có trong bài. false = đoạn đó không còn nguyên văn. */
export function replaceInText(el: HTMLTextAreaElement, from: string, to: string): boolean {
  const at = el.value.indexOf(from)
  if (at < 0) return false
  write(el, at, at + from.length, to)
  return true
}

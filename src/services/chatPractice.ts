// Luyện viết câu trong mục Trợ lý: chọn pattern + chủ đề cho câu mới, và biết
// bài nào đang chờ nộp. AI đặt câu và chấm (supabase/functions/chat/practice.ts).
import type { PatternLevel } from '../data/task2Patterns'
import type { ChatMessage, PracticeAnswer, PracticeHint, PracticeRequest, PracticeSeed, PracticeTask } from './cloud/chatCloud'
import type { Library, Pattern } from './practiceLibrary'

export const LEVELS: { id: PatternLevel; label: string }[] = [
  { id: 'basic', label: 'Cơ bản' },
  { id: 'mid', label: 'Trung cấp' },
  { id: 'adv', label: 'Nâng cao' },
]

/** Số câu mỗi lượt để chọn; nhiều nhất phải khớp với MAX_TASKS trong supabase/functions/chat/practice.ts */
export const COUNTS = [1, 2, 3, 4, 5, 10, 15, 20]

/** Rỗng = lấy ngẫu nhiên trong tất cả */
export interface PracticeSetup {
  topics: string[] // id chứ không phải tên, để đổi tên chủ đề ở màn Quản lý không làm mất lựa chọn
  groups: string[]
  levels: string[]
  count: number // số câu mỗi lượt
}

const KEY = 'chat_practice_setup'
const ANY: PracticeSetup = { topics: [], groups: [], levels: [], count: 1 }

/** Lựa chọn lần trước; phần không còn trong danh sách thì về ngẫu nhiên */
export function loadSetup(lib: Library): PracticeSetup {
  try {
    return fitSetup(lib, JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PracticeSetup>)
  } catch {
    return ANY
  }
}

/** `topic`, `group`, `level`: lựa chọn lưu từ hồi mỗi ô chỉ chọn được một. Chủ đề lưu từ bản trước là tên, nên nhận cả tên */
export function fitSetup(
  lib: Library,
  s: Partial<PracticeSetup> & { topic?: string; group?: string; level?: string },
): PracticeSetup {
  const keep = (all: string[], picked: (string | undefined)[]) => all.filter((x) => picked.includes(x))
  const topics = s.topics ?? [s.topic]
  return {
    topics: lib.topics.filter((t) => topics.includes(t.id) || topics.includes(t.name)).map((t) => t.id),
    groups: keep(lib.groups.map((g) => g.id), s.groups ?? [s.group]),
    levels: keep(LEVELS.map((l) => l.id), s.levels ?? [s.level]),
    count: COUNTS.includes(s.count!) ? s.count! : 1,
  }
}

export const saveSetup = (s: PracticeSetup) => localStorage.setItem(KEY, JSON.stringify(s))

export function patternsFor(lib: Library, s: PracticeSetup): Pattern[] {
  const ok = (picked: string[], x: string) => !picked.length || picked.includes(x)
  return lib.patterns.filter((p) => ok(s.groups, p.group) && ok(s.levels, p.level))
}

/** Mục có điểm thấp nhất; nhiều mục bằng điểm thì lấy ngẫu nhiên */
function lowest<T>(items: T[], score: (x: T) => number): T {
  const min = Math.min(...items.map(score))
  const pool = items.filter((x) => score(x) === min)
  return pool[Math.floor(Math.random() * pool.length)]
}

/** Hàm chat bản cũ có lúc dồn mấy gợi ý vào một (vi: "a = b (n), c"): tách ra từng cụm */
function splitHint(h: PracticeHint): PracticeHint[] {
  if (!/[=→]/.test(h.vi)) return [h]
  const parts = `${h.vi} = ${h.word} (${h.pos})`.split(/,(?=[^,]*[=→])/)
  if (h.vi.length >= 80) parts.pop() // vi bị cắt ở 80 chữ: cặp cuối ghép nhầm
  return parts.flatMap((x) => {
    const m = x.match(/^\s*([^=→]+?)\s*[=→]\s*([^(=→]+?)\s*(?:\(([^)]*)\))?\s*$/)
    return m ? [{ vi: m[1], word: m[2], pos: m[3] ?? '' }] : []
  })
}
const fixHints = (t: PracticeTask): PracticeTask => (t.hints ? { ...t, hints: t.hints.flatMap(splitHint) } : t)

/**
 * Đề bài trong câu trả lời của trợ lý. Tin của bản đầu tiên lưu một câu duy nhất
 * dạng {kind: 'new', pattern, …, vi} nên phải đổi sang dạng hiện nay.
 */
export function tasksOf(m: ChatMessage): PracticeTask[] {
  const p = m.data.practice
  if (m.role !== 'assistant' || !p) return []
  if (p.kind === 'task' || p.kind === 'review') return p.tasks.map(fixHints)
  if (p.kind !== 'new' || 'seeds' in p) return []
  const { vi } = p as Partial<PracticeTask>
  return vi ? [{ ...p, no: p.no ?? 1, level: p.level ?? '', vi }] : []
}

const nextNo = (messages: ChatMessage[]) => Math.max(0, ...messages.flatMap(tasksOf).map((t) => t.no)) + 1

/** Các câu cho lượt tới, đủ setup.count câu. Rỗng = không có pattern nào hợp lựa chọn, hoặc không còn chủ đề nào */
export function nextSeeds(lib: Library, setup: PracticeSetup, messages: ChatMessage[]): PracticeSeed[] {
  const pool = patternsFor(lib, setup)
  const chosen = lib.topics.filter((t) => setup.topics.includes(t.id))
  const topics = chosen.length ? chosen : lib.topics
  if (!pool.length || !topics.length) return []
  // Tính cả câu vừa chọn, để các câu trong một lượt cũng khác pattern và chủ đề nhau.
  // Câu được soạn lại cùng số (hàm chat bản cũ, xem nextFor) chỉ tính một lần
  const used: { pattern: string; topic: string }[] = [
    ...new Map(messages.flatMap(tasksOf).filter((t) => !t.redo).map((t) => [t.no, t])).values(),
  ]
  const first = nextNo(messages)
  return Array.from({ length: setup.count }, (_, i) => {
    const item = lowest(pool, (p) => used.filter((u) => u.pattern === p.pattern).length)
    // Lâu gặp nhất chứ không phải ít gặp nhất: vừa thêm một chủ đề vào lựa chọn thì các chủ đề
    // vẫn xen kẽ nhau, không dồn hết vào chủ đề mới
    const topic = lowest(topics, (t) => used.map((u) => u.topic).lastIndexOf(t.name))
    const seed = {
      no: first + i,
      pattern: item.pattern, meaning: item.meaning, example: item.example,
      topic: topic.name,
      level: LEVELS.find((l) => l.id === item.level)?.label ?? '',
    }
    used.push(seed)
    return seed
  })
}

/** Số câu mỗi lượt đã chọn trong chính cuộc trò chuyện này: lần xin câu mới gần nhất. null = không còn thấy tin đó */
function countOf(messages: ChatMessage[]): number | null {
  const asked = messages.flatMap((m) => (m.role === 'user' && m.data.practice ? [m.data.practice] : []))
  const start = asked.filter((p) => p.kind === 'new').at(-1)
  if (start) return 'seeds' in start ? start.seeds.length : 1
  // Cuộc trò chuyện quá dài, tin đầu chưa tải: theo lần nộp gần nhất có xin câu mới
  const counts = asked.flatMap((p) => (p.kind === 'submit' ? [[p.next].flat().length] : [])).filter(Boolean)
  return counts.at(-1) ?? null
}

/**
 * Câu ra tiếp khi nộp bài, đủ số câu đã chọn lúc bắt đầu. Lựa chọn cũ có thể không còn pattern nào (vừa ẩn bớt ở màn
 * Quản lý): lấy rộng ra, hết sạch thì ra lại pattern đang làm, để bài vẫn nộp được.
 */
export function seedsAfter(lib: Library, tasks: PracticeTask[], messages: ChatMessage[]): PracticeSeed[] {
  const { pattern, meaning, example, topic, level } = tasks[tasks.length - 1]
  const saved = loadSetup(lib)
  const setup = { ...saved, count: countOf(messages) ?? saved.count }
  for (const choice of [setup, { ...ANY, count: setup.count }]) {
    const seeds = nextSeeds(lib, choice, messages)
    if (seeds.length) return seeds
  }
  const first = nextNo(messages)
  return Array.from({ length: setup.count }, (_, i) => ({ no: first + i, pattern, meaning, example, topic, level }))
}

const seedOnly = ({ no, pattern, meaning, example, topic, level }: PracticeSeed): PracticeSeed =>
  ({ no, pattern, meaning, example, topic, level })

/**
 * Câu mới xin kèm khi nộp các câu `tasks` của tin `messageId`. Lượt chỉ viết lại câu chưa đạt thì không xin:
 * các câu mới ra từ lượt trước còn đang chờ. Hàm chat bản cũ bắt phải xin, nên xin lại đúng các câu đang chờ đó.
 */
export function nextFor(lib: Library, messageId: string, tasks: PracticeTask[], messages: ChatMessage[]): PracticeSeed[] {
  const { held } = practiceView(messages)
  if (!held.length || !tasks.some((t) => t.redo)) return seedsAfter(lib, tasks, messages)
  const review = messages.find((m) => m.id === messageId)?.data.practice
  return review?.kind === 'review' && review.nextOptional ? [] : held.map(seedOnly)
}

const oneOrAll = (seeds: PracticeSeed[]) => (seeds.length === 1 ? seeds[0] : seeds)
export const newRequest = (seeds: PracticeSeed[]): PracticeRequest =>
  seeds.length === 1 ? { kind: 'new', ...seeds[0] } : { kind: 'new', seeds }
export const submitRequest = (answers: PracticeAnswer[], next: PracticeSeed[]): PracticeRequest => ({
  kind: 'submit', answers, next: oneOrAll(next),
})

export function newSentenceText(seeds: PracticeSeed[]): string {
  if (seeds.length === 1) return `Câu mới · ${seeds[0].topic} · ${seeds[0].pattern}`
  const topics = [...new Set(seeds.map((s) => s.topic))]
  const more = topics.length > 5 ? ` và ${topics.length - 3} chủ đề khác` : ''
  return `${seeds.length} câu mới · ${(more ? topics.slice(0, 3) : topics).join(', ')}${more}`
}
export const submitText = (answers: PracticeAnswer[]) => answers.map((a) => `Câu ${a.no}: ${a.answer}`).join('\n')

export interface PracticeView {
  shown: Map<string, PracticeTask[]> // đề hiện ở từng tin của trợ lý, theo id tin
  held: PracticeTask[] // câu mới đã soạn, đang chờ các câu viết lại đạt hết
}

/**
 * Còn câu chưa đạt thì chỉ hiện các câu đó để viết lại. Câu mới ra cùng lượt được giữ lại, tới khi các câu
 * viết lại đạt hết mới hiện, ngay dưới bài chấm của lượt đạt. Bài làm từ bản cũ (câu mới nộp chung với câu
 * viết lại) thì vẫn hiện như đã làm.
 */
export function practiceView(messages: ChatMessage[]): PracticeView {
  const shown = new Map<string, PracticeTask[]>()
  let held: PracticeTask[] = []
  messages.forEach((m, i) => {
    const p = m.data.practice
    if (m.role === 'user') {
      if (p?.kind === 'new') held = [] // xin bộ câu khác: thôi các câu đang chờ
      return
    }
    const tasks = tasksOf(m)
    if (p?.kind !== 'review' && !tasks.length) return // tin thường
    const redo = tasks.filter((t) => t.redo)
    const fresh = tasks.filter((t) => !t.redo)
    if (!redo.length) {
      shown.set(m.id, fresh.length ? fresh : held)
      held = []
      return
    }
    const next = messages.slice(i + 1).find((x) => x.role === 'user' && x.data.practice)?.data.practice
    const answered = next?.kind === 'submit' ? next.answers.map((a) => a.no) : []
    const together = fresh.filter((t) => answered.includes(t.no))
    shown.set(m.id, [...redo, ...together])
    if (fresh.length) held = together.length ? [] : fresh
  })
  return { shown, held }
}

/** Id của tin có bài đang chờ nộp: bài mới nhất, và chưa nộp lần nào */
export function openTaskId(messages: ChatMessage[], view = practiceView(messages)): string | null {
  for (const m of [...messages].reverse()) {
    if (view.shown.get(m.id)?.length) return m.id
    if (m.role === 'user' && m.data.practice) return null // đã nộp, hoặc đang xin câu mới
  }
  return null
}

/** "1", "1 và 2", "2, 4 và 6 đến 20" */
export function listNos(tasks: { no: number }[]): string {
  const runs: number[][] = []
  for (const { no } of tasks) {
    const run = runs.at(-1)
    if (run?.at(-1) === no - 1) run.push(no)
    else runs.push([no])
  }
  const items = runs.flatMap((r) => (r.length > 2 ? [`${r[0]} đến ${r.at(-1)}`] : r.map(String)))
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} và ${items.at(-1)}` : (items[0] ?? '')
}

/** Khóa lưu câu đang viết dở trong chatStore.drafts */
export const answerKey = (messageId: string, no: number) => `task:${messageId}:${no}`

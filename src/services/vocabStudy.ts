// ============================================================
// Học từ vựng trong mục Trợ lý: người dùng tự chọn từ trong một hoặc nhiều bộ rồi làm từng bài
// (nghe chép từ; hoặc nhìn nghĩa viết từ và viết lại bằng tiếng Anh một câu tiếng Việt do AI
// soạn; chọn cả hai kiểu thì trộn). Bài hiện thành danh sách, nộp một lần, chấm như Luyện viết câu.
// Chỉ để luyện thêm: KHÔNG ghi lịch ôn (SRS). Trạng thái nằm ngoài component để sang
// trang khác rồi quay lại vẫn học tiếp được, và được lưu thành một cuộc trò chuyện
// (chat_messages.data.study) để đóng app hay sang máy khác vẫn mở lại được.
// ============================================================
import { useSyncExternalStore } from 'react'
import { loadDrafts, saveDrafts, studyKey } from './chatDrafts'
import { chat } from './chatStore'
import { newRequest, newSentenceText, submitRequest, submitText, tasksOf } from './chatPractice'
import {
  ChatError, deleteThread, renameThread, saveStudy, sendMessage,
  type ChatMessage, type PracticeAnswer, type PracticeRequest, type PracticeResult, type PracticeReview, type PracticeSeed, type PracticeTask,
} from './cloud/chatCloud'
import type { Card } from './cloud/CloudApiClient'
import { sanitizeEnglishInput } from './englishInput'
import { splitPos } from './meaningPos'
import { ttsSupported } from './tts'

export type StudyKind = 'listen' | 'vi'
/** Phần của thẻ từ cần cho bài học; lưu cùng buổi học nên bỏ các cột khác */
export type StudyCard = Pick<Card, 'id' | 'word' | 'meaning' | 'pos' | 'phonetic' | 'example' | 'collocation' | 'pattern' | 'synonyms'>
const slim = ({ id, word, meaning, pos, phonetic, example, collocation, pattern, synonyms }: StudyCard): StudyCard =>
  ({ id, word, meaning, pos, phonetic, example, collocation, pattern, synonyms })

export const STUDY_KINDS: { id: StudyKind; label: string }[] = [
  { id: 'listen', label: 'Nghe chép từ' }, // nghe rồi gõ lại
  { id: 'vi', label: 'Viết từ' }, // nhìn nghĩa tiếng Việt, gõ tiếng Anh, rồi viết lại một câu có từ đó (câu thì không bắt buộc)
]
export const kindReady = (k: StudyKind) => k !== 'listen' || ttsSupported

const fits = (card: StudyCard, kind: StudyKind) => (kind === 'listen' ? kindReady(kind) : Boolean(card.meaning?.trim()))
/** Từ chưa có nghĩa thì không ra được bài "Viết từ" */
export const canStudy = (card: StudyCard, kinds: StudyKind[]) => kinds.some((k) => fits(card, k))
const GRADED_AT_ONCE = 5 // số câu máy chủ chấm trong một lượt AI (PART trong supabase/functions/chat/practice.ts)
/** Số lượt AI soạn và chấm nếu làm đạt hết; từ chỉ nghe chép thì không tốn */
export function aiCallsIn(kinds: StudyKind[], words: number, perList: number): number {
  const writing = kinds.includes('listen') ? words - Math.floor(words / kinds.length) : words
  if (!writing) return 0
  const lists = Math.ceil(words / perList)
  return 1 + lists * Math.ceil(writing / lists / GRADED_AT_ONCE) // 1 lượt soạn danh sách đầu, sau đó soạn chung lúc chấm
}

/** Nghĩa lưu khi bôi chữ có sẵn từ loại ở đầu ("(v) tiêu thụ"): tách ra để không ghi từ loại hai lần */
export function meaningOf(card: StudyCard): { text: string; pos: string } {
  const { text, pos } = splitPos(card.meaning ?? '')
  return { text, pos: pos.join(', ') || (card.pos?.trim() ?? '') }
}

// ---------- Lựa chọn lần trước ----------
const KEY = 'chat_study_setup'
export const MAX_PER_LIST = 20 // máy chủ nhận nhiều nhất chừng này câu mỗi lần nộp
const PER_LIST = 5
/** Số từ mỗi danh sách, từ chữ người dùng gõ: để trống hay gõ bậy thì lấy số mặc định */
export const perListOf = (typed: unknown) => Math.min(MAX_PER_LIST, Math.max(1, Math.round(Number(typed)) || PER_LIST))

export interface StudyChoice {
  deckIds: string[]
  kinds: StudyKind[] // nhiều kiểu thì chia đều cho các từ
  perList: number // số từ mỗi danh sách
}
export function loadStudySetup(): StudyChoice {
  let s: Partial<StudyChoice> = {}
  try {
    s = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Partial<StudyChoice>
  } catch {
    // hỏng thì dùng mặc định
  }
  const kinds = STUDY_KINDS.map((k) => k.id).filter((k) => kindReady(k) && s.kinds?.includes(k))
  return { deckIds: s.deckIds ?? [], kinds: kinds.length ? kinds : [ttsSupported ? 'listen' : 'vi'], perList: perListOf(s.perList) }
}
export const saveStudySetup = (choice: StudyChoice) => localStorage.setItem(KEY, JSON.stringify(choice))

// ---------- So đáp án và gợi ý ----------
const norm = (s: string) =>
  sanitizeEnglishInput(s).toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').trim()
export const isRight = (card: StudyCard, typed: string) => norm(typed) === norm(card.word)

/** Giấu từ cần gõ, kể cả dạng thêm -s, -ed, -ing */
function hide(line: string, target: string): string {
  const word = target.trim()
  if (!word) return line
  const long = word.length > 3
  const stem = (long ? word.replace(/[ey]$/i, '') : word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  const find = new RegExp(`(^|[^\\p{L}])${stem}${long ? '\\p{L}*' : '(?:s|es|ed|ing)?(?!\\p{L})'}`, 'giu')
  return line.replace(find, '$1_____')
}
const linesOf = (s: string | null | undefined) =>
  (s ?? '').split('\n').map((x) => x.trim()).filter((x) => x && x !== ',') // ',' = thẻ ghi là không có

export type HintId = 'phonetic' | 'letters' | 'meaning' | 'phrases' | 'synonyms' | 'example' | 'words'
export interface StudyHint {
  id: HintId
  label: string
  lines: string[]
}

/** Gợi ý cho phần gõ từ, lấy từ thông tin trong thẻ. Chưa biết từ thì giấu từ đó đi */
export function wordHints({ card, kind, askWord, turn }: StudyTask): StudyHint[] {
  const known = !askWord || turn.revealed
  // Dòng nào không giấu được từ (dạng bất quy tắc) thì bỏ, kẻo lộ đáp án
  const safe = (list: string[]) =>
    known ? list : list.map((x) => hide(x, card.word)).filter((x) => x.includes('_____'))
  const phonetic = card.phonetic?.trim()
  const all: (StudyHint | false)[] = [
    !known && Boolean(phonetic) && { id: 'phonetic', label: 'Phiên âm', lines: [phonetic!] },
    // Chỉ có một từ thì mở ra là lộ đáp án: đã có nút Xem đáp án
    !known && countParts(card) > 1 && { id: 'letters', label: 'Từ tiếp theo', lines: [] },
    kind === 'listen' && !known && Boolean(card.meaning?.trim()) && { id: 'meaning', label: 'Nghĩa', lines: [meaningOf(card).text] },
    { id: 'phrases', label: 'Cụm từ', lines: safe([...linesOf(card.collocation), ...linesOf(card.pattern)]) },
    { id: 'synonyms', label: 'Đồng nghĩa', lines: linesOf(card.synonyms) },
    { id: 'example', label: 'Câu ví dụ', lines: safe(linesOf(card.example)) },
  ]
  return all.filter((h): h is StudyHint => h !== false && (h.lines.length > 0 || h.id === 'letters'))
}

/** Gợi ý cho phần viết lại câu */
export const sentenceHints = ({ hints = [] }: PracticeTask): StudyHint[] =>
  hints.length ? [{ id: 'words', label: 'Từ khó trong câu', lines: hints.map((h) => `${h.vi}: ${h.word}${h.pos ? ` (${h.pos})` : ''}`) }] : []

const LETTER = /\p{L}/u
const partsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean)
/** Số từ trong cụm cần gõ */
export const countParts = (card: StudyCard) => partsOf(card.word).length
/** Số từ đầu cụm đã gõ đúng */
function typedParts(card: StudyCard, typed: string): number {
  const got = partsOf(typed)
  const want = partsOf(card.word)
  const wrong = want.findIndex((w, i) => norm(got[i] ?? '') !== norm(w))
  return wrong < 0 ? want.length : wrong
}
/** Các chữ của từng từ trong cụm; từ chưa mở thì chữ là chuỗi rỗng */
export const wordMask = (card: StudyCard, open: number): string[][] =>
  partsOf(card.word).map((part, i) => [...part].map((c) => (i < open || !LETTER.test(c) ? c : '')))

// ---------- Lượt học ----------
export interface StudyItem {
  no: number // số thứ tự trong lượt, cũng là số câu gửi cho trợ lý
  card: StudyCard
  kind: StudyKind
  writing: boolean // có phần viết lại câu tiếng Việt bằng tiếng Anh
}
export type StudyResult = 'ok' | 'hint' | 'wrong'

interface Turn {
  text: string // từ đang gõ
  sentence: string // câu tiếng Anh đang viết
  opened: HintId[] // các gợi ý đang mở
  shown: number // số từ đầu cụm đã mở
  hinted: boolean // có mở gợi ý của từ
  revealed: boolean // đã xem đáp án của từ: vẫn tự gõ, tính là chưa nhớ
  skipped: boolean // bấm Bỏ qua từ này: không phải làm, nộp xong thì không gặp lại
}
const NEW_TURN: Turn = { text: '', sentence: '', opened: [], shown: 0, hinted: false, revealed: false, skipped: false }

/** Một thẻ trong danh sách cần làm */
export interface StudyTask extends StudyItem {
  redo: boolean // làm lại phần chưa đạt, nằm ngay dưới lời chấm
  askWord: boolean
  askSentence: boolean
  turn: Turn
}
/** Lời chấm một thẻ vừa nộp */
export interface StudyGrade extends StudyItem {
  redo: boolean
  askWord: boolean
  typed: string
  right: boolean // gõ đúng từ; thẻ chỉ làm lại câu thì luôn đúng
  revealed: boolean
  sentence?: PracticeResult
  ungraded: string // câu đã viết nhưng bỏ phần chấm
}

/** Một danh sách đã chấm */
export interface StudyRound {
  grades: StudyGrade[]
  structures: PracticeReview['structures']
}

export interface StudySession {
  userId: string
  deckName: string // nhiều bộ thì là tên gộp
  total: number
  perList: number
  round: number // tăng mỗi lần có danh sách mới
  done: boolean // hết lượt, xem kết quả
  grades: StudyGrade[] // lời chấm của danh sách vừa nộp
  structures: PracticeReview['structures']
  history: StudyRound[] // các danh sách đã chấm trước đó
  tasks: StudyTask[] // danh sách đang làm: phần làm lại trước, từ mới sau
  queue: StudyItem[] // các từ chưa tới
  sentences: Record<string, PracticeTask | 'failed'> // theo id thẻ; chưa có = đang soạn
  results: { card: StudyCard; result: StudyResult; wrote?: boolean }[] // wrote: có phần viết câu, đã được chấm hay chưa
  threadId: string // cuộc trò chuyện giữ buổi học này
  rev: number // tăng mỗi lần lưu, để biết bản nào mới hơn
  saved: boolean // đã có trên máy chủ
  saveError: string // mã lỗi của lần lưu vừa rồi
  sent: { id: string; text: string } | null // bài đang chờ chấm: gửi lại đúng tin cũ thì máy chủ không tạo tin trùng
  graded: number // số lần AI đã chấm
  grading: boolean
  error: string // mã lỗi của lần chấm vừa rồi
  composeError: string // mã lỗi của lần soạn câu vừa rồi
}

let session: StudySession | null = null
const listeners = new Set<() => void>()

function set(next: StudySession | null) {
  session = next
  listeners.forEach((fn) => fn())
}

// ---------- Lưu buổi học ----------
const SOON = 400
const TYPING = 4000 // đang gõ thì lưu thưa hơn
const RETRY = 15_000
let dirty = false // có thay đổi chưa lưu
let timer = 0
let due = 0 // lúc timer chạy
let saving: Promise<void> = Promise.resolve() // các lần lưu nối đuôi nhau, bản cũ không đè bản mới
let deletingId = '' // cuộc trò chuyện đang bị xóa: lưu nữa là tạo lại nó

const titleOf = (s: StudySession) => [...`Học từ vựng · ${s.deckName}`].slice(0, 60).join('')

function saveIn(wait: number) {
  const at = Date.now() + wait
  if (timer && due <= at) return
  window.clearTimeout(timer)
  due = at
  timer = window.setTimeout(flush, wait)
}
function update(next: StudySession, wait = SOON) {
  dirty = true
  set(next)
  saveIn(wait)
}

// Đang gõ thì vài giây mới lưu lên máy chủ một lần, nên chữ mới gõ còn được giữ ngay trên máy
interface Typed {
  rev: number
  round: number
  turns: Record<number, Pick<Turn, 'text' | 'sentence'>> // theo số thứ tự thẻ
}
function keepTyped() {
  if (!session) return
  const { userId, threadId, rev, round, tasks } = session
  const turns = Object.fromEntries(tasks.map(({ no, turn: { text, sentence } }) => [no, { text, sentence }]))
  saveDrafts(userId, { [studyKey(threadId)]: JSON.stringify({ rev, round, turns } satisfies Typed) })
}
/** Danh sách đang làm, thêm chữ đã gõ trên máy này mà chưa kịp lưu. null = không có gì mới hơn bản đã lưu */
function withTyped(userId: string, saved: StudySession): StudyTask[] | null {
  const raw = loadDrafts(userId)[studyKey(saved.threadId)]
  if (!raw) return null
  try {
    const { rev, round, turns } = JSON.parse(raw) as Typed
    if (rev < saved.rev || round !== saved.round) return null // máy khác đã học tiếp
    return saved.tasks.map((t) => ({ ...t, turn: { ...t.turn, ...turns[t.no] } }))
  } catch {
    return null
  }
}

function flush() {
  window.clearTimeout(timer)
  timer = 0
  if (!session || !dirty || session.threadId === deletingId) return
  dirty = false
  const s = { ...session, rev: session.rev + 1 }
  set(s)
  const { userId, saved, saveError, error, composeError, ...keep } = s
  const data = { ...keep, grading: false, sentences: madeOnly(s.sentences) }
  const mine = () => session?.threadId === s.threadId
  saving = saving
    .then(() => saveStudy(userId, s.threadId, titleOf(s), data))
    .then(
      () => {
        if (mine() && (!session!.saved || session!.saveError)) set({ ...session!, saved: true, saveError: '' })
        if (mine() && !dirty) saveDrafts(userId, { [studyKey(s.threadId)]: '' })
        if (!saved) void chat.refreshThreads()
      },
      (e) => {
        if (!mine()) return
        const code = codeOf(e)
        dirty = true
        set({ ...session!, saveError: code })
        if (code === 'network' || code === 'server') saveIn(RETRY)
      },
    )
}

/** Dữ liệu trong tin nhắn có phải một buổi học mở lại được không */
export function isStudy(data: unknown): data is StudySession {
  const s = data as Partial<StudySession> | null | undefined
  return Boolean(s?.threadId && s.sentences) && [s!.tasks, s!.queue, s!.grades, s!.history, s!.results].every(Array.isArray)
}
/** Mọi danh sách đã chấm, cũ trước mới sau */
export const roundsOf = ({ history, grades, structures }: StudySession): StudyRound[] =>
  grades.length ? [...history, { grades, structures }] : history

/** Đang chấm thì bài khóa lại, để lời chấm luôn khớp với những gì đã nộp */
function patchTurn(no: number, patch: (task: StudyTask) => Partial<Turn>, wait = SOON) {
  if (!session || session.grading) return
  update({ ...session, tasks: session.tasks.map((t) => (t.no === no ? { ...t, turn: { ...t.turn, ...patch(t) } } : t)) }, wait)
}

/** Câu tiếng Việt của thẻ; undefined = đang soạn hoặc soạn lỗi */
export function sentenceOf(s: StudySession, { card }: StudyItem): PracticeTask | undefined {
  const made = s.sentences[card.id]
  return made === 'failed' ? undefined : made
}
export const activeTasks = (s: StudySession) => s.tasks.filter((t) => !t.turn.skipped)
/**
 * Các thẻ chưa nộp được. Chỉ phần gõ từ là bắt buộc, câu tiếng Anh để trống được.
 * Đã viết câu mà câu tiếng Việt còn đang soạn thì chờ, để câu đó được chấm.
 */
export const unfinished = (s: StudySession) =>
  activeTasks(s).filter((t) =>
    (t.askWord && !t.turn.text.trim()) ||
    (t.askSentence && Boolean(t.turn.sentence.trim()) && !s.sentences[t.card.id]))
/** Số từ còn phải làm, tính cả từ phải làm lại */
export const wordsLeft = (s: StudySession) => s.queue.length + activeTasks(s).length

/** Lượt đang học của tài khoản này; của tài khoản khác thì coi như không có */
export function useStudy(userId: string | undefined): StudySession | null {
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => session,
  )
  return s && s.userId === userId ? s : null
}

function shuffle<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Chia đều các kiểu đã chọn, từ nào không hợp kiểu đó thì lấy kiểu khác */
export function planItems(cards: StudyCard[], kinds: StudyKind[]): StudyItem[] {
  const used: Record<StudyKind, number> = { listen: 0, vi: 0 }
  return shuffle(cards.map(slim)).map((card, i) => {
    const kind = shuffle(kinds.filter((k) => fits(card, k))).sort((a, b) => used[a] - used[b])[0]
    used[kind] += 1
    return { no: i + 1, card, kind, writing: kind === 'vi' }
  })
}

const newTask = (item: StudyItem): StudyTask =>
  ({ ...item, redo: false, askWord: true, askSentence: item.writing, turn: NEW_TURN })

const WORST: StudyResult[] = ['wrong', 'hint', 'ok']

/** Kết quả tới giờ, thêm các thẻ vừa chấm. Kết quả tính theo phần gõ từ, lấy lần kém nhất */
function record(s: StudySession, tasks: StudyTask[], grades: StudyGrade[]): StudySession['results'] {
  const now = grades.map(({ card, writing, right, sentence }, i) => {
    const before = s.results.find((r) => r.card.id === card.id)
    const result: StudyResult = !right ? 'wrong' : tasks[i].turn.hinted ? 'hint' : 'ok'
    return {
      card, result: WORST.find((r) => r === result || r === before?.result)!,
      wrote: writing ? Boolean(sentence || before?.wrote) : undefined,
    }
  })
  return [...s.results.filter((r) => !now.some((n) => n.card.id === r.card.id)), ...now]
}

/** Chấm xong: thẻ chưa đạt thì làm lại đúng phần chưa đạt, còn chỗ mới thêm từ mới, như bên Luyện viết câu */
function advance(s: StudySession, review?: PracticeReview) {
  // Thẻ chỉ còn phần viết lại câu mà để trống: không có gì để chấm, coi như thôi không viết lại
  const tasks = activeTasks(s).filter((t) => t.askWord || t.turn.sentence.trim())
  const grades = tasks.map(({ no, card, kind, writing, redo, askWord, askSentence, turn }): StudyGrade => {
    const sentence = askSentence ? review?.results.find((r) => r.no === no) : undefined
    return {
      no, card, kind, writing, redo, askWord, sentence, typed: turn.text.trim(), revealed: turn.revealed,
      right: !askWord || (!turn.revealed && isRight(card, turn.text)),
      ungraded: sentence ? '' : turn.sentence.trim(),
    }
  })
  const redo = grades.filter((g) => !g.right || g.sentence?.passed === false).map(({ no, card, kind, writing, right, sentence }): StudyTask => ({
    no, card, kind, writing, redo: true, askWord: !right, askSentence: sentence?.passed === false, turn: NEW_TURN,
  }))
  const room = Math.max(0, s.perList - redo.length)
  const next = [...redo, ...s.queue.slice(0, room).map(newTask)]
  update({
    ...s, round: s.round + 1, history: roundsOf(s), sent: null, grades, structures: review?.structures ?? [], tasks: next, queue: s.queue.slice(room),
    done: !grades.length && !next.length, results: record(s, tasks, grades), sentences: madeOnly(s.sentences),
    graded: s.graded + (review ? 1 : 0), grading: false, error: '',
  })
  void compose()
}

export const study = {
  /** Bắt đầu buổi mới, trả về id cuộc trò chuyện của nó */
  start(userId: string, deckName: string, cards: StudyCard[], { kinds, perList }: StudyChoice): string {
    study.close()
    const items = planItems(cards, kinds)
    const threadId = crypto.randomUUID()
    update({
      userId, deckName, total: cards.length, perList, round: 0, done: false, grades: [], structures: [], history: [],
      rev: 0, saved: false, saveError: '', sent: null,
      tasks: items.slice(0, perList).map(newTask), queue: items.slice(perList),
      sentences: {}, results: [], threadId, graded: 0, grading: false, error: '', composeError: '',
    })
    void compose()
    return threadId
  },

  /** Mở lại buổi học đã lưu. Bản đang có trên máy mới hơn thì giữ bản đó */
  open(userId: string, saved: StudySession) {
    if (session?.userId === userId && session.threadId === saved.threadId && (dirty || session.grading || session.rev >= saved.rev)) return
    study.close()
    const tasks = withTyped(userId, saved)
    const next = { ...saved, userId, saved: true, saveError: '', grading: false, error: '', composeError: '' }
    if (tasks) update({ ...next, tasks })
    else set(next)
    void compose()
  },

  /** Xóa cuộc trò chuyện: nếu là buổi đang học thì thôi lưu trước, kẻo nó được tạo lại */
  async remove(threadId: string, del: () => Promise<void>) {
    deletingId = threadId
    try {
      if (session?.threadId === threadId) {
        study.stop()
        await saving
      }
      await del()
      if (session?.threadId === threadId) {
        dirty = false
        study.close()
      }
    } finally {
      deletingId = ''
      if (dirty) saveIn(SOON)
    }
  },

  /** Dừng giữa chừng: bỏ các thẻ chưa nộp, vẫn xem được kết quả */
  finish() {
    stopAi()
    if (session) update({ ...session, done: true, grading: false, error: '' })
  },

  /** Cất buổi học, bản đã lưu vẫn nằm trong danh sách trò chuyện */
  close() {
    flush()
    stopAi()
    dirty = false
    set(null)
  },

  type(no: number, text: string) {
    patchTurn(no, () => ({ text }), TYPING)
    keepTyped()
  },
  write(no: number, sentence: string) {
    patchTurn(no, () => ({ sentence }), TYPING)
    keepTyped()
  },
  /** Bỏ qua cả từ, hoặc làm lại từ vừa bỏ qua */
  skip: (no: number, skipped: boolean) => patchTurn(no, () => ({ skipped })),
  /** Xem đáp án của từ */
  reveal: (no: number) => patchTurn(no, () => ({ revealed: true })),

  /** Bấm loa cạnh ô gõ từ: tính là có dùng gợi ý */
  listened: (no: number) => patchTurn(no, () => ({ hinted: true })),

  /** Mở hoặc đóng một gợi ý. Từ tiếp theo thì mỗi lần mở thêm một từ, bỏ qua các từ đã gõ đúng */
  hint(no: number, id: HintId) {
    patchTurn(no, ({ card, askWord, turn: { text, opened, shown, hinted, revealed } }) => {
      const typed = typedParts(card, text)
      const next = id === 'letters' ? Math.min(Math.max(shown, typed) + 1, countParts(card)) : shown
      return {
        opened: !opened.includes(id) ? [...opened, id] : id === 'letters' ? opened : opened.filter((x) => x !== id),
        shown: next,
        // Chưa gõ được từ nào mà đã mở hết cả cụm thì như xem đáp án
        revealed: revealed || (id === 'letters' && !typed && next === countParts(card)),
        hinted: hinted || (askWord && id !== 'words'),
      }
    })
  },

  /** Nộp cả danh sách. Từ thì so ngay trong app, câu thì nhờ AI chấm và soạn luôn câu cho các từ kế tiếp */
  async submit() {
    const s = session
    if (!s || s.grading || unfinished(s).length) return
    // Câu tiếng Anh không bắt buộc: thẻ nào để trống thì chỉ tính phần gõ từ
    const answers = activeTasks(s).flatMap((t): PracticeAnswer[] => {
      const given = t.askSentence && sentenceOf(s, t)
      const answer = t.turn.sentence.replace(/\s+/g, ' ').trim()
      return given && answer ? [{ ...given, answer, ...(t.redo && { redo: true }) }] : []
    })
    if (!answers.length) return advance(s)

    const coming = s.queue.filter((x) => x.writing && !sentenceOf(s, x)).slice(0, s.perList)
    // Máy chủ luôn đòi ít nhất một câu kế tiếp: hết từ thì xin thêm một câu cho từ cuối, chỉ thấy khi xem lại
    const next = coming.length ? coming.map(seedOf) : [{ ...answers.at(-1)!, no: s.total + 1 }].map(plainSeed)
    const message = submitText(answers)
    const sent = s.sent?.text === message ? s.sent : { id: crypto.randomUUID(), text: message }
    const mine = (job = new AbortController())
    update({ ...s, sent, grading: true, error: '' })
    try {
      const reply = await ask(s.threadId, sent.id, message, submitRequest(answers, next), mine.signal)
      if (job !== mine || !session) return
      const review = reply.data.practice
      if (review?.kind !== 'review') throw new ChatError('server')
      const made = coming.flatMap(({ no, card }) => {
        const task = review.tasks.find((t) => !t.redo && t.no === no)
        return task ? [[card.id, task] as const] : []
      })
      job = null
      advance({ ...session, sentences: { ...session.sentences, ...Object.fromEntries(made) } }, review)
      // Chưa lưu được buổi học thì máy chủ đặt tên theo các câu vừa nộp: đổi sang tên dễ tìm
      if (!s.graded && !s.saved) await renameThread(s.threadId, titleOf(s)).catch(() => {})
      void chat.refreshThreads()
    } catch (e) {
      if (job !== mine || !session) return
      job = null
      set({ ...session, grading: false, error: codeOf(e) })
    }
  },

  /** Không chờ chấm nữa, bài vẫn còn nguyên để sửa rồi nộp lại */
  stop() {
    stopGrading()
    if (session) set({ ...session, grading: false })
  },

  /** AI không chấm được: chỉ tính phần gõ từ rồi đi tiếp */
  skipGrading() {
    if (session && !session.grading) advance(session)
  },

  /** Soạn lại các câu tiếng Việt bị lỗi */
  recompose() {
    if (!session) return
    set({ ...session, sentences: madeOnly(session.sentences) })
    void compose()
  },
}

// ---------- Nhờ AI soạn và chấm, dùng chung với Luyện viết câu: từ đang học đóng vai pattern ----------
let composing: AbortController | null = null // đang soạn câu cho danh sách đang làm
let job: AbortController | null = null // đang chấm

/** Hàm chat bản cũ không biết bài này thì từ chối, hoặc trả lời như tin thường */
async function ask(threadId: string, messageId: string, message: string, practice: PracticeRequest, signal: AbortSignal): Promise<ChatMessage> {
  const reply = await sendMessage({ threadId, messageId, message, practice }, () => {}, signal)
  if (!reply.data.practice) throw new ChatError('outdated')
  return reply
}
const codeOf = (e: unknown) => (e instanceof ChatError ? (e.code === 'bad_request' ? 'outdated' : e.code) : 'server')

function stopGrading() {
  job?.abort()
  job = null
}
function stopAi() {
  stopGrading()
  composing?.abort()
  composing = null
}

const madeOnly = (all: StudySession['sentences']) =>
  Object.fromEntries(Object.entries(all).filter(([, s]) => s !== 'failed'))

const SCENES = [
  'trường học', 'công việc', 'gia đình', 'sức khỏe', 'môi trường', 'công nghệ', 'du lịch', 'thể thao', 'giao thông',
  'mua sắm', 'tin tức', 'thành phố', 'tiền bạc', 'ăn uống', 'thời tiết', 'phim ảnh', 'khoa học', 'bạn bè',
]

function seedOf({ no, card }: StudyItem): PracticeSeed {
  const { pos, text } = meaningOf(card)
  return {
    no, pattern: card.word.trim(), meaning: [pos, text.replace(/\s+/g, ' ')].filter(Boolean).join(', '),
    example: linesOf(card.example)[0] ?? '', level: '',
    topic: SCENES[Math.floor(Math.random() * SCENES.length)], // mỗi lần học một bối cảnh khác, để không gặp lại câu cũ
  }
}
const plainSeed = ({ no, pattern, meaning, example, topic, level }: PracticeSeed): PracticeSeed =>
  ({ no, pattern, meaning, example, topic, level })

/** Soạn câu cho các thẻ chưa có: danh sách đầu tiên, và thẻ nào lượt chấm trước chưa kịp soạn */
async function compose() {
  if (composing || !session || session.done) return // đang soạn, xong sẽ tự lấy các thẻ mới
  const s = session
  const need = s.tasks.filter((t) => t.askSentence && !s.sentences[t.card.id])
  if (!need.length) return
  const mine = (composing = new AbortController())
  const seeds = need.map(seedOf)
  // Dùng một cuộc trò chuyện tạm rồi xóa, để lịch sử chỉ còn các câu đã chấm
  const threadId = crypto.randomUUID()
  let made: PracticeTask[] = []
  let composeError = ''
  try {
    made = tasksOf(await ask(threadId, crypto.randomUUID(), newSentenceText(seeds), newRequest(seeds), mine.signal))
  } catch (e) {
    composeError = codeOf(e)
  }
  void deleteThread(threadId).then(chat.refreshThreads, () => {})
  if (composing !== mine || !session) return
  composing = null
  const got = Object.fromEntries(need.map(({ no, card }) => [card.id, made.find((t) => t.no === no) ?? ('failed' as const)]))
  update({ ...session, composeError, sentences: { ...session.sentences, ...got } })
  void compose()
}

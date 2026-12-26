// ============================================================
// Học từ vựng trong mục Trợ lý: người dùng tự chọn từ trong một hoặc nhiều bộ rồi làm từng bài
// (nghe chép từ; hoặc nhìn nghĩa viết từ, rồi viết lại bằng tiếng Anh một câu tiếng Việt do AI
// soạn và để AI chấm; chọn cả hai kiểu thì trộn).
// Chỉ để luyện thêm: KHÔNG ghi lịch ôn (SRS). Trạng thái nằm ngoài component để sang
// trang khác rồi quay lại vẫn học tiếp được.
// ============================================================
import { useSyncExternalStore } from 'react'
import { chat } from './chatStore'
import { ChatError, MAX_MESSAGE, deleteThread, renameThread, sendMessage } from './cloud/chatCloud'
import type { Card } from './cloud/CloudApiClient'
import { sanitizeEnglishInput } from './englishInput'
import { splitPos } from './meaningPos'
import { ttsSupported } from './tts'

export type StudyKind = 'listen' | 'vi'

export const STUDY_KINDS: { id: StudyKind; label: string }[] = [
  { id: 'listen', label: 'Nghe chép từ' }, // nghe rồi gõ lại
  { id: 'vi', label: 'Viết từ' }, // nhìn nghĩa tiếng Việt, gõ tiếng Anh, rồi viết lại một câu có từ đó
]
export const kindReady = (k: StudyKind) => k !== 'listen' || ttsSupported

const fits = (card: Card, kind: StudyKind) => (kind === 'listen' ? kindReady(kind) : Boolean(card.meaning?.trim()))
/** Từ chưa có nghĩa thì không ra được bài "Viết từ" */
export const canStudy = (card: Card, kinds: StudyKind[]) => kinds.some((k) => fits(card, k))
const GROUP = 3 // số từ gộp vào một lượt AI; nhiều hơn thì câu trả lời của máy chủ hay bị cắt
/** Số lượt AI soạn và chấm câu nếu không bỏ qua câu nào; từ chỉ nghe chép thì không tốn */
export function aiCallsIn(kinds: StudyKind[], words: number): number {
  const writing = kinds.includes('listen') ? words - Math.floor(words / kinds.length) : words
  return writing + Math.ceil(writing / GROUP)
}

/** Nghĩa lưu khi bôi chữ có sẵn từ loại ở đầu ("(v) tiêu thụ"): tách ra để không ghi từ loại hai lần */
export function meaningOf(card: Card): { text: string; pos: string } {
  const { text, pos } = splitPos(card.meaning ?? '')
  return { text, pos: pos.join(', ') || (card.pos?.trim() ?? '') }
}

// ---------- Lựa chọn lần trước ----------
const KEY = 'chat_study_setup'
export const MAX_AT_ONCE = 20
/** Số từ mỗi nhóm, từ chữ người dùng gõ: để trống hay gõ bậy thì là 1 */
export const atOnceOf = (typed: unknown) => Math.min(MAX_AT_ONCE, Math.max(1, Math.round(Number(typed)) || 1))

export interface StudyChoice {
  deckIds: string[]
  kinds: StudyKind[] // nhiều kiểu thì chia đều cho các từ
  atOnce: number // số từ mỗi nhóm: qua lại tự do trong nhóm, xong mới sang nhóm sau
}
export function loadStudySetup(): StudyChoice {
  let s: Partial<StudyChoice> = {}
  try {
    s = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Partial<StudyChoice>
  } catch {
    // hỏng thì dùng mặc định
  }
  const kinds = STUDY_KINDS.map((k) => k.id).filter((k) => kindReady(k) && s.kinds?.includes(k))
  return { deckIds: s.deckIds ?? [], kinds: kinds.length ? kinds : [ttsSupported ? 'listen' : 'vi'], atOnce: atOnceOf(s.atOnce) }
}
export const saveStudySetup = (choice: StudyChoice) => localStorage.setItem(KEY, JSON.stringify(choice))

// ---------- So đáp án và gợi ý ----------
const norm = (s: string) =>
  sanitizeEnglishInput(s).toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').trim()
export const isRight = (card: Card, typed: string) => norm(typed) === norm(card.word)
/** Dưới 3 từ thì chưa thành câu, khỏi tốn lượt chấm */
const isSentence = (text: string) => text.trim().split(/\s+/).length >= 3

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

export type HintId = 'sound' | 'letters' | 'meaning' | 'phrases' | 'synonyms' | 'example' | 'words' | 'frame'
export interface StudyHint {
  id: HintId
  label: string
  lines: string[]
}

/** Gợi ý cho phần gõ từ, lấy từ thông tin trong thẻ. Chưa gõ xong thì giấu từ đó đi */
export function wordHints({ card, kind, turn }: StudyCard): StudyHint[] {
  // Dòng nào không giấu được từ (dạng bất quy tắc) thì bỏ, kẻo lộ đáp án
  const safe = (list: string[]) =>
    turn.typed ? list : list.map((x) => hide(x, card.word)).filter((x) => x.includes('_____'))
  const phonetic = card.phonetic?.trim()
  const all: (StudyHint | false)[] = [
    !turn.typed && Boolean(phonetic || (kind === 'vi' && ttsSupported)) && {
      id: 'sound', label: kind === 'vi' && ttsSupported ? 'Nghe và phiên âm' : 'Phiên âm', lines: phonetic ? [phonetic] : [],
    },
    !turn.typed && { id: 'letters', label: 'Chữ cái', lines: [] },
    kind === 'listen' && !turn.typed && Boolean(card.meaning?.trim()) && { id: 'meaning', label: 'Nghĩa', lines: [meaningOf(card).text] },
    { id: 'phrases', label: 'Cụm từ', lines: safe([...linesOf(card.collocation), ...linesOf(card.pattern)]) },
    { id: 'synonyms', label: 'Đồng nghĩa', lines: linesOf(card.synonyms) },
    { id: 'example', label: 'Câu ví dụ', lines: safe(linesOf(card.example)) },
  ]
  return all.filter((h): h is StudyHint => h !== false && (h.lines.length > 0 || h.id === 'sound' || h.id === 'letters'))
}

/** Gợi ý cho phần viết lại câu */
export function sentenceHints({ en, words }: StudySentence): StudyHint[] {
  const frame = words.reduce(
    (text, w) => text.replace(new RegExp(w.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '_____'),
    en.replace(/\*\*.+?\*\*/g, '_____'),
  )
  return [
    ...(words.length ? [{ id: 'words' as const, label: 'Từ khó trong câu', lines: words.map((w) => `${w.vi}: ${w.en}`) }] : []),
    { id: 'frame', label: 'Khung câu', lines: [frame] },
  ]
}

const LETTER = /\p{L}/u
const lettersIn = (word: string) => [...word].filter((c) => LETTER.test(c)).length
/** Bấm Chữ cái mỗi lần mở thêm một chữ, nhiều nhất là nửa từ */
export const maxLetters = (card: Card) => Math.ceil(lettersIn(card.word) / 2)
/** Từng tiếng của từ, chữ chưa mở là chuỗi rỗng */
export function letterMask(card: Card, open: number): string[][] {
  let left = open
  return card.word.trim().split(/\s+/).map((part) => [...part].map((c) => (!LETTER.test(c) || left-- > 0 ? c : '')))
}

// ---------- Lượt học ----------
export interface StudyItem {
  card: Card
  kind: StudyKind
  writing: boolean // có phần viết lại câu tiếng Việt bằng tiếng Anh, sau khi gõ xong từ
}
/** Câu trợ lý soạn cho một từ */
export interface StudySentence {
  vi: string
  en: string // câu mẫu, từ đang luyện nằm giữa ** **
  words: { vi: string; en: string }[] // các từ khó khác trong câu
}
export type StudyResult = 'ok' | 'hint' | 'wrong'

interface Turn {
  text: string // từ đang gõ
  typed: boolean // xong phần gõ từ: gõ đúng hoặc đã xem đáp án
  sentence: string // câu tiếng Anh đang viết, viết trước khi gõ xong từ cũng được
  note: string // vừa nộp mà chưa được: cần sửa gì, tới khi gõ lại
  opened: HintId[] // các gợi ý đang mở
  letters: number // số chữ cái đã mở
  hinted: boolean // có mở gợi ý khi chưa gõ xong từ
  missed: boolean // đã gõ sai hoặc xem đáp án ở lần gặp này
  solved: boolean // xong cả từ, đang xem kết quả
  wrote: '' | 'graded' | 'shown' | 'skipped' // phần viết câu xong bằng cách nào
  grading: boolean
  feedback: string // lời chấm của AI (đang chạy hoặc đã đủ)
  error: string // mã lỗi khi chấm
}
const NEW_TURN: Turn = {
  text: '', typed: false, sentence: '', note: '', opened: [], letters: 0, hinted: false, missed: false,
  solved: false, wrote: '', grading: false, feedback: '', error: '',
}
/** Một từ trong nhóm đang học */
export interface StudyCard extends StudyItem {
  turn: Turn
}

export interface StudySession {
  userId: string
  deckName: string // nhiều bộ thì là tên gộp
  total: number
  atOnce: number
  step: number // tăng mỗi lần sang nhóm mới
  page: StudyCard[] // nhóm đang học; rỗng = đã hết lượt, xem kết quả
  current: number // từ đang mở trong nhóm
  queue: StudyItem[] // các từ chưa tới
  sentences: Record<string, StudySentence | 'failed'> // theo id thẻ; chưa có = đang soạn
  results: { card: Card; result: StudyResult; wrote?: boolean }[] // wrote: có phần viết câu, đã được chấm hay chưa
  threadId: string // cuộc trò chuyện giữ các câu đã chấm, chỉ có thật khi graded > 0
  graded: number // số lượt AI đã chấm
}

let session: StudySession | null = null
const listeners = new Set<() => void>()

function set(next: StudySession | null) {
  session = next
  listeners.forEach((fn) => fn())
}
const patchTurn = (i: number, patch: Partial<Turn>) =>
  session && set({ ...session, page: session.page.map((c, j) => (j === i ? { ...c, turn: { ...c.turn, ...patch } } : c)) })

/** Gõ xong từ: thu gọn gợi ý của từ; còn phần viết câu thì làm tiếp, không thì xong */
function finishWord(i: number, patch: Partial<Turn> = {}) {
  const item = session?.page[i]
  if (!item) return
  const opened = item.turn.opened.filter((id) => id === 'words' || id === 'frame')
  patchTurn(i, { typed: true, solved: !item.writing, note: '', opened, ...patch })
}

/** Số từ còn phải làm, tính cả từ sai sẽ quay lại */
export const wordsLeft = (s: StudySession) =>
  s.queue.length + s.page.filter(({ turn }) => !turn.solved || turn.missed).length
/** Đã viết mà chưa nộp */
export const isDraft = ({ turn }: StudyCard) =>
  !turn.solved && !turn.grading && Boolean(turn.typed ? turn.sentence.trim() : turn.text.trim() || turn.sentence.trim())
/** Từ chưa xong kế tiếp trong nhóm, vòng lại từ đầu; -1 = không còn */
export function nextOpen({ page, current }: StudySession): number {
  const order = page.map((_, k) => (current + 1 + k) % page.length).filter((i) => i !== current)
  return order.find((i) => !page[i].turn.solved && !page[i].turn.grading) ?? -1
}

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
export function planItems(cards: Card[], kinds: StudyKind[]): StudyItem[] {
  const used: Record<StudyKind, number> = { listen: 0, vi: 0 }
  return shuffle(cards).map((card) => {
    const kind = shuffle(kinds.filter((k) => fits(card, k))).sort((a, b) => used[a] - used[b])[0]
    used[kind] += 1
    return { card, kind, writing: kind === 'vi' }
  })
}

const AGAIN_AFTER = 3 // từ sai quay lại sau ít nhất chừng này từ khác
const WORST: StudyResult[] = ['wrong', 'hint', 'ok']

const deal = (items: StudyItem[], atOnce: number) => ({
  page: items.slice(0, atOnce).map((item): StudyCard => ({ ...item, turn: NEW_TURN })),
  current: 0,
  queue: items.slice(atOnce),
})

/** Kết quả tới giờ, thêm các từ vừa làm xong trong nhóm */
function record({ page, results }: StudySession): StudySession['results'] {
  const done = page.filter((c) => c.turn.solved).map(({ card, writing, turn }) => {
    const before = results.find((r) => r.card.id === card.id)
    const wrote = writing ? turn.wrote === 'graded' : undefined
    const result: StudyResult = turn.missed ? 'wrong' : turn.hinted ? 'hint' : 'ok'
    return { card, result: WORST.find((r) => r === result || r === before?.result)!, wrote: wrote ?? before?.wrote }
  })
  return [...results.filter((r) => !done.some((d) => d.card.id === r.card.id)), ...done]
}

export const study = {
  start(userId: string, deckName: string, cards: Card[], { kinds, atOnce }: StudyChoice) {
    stopAi()
    set({
      userId, deckName, total: cards.length, atOnce, step: 0, ...deal(planItems(cards, kinds), atOnce),
      sentences: {}, results: [], threadId: crypto.randomUUID(), graded: 0,
    })
    void composeAhead()
  },

  /** Dừng giữa chừng: bỏ các từ chưa xong, vẫn xem được kết quả */
  finish() {
    stopAi()
    if (session) set({ ...session, results: record(session), page: [], queue: [] })
  },

  close() {
    stopAi()
    set(null)
  },

  /** Mở một từ khác trong nhóm, phần đang viết dở vẫn giữ */
  go(i: number) {
    if (session?.page[i]) set({ ...session, current: i })
  },

  type(i: number, text: string) {
    patchTurn(i, { text, note: '' })
  },

  write(i: number, sentence: string) {
    const turn = session?.page[i]?.turn
    patchTurn(i, { sentence, note: turn?.typed ? '' : turn?.note, error: '' }) // lời báo của ô gõ từ thì để nguyên
  },

  /** Mở hoặc đóng một gợi ý. Chữ cái thì mỗi lần mở thêm một chữ */
  hint(i: number, id: HintId) {
    const item = session?.page[i]
    if (!item) return
    const { opened, letters, typed, hinted } = item.turn
    const stay = id === 'letters' || id === 'sound'
    patchTurn(i, {
      opened: !opened.includes(id) ? [...opened, id] : stay ? opened : opened.filter((x) => x !== id),
      letters: id === 'letters' ? Math.min(letters + 1, maxLetters(item.card)) : letters,
      hinted: hinted || (!typed && id !== 'words' && id !== 'frame'),
    })
  },

  /** Nộp phần đang làm. false = chưa được, phải sửa lại */
  submit(i: number): boolean {
    const item = session?.page[i]
    if (!item || item.turn.solved || item.turn.grading) return true
    const { card, kind, writing, turn } = item
    const again = (note: string, missed = turn.missed) => {
      patchTurn(i, { note, missed })
      return false
    }
    if (!turn.typed) {
      if (!turn.text.trim()) return again(kind === 'listen' ? 'Gõ từ bạn nghe được.' : 'Gõ từ tiếng Anh trước đã.')
      if (!isRight(card, turn.text)) return again('Chưa đúng. Sửa lại, hoặc mở một gợi ý.', true)
      finishWord(i)
      // Đã viết sẵn câu thì chấm luôn, chưa thì dừng ở phần viết câu
      if (writing && isSentence(turn.sentence)) grade(i)
      return true
    }
    if (!isSentence(turn.sentence)) return again('Viết thành câu hoàn chỉnh, ít nhất 3 từ.')
    grade(i)
    return true
  },

  /** Nộp mọi từ đã viết mà chưa nộp; từ còn trống thì để yên */
  submitAll() {
    session?.page.forEach((item, i) => isDraft(item) && study.submit(i))
  },

  /** Xem đáp án của từ */
  reveal(i: number) {
    finishWord(i, { missed: true })
  },

  /** Phần viết câu: xem câu mẫu, bỏ qua, hoặc không chờ chấm nữa */
  endWriting(i: number, wrote: 'shown' | 'skipped') {
    patchTurn(i, { solved: true, wrote, grading: false, feedback: '', error: '', note: '' })
    if (job && !job.cards.some((c) => session?.page[c].turn.grading)) job.ctrl.abort()
  },

  /** Viết lại câu vừa được chấm, đã xem mẫu hoặc đã bỏ qua */
  rewrite(i: number) {
    patchTurn(i, { solved: false, wrote: '', feedback: '' })
  },

  /** Soạn lại câu tiếng Việt bị lỗi */
  recompose() {
    if (!session) return
    set({ ...session, sentences: madeOnly(session.sentences) })
    void composeAhead()
  },

  /** Sang nhóm sau. Từ sai quay lại sau vài từ khác, chỉ để gõ chứ không viết câu nữa */
  next() {
    if (!session) return
    stopGrading()
    const again = session.page.filter((c) => c.turn.missed).map(({ card, kind }) => ({ card, kind, writing: false }))
    const items = [...session.queue]
    items.splice(Math.max(AGAIN_AFTER, session.atOnce), 0, ...again)
    set({
      ...session, step: session.step + 1, results: record(session), sentences: madeOnly(session.sentences),
      ...deal(items, session.atOnce),
    })
    void composeAhead()
  },
}

function stopAi() {
  stopGrading()
  composing?.abort()
  composing = null
}

// ---------- Nhờ AI soạn câu tiếng Việt ----------
// Soạn trước cho cả nhóm đang học và vài từ kế tiếp, để sang nhóm sau không phải chờ.
let composing: AbortController | null = null

const madeOnly = (all: StudySession['sentences']) =>
  Object.fromEntries(Object.entries(all).filter(([, s]) => s !== 'failed'))

async function composeAhead() {
  if (composing) return // đang soạn, xong sẽ tự lấy các từ mới
  const mine = (composing = new AbortController())
  const tried = new Set<string>()
  while (composing === mine && session) {
    const need = [...session.page, ...session.queue.slice(0, GROUP)]
      .filter(({ card, writing }) => writing && !session!.sentences[card.id]).map(({ card }) => card)
    if (!need.length) break
    const batch = need.slice(0, GROUP)
    const made = await compose(batch, mine.signal)
    if (composing !== mine || !session) return
    const got: StudySession['sentences'] = {}
    if (!made) need.forEach((card) => (got[card.id] = 'failed')) // mất mạng hay hết lượt: khỏi hỏi tiếp
    else batch.forEach((card, k) => {
      const one = made[k] ?? (tried.has(card.id) ? 'failed' : null) // thiếu câu thì hỏi lại đúng một lần
      if (one) got[card.id] = one
      tried.add(card.id)
    })
    set({ ...session, sentences: { ...session.sentences, ...got } })
  }
  if (composing === mine) composing = null
}

const SCENES = [
  'trường học', 'công việc', 'gia đình', 'sức khỏe', 'môi trường', 'công nghệ', 'du lịch', 'thể thao', 'giao thông',
  'mua sắm', 'tin tức', 'thành phố', 'tiền bạc', 'ăn uống', 'thời tiết', 'phim ảnh', 'khoa học', 'bạn bè',
]

/** null = không hỏi được AI; câu nào AI trả sai mẫu thì phần đó là null */
async function compose(cards: Card[], signal: AbortSignal): Promise<(StudySentence | null)[] | null> {
  const scenes = shuffle(SCENES) // mỗi lần học một bối cảnh khác, để không gặp lại câu cũ
  const message = `Cho mình câu tiếng Việt để luyện viết lại bằng tiếng Anh, mỗi câu luyện một từ:
${cards.map((card, i) => `[${i + 1}] ${aboutWord(card, 120)}. Gợi ý bối cảnh: ${scenes[i]}`).join('\n')}

Mỗi từ trả lời đúng mẫu sau, không thêm gì khác:
[1]
Việt: Thuế cao có thể răn đe người dân mua thuốc lá.
Anh: High taxes can **deter** people from buying cigarettes.
Từ khó: thuế = taxes; thuốc lá = cigarettes

Câu tiếng Việt phải tự nhiên, không quá dài, có đúng nghĩa đã cho của từ; bối cảnh gượng thì đổi. Câu tiếng Anh dịch sát câu tiếng Việt, đúng ngữ pháp, từ đang luyện được chia đúng dạng và in đậm. Từ khó là 2-3 từ khác trong câu, không gồm từ đang luyện. Không thêm khối vocab.`
  // Dùng một cuộc trò chuyện tạm rồi xóa, để lịch sử chỉ còn các câu đã chấm
  const threadId = crypto.randomUUID()
  try {
    const reply = await sendMessage({ threadId, messageId: crypto.randomUUID(), message }, () => {}, signal)
    const made = splitReply(reply.content, cards.length, true).map(parseSentence)
    if (reply.data?.cut) made[made.map(Boolean).lastIndexOf(true)] = null // câu cuối có thể dở dang
    return made
  } catch {
    return null
  } finally {
    void deleteThread(threadId).then(chat.refreshThreads, () => {})
  }
}

function parseSentence(part: string): StudySentence | null {
  // AI có lúc viết cả ba mục trên một dòng, hoặc để từ khó xuống dòng thành danh sách
  const line = (name: string) =>
    part.match(new RegExp(`(?:^|[\\s*|-])${name}\\**\\s*:([^]*?)(?=[\\s*|-]+(?:Việt|Anh|Từ khó)\\**\\s*:|$)`))?.[1]
      .replace(/^\**\s*/, '').trim() ?? ''
  const plain = (text: string) => text.replace(/\*\*/g, '').trim()
  const en = line('Anh').split('\n')[0].trim()
  const vi = plain(line('Việt').split('\n')[0])
  if (!vi || !/\*\*.+?\*\*/.test(en)) return null
  const inEnglish = (text: string) => plain(en).toLowerCase().includes(text.toLowerCase())
  const words = line('Từ khó').split(/[;,\n]/).map((pair) => pair.split(/\s*[=:→]\s*/).map((x) => plain(x).replace(/^[-•\s]+|[.\s]+$/g, '')))
    .filter((pair) => pair.length === 2 && pair[0] && pair[1])
    .map(([a, b]) => (inEnglish(b) || !inEnglish(a) ? { vi: a, en: b } : { vi: b, en: a })) // AI có lúc viết ngược hai vế
    .filter((word) => inEnglish(word.en))
  return { vi, en, words }
}

// ---------- Nhờ AI chấm câu ----------
// Máy chủ chỉ nhận từng tin một trong một cuộc trò chuyện và AI có hạn mức mỗi phút, nên các
// câu xếp hàng: đang chấm mà có thêm câu thì lượt sau gộp tới GROUP câu, chấm chung một lần.
let waiting: { i: number; alone?: boolean }[] = []
let job: { cards: number[]; ctrl: AbortController } | null = null // lượt đang chấm
let sent: { id: string; text: string } | null = null // gửi lại đúng tin cũ thì máy chủ không tạo tin trùng

function stopGrading() {
  job?.ctrl.abort()
  job = null
  waiting = []
  sent = null
}

function grade(i: number) {
  patchTurn(i, { grading: true, feedback: '', error: '', note: '' })
  waiting.push({ i })
  // Đợi hết lần bấm này, để các câu nộp cùng lúc được chấm chung
  queueMicrotask(() => !job && void gradeWaiting())
}

const grading = (i: number) => session?.page[i]?.turn.grading === true
const requestFor = (cards: number[]) =>
  gradeRequest(cards.map((i) => {
    const { card, turn } = session!.page[i]
    const given = session!.sentences[card.id]
    return { card, mine: turn.sentence, given: given === 'failed' ? undefined : given }
  }))

async function gradeWaiting() {
  for (;;) {
    waiting = waiting.filter(({ i }) => grading(i)) // có câu vừa bị bỏ qua
    const first = waiting.shift()
    if (!first) return
    const cards = [first.i]
    while (!first.alone && cards.length < GROUP && waiting.length && !waiting[0].alone) {
      if (requestFor([...cards, waiting[0].i]).length > MAX_MESSAGE) break
      cards.push(waiting.shift()!.i)
    }
    const mine = (job = { cards, ctrl: new AbortController() })
    await gradeTogether(cards, mine.ctrl.signal, () => job === mine)
    if (job !== mine) return // đã sang nhóm khác
    job = null
  }
}

async function gradeTogether(cards: number[], signal: AbortSignal, here: () => boolean) {
  const { threadId, deckName } = session!
  const text = requestFor(cards)
  if (sent?.text !== text) sent = { id: crypto.randomUUID(), text }
  const show = (k: number, patch: Partial<Turn>) => grading(cards[k]) && patchTurn(cards[k], patch)
  let full = ''
  try {
    const reply = await sendMessage({ threadId, messageId: sent.id, message: text }, (part) => {
      full += part
      if (here()) splitReply(full, cards.length).forEach((feedback, k) => show(k, { feedback }))
    }, signal)
    if (!here()) return
    sent = null
    const parts = splitReply(reply.content, cards.length)
    if (reply.data?.cut && cards.length > 1) parts[parts.map(Boolean).lastIndexOf(true)] = '' // phần cuối bị cắt dở
    parts.forEach((feedback, k) => {
      if (feedback) return show(k, { grading: false, solved: true, wrote: 'graded', feedback })
      if (cards.length === 1) return show(k, { grading: false, error: 'server' })
      show(k, { feedback: '' })
      waiting.push({ i: cards[k], alone: true }) // AI bỏ sót câu này: chấm riêng
    })
    const first = !session!.graded
    set({ ...session!, graded: session!.graded + 1 })
    // Máy chủ đặt tên theo tin đầu tiên (một lời nhờ chấm dài): đổi sang tên dễ tìm
    if (first) await renameThread(threadId, `Học từ vựng · ${deckName}`.slice(0, 60)).catch(() => {})
    void chat.refreshThreads()
  } catch (e) {
    if (here()) cards.forEach((_, k) => show(k, { grading: false, feedback: '', error: e instanceof ChatError ? e.code : 'server' }))
  }
}

/** Tách câu trả lời chung thành từng phần [1], [2]…; phần nào chưa có thì để trống */
function splitReply(full: string, count: number, marked = count > 1): string[] {
  if (!marked) return [full]
  const parts = Array<string>(count).fill('')
  const marks = [...full.matchAll(/^[\s*#-]*\[(\d+)\]\**[:.]?\**\s*/gm)]
  marks.forEach((m, k) => {
    const no = Number(m[1]) - 1
    if (no in parts && !parts[no]) parts[no] = full.slice(m.index + m[0].length, marks[k + 1]?.index).replace(/\n\s*\[\d*$/, '').trim()
  })
  return parts
}

/** "deter" (v, răn đe) */
function aboutWord(card: Card, max: number): string {
  const { pos, text } = meaningOf(card)
  const about = [pos, text.replace(/\s+/g, ' ')].filter(Boolean).join(', ').slice(0, max)
  return `“${card.word.trim().slice(0, 100)}”${about ? ` (${about})` : ''}`
}

function gradeRequest(items: { card: Card; mine: string; given?: StudySentence }[]): string {
  const parts = items.map(({ card, mine, given }) => [
    `${aboutWord(card, 200)}.`,
    ...(given ? [`Câu tiếng Việt: ${given.vi}`, `Câu mẫu: ${given.en.replace(/\*\*/g, '')}`] : []),
    `Câu của mình: ${mine.replace(/\s+/g, ' ').trim()}`,
  ].join('\n'))
  const compare = items.some((x) => x.given)
  // Bắt dịch ngược và đối chiếu trước khi cho điểm: để điểm lên đầu thì AI hay cho 10 cả câu sai ý
  const steps = [
    ...(compare ? ['**Câu của bạn nghĩa là:** dịch sát câu của mình sang tiếng Việt, rồi so với câu tiếng Việt đã cho: ý nào thiếu, thừa hoặc khác thì nêu ra, không có thì ghi “đủ ý”.'] : []),
    `**Điểm: x/10** và một câu nhận xét, nói rõ mình dùng từ này đúng nghĩa, đúng cách chưa.${compare ? ' Thiếu hoặc sai ý thì không quá 8 điểm; đủ ý và đúng ngữ pháp thì 9-10 điểm, dù diễn đạt khác câu mẫu.' : ''}`,
    `Câu đã sửa${compare ? ' cho đúng và đủ ý' : ''}, rồi từng lỗi kèm lý do. Câu đã đúng${compare ? ' và đủ ý' : ''} thì chỉ cần nói là đúng.`,
    'Một cách viết tự nhiên hơn, vẫn dùng từ này, kèm nghĩa tiếng Việt.',
  ]
  const ask = items.length > 1
    ? `Chấm riêng từng câu mình viết bằng tiếng Anh, mỗi câu phải dùng một từ cho sẵn.
${parts.map((part, i) => `[${i + 1}] Từ ${part}`).join('\n')}

Chấm lần lượt đủ ${items.length} câu. Mỗi câu mở đầu bằng một dòng chỉ ghi số của câu đó, như [1], rồi trả lời ngắn gọn, đúng thứ tự sau:`
    : `Chấm câu mình viết bằng tiếng Anh, phải dùng từ ${parts[0]}

Trả lời ngắn gọn, đúng thứ tự sau:`
  return `${ask}
${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}
Không thêm khối vocab.`
}

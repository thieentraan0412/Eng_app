import rawDict from '../data/dictionary.json'
import { shortPos } from './enrich'

// ============================================================
// TranslationService — tra từ Anh→Việt bằng từ điển tĩnh (offline).
// Từ điển đóng gói kèm app (dictionary.json), nạp vào bộ nhớ.
// Đây là OfflineDictionaryProvider mặc định (xem thiết kế Mục 5.5).
// ============================================================

export interface DictEntry {
  phonetic?: string
  pos?: string
  vi: string
}

const dict = rawDict as Record<string, DictEntry>
const TRANSLATE_TIMEOUT_MS = 6000

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS)
  try {
    return await fetch(url, { signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

export interface TranslateResult {
  word: string
  phonetic?: string
  pos?: string
  vi: string | null // null nếu không tìm thấy
}

// Chuẩn hóa: bỏ khoảng trắng thừa, hạ chữ thường, bỏ dấu câu ở đầu/cuối
function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '')
}

// ---------- Nhận diện tên riêng và tiếng của chữ nhập ----------

// Tách thành từng tiếng, bỏ dấu câu ở hai đầu mỗi tiếng.
function wordsOf(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean)
}

// Một tiếng trông như TÊN RIÊNG hoặc VIẾT TẮT:
//  - hoa chữ đầu: John, Hà, Nội, Google
//  - hoa toàn bộ: NASA, WHO, TP
//  - có chữ số: Covid-19, iPhone15
const PROPER_TOKEN = /^(?:\p{Lu}[\p{L}\p{M}'’-]*|[\p{L}\p{M}'’-]*\p{N}[\p{L}\p{M}\p{N}'’-]*)$/u

export function isProperNoun(word: string): boolean {
  const w = word.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  return w.length > 0 && PROPER_TOKEN.test(w)
}

// Cả chuỗi chỉ gồm tên riêng/viết tắt: "Hà Nội", "New York", "Nguyễn Văn A".
export function isAllProperNouns(text: string): boolean {
  const words = wordsOf(text)
  return words.length > 0 && words.every(isProperNoun)
}

// Chữ có dấu hay không. Xét trên dạng ĐÃ TÁCH DẤU (NFD): lúc đó mọi dấu mũ, dấu
// móc và 5 thanh của tiếng Việt đều tách ra thành ký tự tổ hợp \p{Mn}; riêng đ
// không tách nên phải kể riêng. Dùng \p{Mn} thay vì liệt kê từng dấu để khỏi đặt
// ký tự tổ hợp trần trong mã nguồn — nhìn vào không thấy, rất dễ hỏng khi sửa.
const VI_MARKS = /[đĐ]|\p{Mn}/u

export function hasVietnameseMarks(text: string): boolean {
  return VI_MARKS.test(text.normalize('NFD'))
}

// Dịch vụ trả lại ĐÚNG CHỮ GỐC thì có hai khả năng rất khác nhau:
//  - một tiếng lạ (gõ sai, ký hiệu) -> đúng là không dịch được
//  - cụm/câu, hoặc tên riêng -> giữ nguyên chính là bản dịch đúng
//    ("Hà Nội" sang tiếng Anh vẫn là "Hà Nội"; một câu vốn đã là tiếng đích
//     thì không có gì để đổi)
function keepAsIs(source: string): boolean {
  const words = wordsOf(source)
  if (words.length === 0) return false
  if (words.length > 1) return true
  return isProperNoun(words[0])
}

export function translate(text: string): TranslateResult {
  const word = normalize(text)
  const entry = dict[word]
  return {
    word,
    phonetic: entry?.phonetic,
    pos: entry?.pos,
    vi: entry?.vi ?? null,
  }
}

// Kiểm tra 1 chuỗi có phải "một từ đơn" không (để quyết định tra từ hay dịch cụm)
export function isSingleWord(text: string): boolean {
  return normalize(text).length > 0 && !/\s/.test(text.trim())
}

// Bỏ dấu câu dính ở hai đầu từ khi bôi chữ ("accessible," -> "accessible"). Khác
// normalize ở chỗ giữ hoa/thường và chữ có dấu ("được" không bị gọt còn "c").
export function bareWord(text: string): string {
  return wordsOf(text).join(' ') || text.trim()
}

// Kết quả dịch có kèm LÝ DO khi không ra chữ.
//
// Trả về null gộp chung hai chuyện khác hẳn nhau: mất mạng, và từ vốn không có
// nghĩa (dịch vụ trả lời bình thường nhưng đưa lại đúng chữ gốc — từ gõ sai,
// tên riêng, viết tắt). Gộp lại thì màn hình báo "kiểm tra kết nối mạng" cho cả
// hai, sai hẳn bản chất ở trường hợp thứ hai.
export type TranslateOutcome =
  // unchanged = dịch vụ trả lại nguyên văn và đó là kết quả đúng (tên riêng,
  // hoặc câu vốn đã là tiếng đích) — màn hình cần nói rõ vì sao chữ không đổi.
  | { status: 'ok'; text: string; unchanged?: boolean }
  | { status: 'no-meaning' } // gọi được dịch vụ, nhưng không có nghĩa nào khác chữ gốc
  | { status: 'unreachable' } // không dịch vụ nào trả lời

// reached = dịch vụ có trả lời tử tế (dù nghĩa có dùng được hay không)
// echo    = dịch vụ trả lại đúng chữ gốc (giữ lại để outcomeOf quyết định)
// limited = dịch vụ từ chối vì đã hết lượt miễn phí trong ngày
type RawTranslation = { reached: boolean; text: string | null; echo?: string; limited?: boolean }

function outcomeOf(source: string, ...tries: RawTranslation[]): TranslateOutcome {
  for (const t of tries) if (t.text) return { status: 'ok', text: t.text }
  const echoed = tries.find((t) => t.echo)
  if (echoed?.echo && keepAsIs(source))
    return { status: 'ok', text: echoed.echo, unchanged: true }
  return tries.some((t) => t.reached) ? { status: 'no-meaning' } : { status: 'unreachable' }
}

// Dịch online — dịch được mọi từ và cả câu. Cần internet.
// Ưu tiên Google Translate (đáng tin cả với từ đơn), dự phòng MyMemory.
export async function translateOnlineDetailed(text: string): Promise<TranslateOutcome> {
  const google = await googleTranslateRaw(text)
  if (google.text) return { status: 'ok', text: google.text }
  return outcomeOf(text, google, await myMemoryRaw(text, 'en|vi'))
}

// Dịch bằng ĐÚNG MỘT nguồn, không dự phòng chéo: khối ghi "Google" thì chữ bên trong
// phải là của Google.
export async function translateWithGoogle(text: string): Promise<TranslateOutcome> {
  return outcomeOf(text, await googleTranslateRaw(text))
}

/** Dịch nhiều cụm ngắn trong một lượt hỏi; không dịch được thì là undefined */
export async function translateLines(lines: string[]): Promise<(string | undefined)[]> {
  if (!lines.length) return []
  const { text } = await googleTranslateRaw(lines.join('\n'))
  const out = (text ?? '').split('\n').map((s) => s.trim())
  return lines.map((line, i) =>
    out.length === lines.length && out[i] && out[i].toLowerCase() !== line.toLowerCase() ? out[i].toLowerCase() : undefined)
}

// Cùng một từ, dịch ở vai động từ ("to X") và danh từ ("the X"). Bản dịch chính không kèm
// từ loại; so với hai bản này thì biết nó thuộc loại nào (xem meaningPos.ts).
export async function translateAsVerbAndNoun(
  word: string,
): Promise<{ verb: string; noun: string } | null> {
  const { text } = await googleTranslateRaw(`to ${word}\nthe ${word}`)
  const [verb, noun] = (text ?? '').split('\n').map((line) => line.trim())
  return verb && noun ? { verb: verb.replace(/^để /i, ''), noun } : null
}

// Dịch các từ đồng nghĩa của `base` trong MỘT lượt hỏi. Mỗi dòng đặt từ gốc đứng trước để
// Google hiểu đúng nét nghĩa: "happy, content" ra "hài lòng", còn "content" đứng một mình ra
// "nội dung". Trả null nếu không gọi được; từ nào không tách ra được nghĩa thì là undefined.
export async function translateAlongside(
  base: string,
  items: { word: string; pos: string }[],
): Promise<(string | undefined)[] | null> {
  // Từ gốc là dạng đã chia thì "to abandoned, to leave" sai ngữ pháp, Google dễ hiểu lạc.
  // Bất quy tắc: dùng nguyên mẫu (went -> go); đuôi -ed/-ing: mượn một động từ đồng nghĩa khác.
  const stem = base.replace(/(?:ed|ing)$/, '')
  const inflected = stem !== base && stem.length >= 3 && /[aeiouy]/.test(stem) // không tính "bring"
  const verbs = items.filter((x) => x.pos === 'v').map((x) => x.word)
  const verbBeside = (word: string) =>
    IRREGULAR[base] ?? ((inflected && verbs.find((v) => v !== word)) || base)
  const line = ({ word, pos }: { word: string; pos: string }) =>
    pos === 'v' ? `to ${verbBeside(word)}, to ${word}` : pos === 'n' ? `the ${base}, the ${word}` : `${base}, ${word}`
  const { text } = await googleTranslateRaw(items.map(line).join('\n'))
  const lines = (text ?? '').split('\n')
  if (lines.length !== items.length) return null
  return lines.map((translated, i) => {
    const comma = translated.lastIndexOf(',')
    const vi = translated.slice(comma + 1).trim().replace(/^để /i, '').replace(/[.;]+$/, '').toLowerCase()
    return comma > 0 && vi && !vi.includes(items[i].word) ? vi : undefined
  })
}

// Trả null nếu lỗi/không dịch được (kể cả khi API trả lại đúng từ gốc tiếng Anh).
// Nơi gọi hàm này cần MỘT NGHĨA để lưu vào từ vựng/câu, nên bản giữ nguyên văn
// (unchanged) cũng coi như không có nghĩa.
export async function translateOnline(text: string): Promise<string | null> {
  const outcome = await translateOnlineDetailed(text)
  return outcome.status === 'ok' && !outcome.unchanged ? outcome.text : null
}

// Tra ĐA NGHĨA online — dùng chế độ từ điển của Google (dt=bd):
// trả về nhiều nghĩa tiếng Việt, gom theo từ loại. Cần internet.
export interface OnlineSense {
  vi: string
  pos?: string // từ loại (tiếng Anh: noun, verb…) nếu API trả về
}

// Động từ bất quy tắc: dạng chia -> nguyên mẫu (để tra nghĩa verb của "paid", "wound"…)
const IRREGULAR: Record<string, string> = {
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  does: 'do', has: 'have', goes: 'go', began: 'begin', begun: 'begin', bent: 'bend',
  bit: 'bite', bitten: 'bite', blew: 'blow', blown: 'blow', broke: 'break', broken: 'break',
  brought: 'bring', built: 'build', bought: 'buy', caught: 'catch', chose: 'choose',
  chosen: 'choose', came: 'come', cost: 'cost', cut: 'cut', did: 'do', done: 'do',
  drew: 'draw', drawn: 'draw', drank: 'drink', drunk: 'drink', drove: 'drive',
  driven: 'drive', ate: 'eat', eaten: 'eat', fell: 'fall', fallen: 'fall', fed: 'feed',
  felt: 'feel', fought: 'fight', found: 'find', flew: 'fly', flown: 'fly',
  forgot: 'forget', forgotten: 'forget', froze: 'freeze', frozen: 'freeze', got: 'get',
  gotten: 'get', gave: 'give', given: 'give', went: 'go', gone: 'go', grew: 'grow',
  grown: 'grow', hung: 'hang', had: 'have', heard: 'hear', hid: 'hide', hidden: 'hide',
  hit: 'hit', held: 'hold', hurt: 'hurt', kept: 'keep', knew: 'know', known: 'know',
  laid: 'lay', led: 'lead', learnt: 'learn', left: 'leave', lent: 'lend', lay: 'lie',
  lain: 'lie', lit: 'light', lost: 'lose', made: 'make', meant: 'mean', met: 'meet',
  paid: 'pay', put: 'put', quit: 'quit', rode: 'ride', ridden: 'ride', rang: 'ring',
  rung: 'ring', rose: 'rise', risen: 'rise', ran: 'run', said: 'say', saw: 'see',
  seen: 'see', sold: 'sell', sent: 'send', set: 'set', shook: 'shake', shaken: 'shake',
  shone: 'shine', shot: 'shoot', showed: 'show', shown: 'show', shut: 'shut',
  sang: 'sing', sung: 'sing', sank: 'sink', sunk: 'sink', sat: 'sit', slept: 'sleep',
  spoke: 'speak', spoken: 'speak', spent: 'spend', stood: 'stand', stole: 'steal',
  stolen: 'steal', stuck: 'stick', struck: 'strike', swam: 'swim', swum: 'swim',
  swung: 'swing', took: 'take', taken: 'take', taught: 'teach', tore: 'tear',
  torn: 'tear', told: 'tell', thought: 'think', threw: 'throw', thrown: 'throw',
  understood: 'understand', woke: 'wake', woken: 'wake', wore: 'wear', worn: 'wear',
  wove: 'weave', woven: 'weave', won: 'win', wound: 'wind', wrote: 'write',
  written: 'write', sought: 'seek', spread: 'spread', dealt: 'deal', dug: 'dig',
  fled: 'flee', bore: 'bear', borne: 'bear', beat: 'beat', beaten: 'beat',
}

// Đoán TỪ GỐC (lemma) của một dạng chia + từ loại kỳ vọng cho mỗi ứng viên.
// VD: paid -> [pay, v] · cocoons -> [cocoon, n/v] · landed -> [land, v]
function lemmaCandidates(word: string): { lemma: string; pos: string[] }[] {
  const w = normalize(word)
  const out: { lemma: string; pos: string[] }[] = []
  const push = (lemma: string, pos: string[]) => {
    if (lemma.length >= 2 && lemma !== w && !out.some((x) => x.lemma === lemma))
      out.push({ lemma, pos })
  }
  // Ưu tiên ứng viên có trong từ điển offline (chắc chắn là từ thật)
  const best = (cands: string[]) => cands.find((c) => dict[c]) ?? cands[0]

  if (IRREGULAR[w]) push(IRREGULAR[w], ['v'])
  if (w.endsWith('ied')) push(w.slice(0, -3) + 'y', ['v']) // studied -> study
  else if (w.endsWith('ed')) {
    const base = w.slice(0, -2)
    const undouble = /(.)\1$/.test(base) ? base.slice(0, -1) : base // stopped -> stop
    push(best([base, w.slice(0, -1), undouble]), ['v']) // landed/loved/stopped
  }
  if (w.endsWith('ing')) {
    const base = w.slice(0, -3)
    const undouble = /(.)\1$/.test(base) ? base.slice(0, -1) : base // running -> run
    push(best([base, base + 'e', undouble]), ['v']) // weaving -> weave
  }
  if (w.endsWith('ies')) push(w.slice(0, -3) + 'y', ['n', 'v']) // stories -> story
  else if (w.endsWith('es')) push(best([w.slice(0, -1), w.slice(0, -2)]), ['n', 'v'])
  else if (w.endsWith('s') && !w.endsWith('ss')) push(w.slice(0, -1), ['n', 'v'])
  return out
}

// Cùng một từ thường được tra đa nghĩa hai lần gần như cùng lúc (thẻ dịch khi bôi
// chữ gọi hàm này, lookupWordDetails cũng gọi). Endpoint gtx của Google chặn IP
// gửi quá dày (HTTP 429), nên dùng chung một request. Chỉ giữ kết quả có nghĩa:
// mảng rỗng có thể là lỗi mạng -> lần sau tra lại. Trả bản sao để nơi gọi sửa
// mảng thoải mái mà không làm hỏng cache.
const sensesCache = new Map<string, Promise<OnlineSense[]>>()
const SENSES_CACHE_MAX = 300

export function translateSenses(word: string): Promise<OnlineSense[]> {
  let request = sensesCache.get(word)
  if (!request) {
    request = lookupSenses(word).then((list) => {
      if (!list.length) sensesCache.delete(word)
      return list
    })
    sensesCache.set(word, request)
    if (sensesCache.size > SENSES_CACHE_MAX) {
      const oldest = sensesCache.keys().next().value
      if (oldest !== undefined) sensesCache.delete(oldest)
    }
  }
  return request.then((list) => [...list])
}

async function lookupSenses(word: string): Promise<OnlineSense[]> {
  const senses = await fetchSensesRaw(word)

  // Từ đang tra là DẠNG CHIA (paid, cocoons, landed…) -> Google thường thiếu
  // từ loại gốc. Bổ sung nghĩa của TỪ GỐC cho các từ loại còn thiếu.
  const have = new Set(senses.filter((s) => s.pos).map((s) => shortPos(s.pos!)))
  // Khi API đã nhận diện được dạng đang tra, không suy thêm POS từ hậu tố. Một từ
  // hoàn chỉnh như does/news/morning vẫn có thể trông giống dạng chia và dẫn tới
  // lemma sai; phần chi tiết sẽ dùng mục từ chính xác từ Dictionary API.
  if (have.size > 0) return senses
  for (const c of lemmaCandidates(word).slice(0, 2)) {
    const missing = c.pos.filter((p) => !have.has(p))
    if (missing.length === 0) continue
    const extra = (await fetchSensesRaw(c.lemma)).filter(
      (s) => s.pos && missing.includes(shortPos(s.pos)),
    )
    for (const s of extra) have.add(shortPos(s.pos!))
    senses.push(...extra)
  }
  return senses
}

// Một lượt hỏi lấy cả bảng nghĩa (dt=bd) lẫn các nhóm từ đồng nghĩa (dt=ss), giữ lại cho
// hai nơi cùng dùng. null = không gọi được.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const googleDictCache = new Map<string, Promise<any[] | null>>()

function googleDictionary(word: string) {
  let request = googleDictCache.get(word)
  if (!request) {
    request = fetchWithTimeout(
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&dt=bd&dt=ss&q=' +
        encodeURIComponent(word),
    )
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!Array.isArray(data)) googleDictCache.delete(word)
        return Array.isArray(data) ? data : null
      })
    googleDictCache.set(word, request)
    if (googleDictCache.size > SENSES_CACHE_MAX) {
      const oldest = googleDictCache.keys().next().value
      if (oldest !== undefined) googleDictCache.delete(oldest)
    }
  }
  return request
}

// Từ đồng nghĩa Google liệt kê, theo từ loại, giữ thứ tự. Bỏ các nhóm Google gắn nhãn cổ,
// hiếm, văn chương, suồng sã. null = không gọi được.
export async function googleSynonyms(word: string): Promise<{ word: string; pos: string }[] | null> {
  const data = await googleDictionary(word)
  if (!data) return null
  const out: { word: string; pos: string }[] = []
  // data[11] = [[từ loại, [[[từ, từ, …], mã, [nhãn]?], …], …], …]
  for (const block of Array.isArray(data[11]) ? data[11] : []) {
    if (typeof block?.[0] !== 'string' || !Array.isArray(block[1])) continue
    for (const set of block[1])
      if (Array.isArray(set?.[0]) && !set[2])
        for (const w of set[0]) if (typeof w === 'string') out.push({ word: w, pos: shortPos(block[0]) })
  }
  return out
}

async function fetchSensesRaw(word: string): Promise<OnlineSense[]> {
  try {
    const data = await googleDictionary(word)
    if (!data) return []

    const senses: OnlineSense[] = []
    const seen = new Set<string>()
    // data[1] = khối từ điển: [[từ loại, [nghĩa 1, nghĩa 2, …], …], …]
    if (Array.isArray(data?.[1])) {
      for (const block of data[1]) {
        const pos = typeof block?.[0] === 'string' ? block[0] : undefined
        const terms: unknown[] = Array.isArray(block?.[1]) ? block[1] : []
        for (const t of terms) {
          if (typeof t !== 'string') continue
          const vi = t.trim().normalize('NFC')
          // Một nghĩa có thể hợp lệ ở nhiều từ loại (ví dụ vừa là noun vừa là verb).
          // Chỉ khử trùng lặp bên trong cùng nhóm POS để không làm mất nhóm phía sau.
          const key = `${pos ? shortPos(pos) : ''}:${vi.toLowerCase()}`
          if (!vi || seen.has(key)) continue
          seen.add(key)
          senses.push({ vi, pos })
        }
      }
    }
    // Từ không có trong từ điển (hiếm) -> dùng bản dịch chính làm 1 nghĩa
    if (!senses.length && Array.isArray(data?.[0])) {
      const vi = accept(
        data[0].map((s: unknown[]) => (typeof s?.[0] === 'string' ? s[0] : '')).join(''),
        word,
      )
      if (vi) senses.push({ vi })
    }
    return senses
  } catch {
    return []
  }
}

// Gom các nghĩa online theo từ loại rút gọn (n, v, adj…) — giữ thứ tự API trả về
export interface PosSenses {
  pos: string // đã rút gọn: n, v, adj, adv…
  vis: string[] // các nghĩa tiếng Việt của từ loại đó
}
export function groupSensesByPos(senses: OnlineSense[]): PosSenses[] {
  const map = new Map<string, string[]>()
  for (const s of senses) {
    if (!s.pos) continue
    const p = shortPos(s.pos)
    const arr = map.get(p) ?? []
    if (!arr.includes(s.vi)) arr.push(s.vi)
    map.set(p, arr)
  }
  return [...map.entries()].map(([pos, vis]) => ({ pos, vis }))
}

// Coi như "không dịch được" nếu kết quả rỗng hoặc y hệt đầu vào (API trả lại từ gốc)
function accept(vi: string | undefined | null, src: string): string | null {
  if (typeof vi !== 'string') return null
  const t = vi.trim()
  if (!t || t.toLowerCase() === src.trim().toLowerCase()) return null
  return t
}

// Gói một câu trả lời của dịch vụ thành RawTranslation. Khác accept ở chỗ KHÔNG
// vứt bỏ bản giữ nguyên văn mà ghi vào echo, để outcomeOf còn phân biệt được
// "tên riêng / câu đã đúng tiếng" với "gõ sai, không có nghĩa".
function raw(value: string | undefined | null, src: string): RawTranslation {
  if (typeof value !== 'string') return { reached: true, text: null }
  const t = value.trim()
  if (!t) return { reached: true, text: null }
  if (t.toLowerCase() === src.trim().toLowerCase()) return { reached: true, text: null, echo: t }
  return { reached: true, text: t }
}

// Google Translate (endpoint gtx miễn phí, không cần key, có CORS)
async function googleTranslateRaw(text: string): Promise<RawTranslation> {
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=' +
      encodeURIComponent(text)
    const res = await fetchWithTimeout(url)
    if (!res.ok) return { reached: false, text: null }
    const data = await res.json()
    // data[0] = danh sách các đoạn [đoạnDịch, đoạnGốc, …] -> nối lại thành câu
    const segs = data?.[0]
    if (!Array.isArray(segs)) return { reached: false, text: null }
    const vi = segs.map((s: unknown[]) => (typeof s?.[0] === 'string' ? s[0] : '')).join('')
    return raw(vi, text)
  } catch {
    return { reached: false, text: null }
  }
}

// MyMemory — API công khai, không cần key: tối đa 500 ký tự mỗi lần gọi và 5.000
// ký tự mỗi ngày cho một địa chỉ mạng.
const MYMEMORY_MAX_CHARS = 500

// onlyprivate + mt: chỉ lấy bản dịch máy. Mặc định MyMemory ưu tiên kho câu do
// người dùng góp, từ đơn và cụm ngắn hay ra nghĩa sai hẳn ("accessible" -> "dấu phẩy").
async function myMemoryRaw(text: string, langpair: 'en|vi' | 'vi|en'): Promise<RawTranslation> {
  try {
    const parts = await Promise.all(
      splitForMyMemory(text).map(async (part) => {
        const url =
          'https://api.mymemory.translated.net/get?mt=1&onlyprivate=1&q=' +
          encodeURIComponent(part) +
          '&langpair=' +
          langpair
        const res = await fetchWithTimeout(url)
        const data = await res.json().catch(() => null)
        const translated: unknown = data?.responseData?.translatedText
        // Khi từ chối, MyMemory vẫn có thể trả HTTP 200 và đặt câu báo lỗi vào chính
        // chỗ của bản dịch -> phải xem responseStatus, đừng tưởng đó là nghĩa.
        const limited =
          res.status === 429 ||
          data?.quotaFinished === true ||
          (typeof translated === 'string' && translated.startsWith('MYMEMORY WARNING'))
        const ok = res.ok && !limited && Number(data?.responseStatus) === 200
        return { limited, text: ok && typeof translated === 'string' ? translated.trim() : null }
      }),
    )
    if (parts.some((p) => p.limited)) return { reached: false, text: null, limited: true }
    // Thiếu một đoạn thì bỏ cả bài: bản dịch cụt mà trông như đủ còn tệ hơn báo lỗi
    if (parts.some((p) => p.text === null)) return { reached: false, text: null }
    return raw(parts.map((p) => p.text).join(' '), text)
  } catch {
    return { reached: false, text: null }
  }
}

// Cắt đoạn dài thành các phần vừa giới hạn: ưu tiên cuối câu, rồi tới khoảng trắng.
function splitForMyMemory(text: string): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > MYMEMORY_MAX_CHARS) {
    const head = rest.slice(0, MYMEMORY_MAX_CHARS)
    const sentenceEnd = Math.max(...['. ', '! ', '? ', '\n'].map((mark) => head.lastIndexOf(mark)))
    const at = sentenceEnd > 0 ? sentenceEnd + 1 : head.lastIndexOf(' ')
    const end = at > 0 ? at : MYMEMORY_MAX_CHARS
    parts.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  return rest ? [...parts, rest] : parts
}

// ---------- Dịch NGƯỢC: Việt -> Anh (dùng khi import câu tiếng Việt) ----------
// Cần internet. Bản có lý do khi không ra chữ — xem TranslateOutcome.
export async function translateToEnglishDetailed(text: string): Promise<TranslateOutcome> {
  const [google, memory] = await Promise.all([googleTranslateVERaw(text), myMemoryRaw(text, 'vi|en')])
  return outcomeOf(text, google, memory)
}

// Trả null nếu lỗi/không dịch được. Bản giữ nguyên văn (unchanged) cũng coi như
// không có nghĩa — xem ghi chú ở translateOnline.
export async function translateToEnglish(text: string): Promise<string | null> {
  const outcome = await translateToEnglishDetailed(text)
  return outcome.status === 'ok' && !outcome.unchanged ? outcome.text : null
}

async function googleTranslateVERaw(text: string): Promise<RawTranslation> {
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=vi&tl=en&dt=t&q=' +
      encodeURIComponent(text)
    const res = await fetchWithTimeout(url)
    if (!res.ok) return { reached: false, text: null }
    const data = await res.json()
    const segs = data?.[0]
    if (!Array.isArray(segs)) return { reached: false, text: null }
    const en = segs.map((s: unknown[]) => (typeof s?.[0] === 'string' ? s[0] : '')).join('')
    return raw(en, text)
  } catch {
    return { reached: false, text: null }
  }
}

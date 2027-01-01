import { hasVietnameseMarks } from './translation'

// ============================================================
// Từ loại của TỪNG TỪ trong một cụm: "widespread deforestation" -> adj + n.
//   - Chạy ngay trong máy (thư viện compromise), không tốn lượt hỏi Google hay AI.
//   - compromise học từ câu đầy đủ nên hay lệch ở cụm ngắn; các luật bên dưới sửa lại
//     những chỗ lệch thường gặp (tiểu từ của cụm động từ, V-ing / V-ed làm tính từ…).
//   - Lưu vào cột pos của thẻ, mỗi từ một nhãn theo đúng thứ tự: "adj + n".
// ============================================================

export interface WordPos {
  word: string
  pos: string
}

const MAX_WORDS = 10 // dài hơn là câu, không phải cụm
const JOIN = ' + '
const CODES = new Set(['n', 'v', 'adj', 'adv', 'pron', 'prep', 'conj', 'interj', 'det', 'num', 'art', 'aux', 'modal', 'to'])

/** Các từ của cụm, đã bỏ dấu câu. [] = không phải cụm: từ đơn, câu, công thức "It + be + adj" */
function phraseWords(text: string): string[] {
  const t = text.trim()
  if (/[.!?]["”’)]?$/.test(t.replace(/(\.{3}|…)$/, '')) || /[+/=]/.test(t) || hasVietnameseMarks(t)) return []
  const words = t
    .replace(/’/g, "'")
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''))
    .filter(Boolean)
  return words.length >= 2 && words.length <= MAX_WORDS ? words : []
}

/** Chữ này có phân tích được từng từ không */
export const isTaggable = (text: string): boolean => phraseWords(text).length > 0

/** Nhãn hiện cạnh từ. "to" trong "to do sth" đã tự nói vai của nó, ghi thêm thành "to to" chỉ rối */
export const shownPos = (part: WordPos): string => (part.pos === 'to' ? '' : part.pos)

export const posLine = (parts: WordPos[]): string => parts.map((p) => p.pos).join(JOIN)

/** Ô từ loại này ghi theo từng từ của cụm ("adj + n"), không phải nhãn chung ("n, v", "Cơ bản · W·S") */
export function isPosLine(pos: string | null | undefined): boolean {
  const codes = (pos ?? '').split(JOIN)
  return codes.length >= 2 && codes.every((c) => CODES.has(c))
}

/** Đọc lại nhãn đã lưu. null = chưa lưu, hoặc cụm đã sửa nên số từ không còn khớp */
export function readPosLine(text: string, pos: string | null | undefined): WordPos[] | null {
  if (!pos || !isPosLine(pos)) return null
  const words = phraseWords(text)
  const codes = pos.split(JOIN)
  return words.length === codes.length ? words.map((word, i) => ({ word, pos: codes[i] })) : null
}

/** Chuẩn lại nhãn gõ tay của một cụm: "adj n", "adj, n" -> "adj + n". null = số nhãn không khớp số từ */
export function cleanPosLine(text: string, typed: string): string | null {
  const codes = typed.toLowerCase().split(/[\s+,]+/).filter(Boolean)
  const words = phraseWords(text)
  if (words.length === 0 || codes.length < 2 || !codes.every((c) => CODES.has(c))) return typed.trim()
  return codes.length === words.length ? codes.join(JOIN) : null
}

// ------------------------------------------------------------------ Bảng từ
const list = (s: string) => new Set(s.split(' '))

// Từ chỉ có một vai (hoặc gần như vậy) trong cụm từ cần học
const FIXED = new Map<string, string>(
  Object.entries({
    art: 'a an the',
    pron: 'sb sth somebody something someone anyone anything everyone everything nobody nothing i you he she it we they me him us them myself yourself himself herself itself ourselves themselves oneself who whom there',
    det: "my your his her its our their one's sb's sth's every each",
    prep: 'of for with at from into onto against about without between among during despite towards toward upon via per within beyond until behind above below beneath beside besides amid throughout under as than',
    conj: 'and or but nor because although though whereas unless if',
    modal: 'can could may might must should would will shall cannot',
    v: 'be is are was were been being am do does did doing done have has had having',
    adj: 'due rid likely unlikely able unable aware worth human public possible free sure parental',
    adv: 'so soon overtime abroad overseas alone',
    n: 'lot lots pandemic',
  }).flatMap(([pos, words]) => words.split(' ').map((w): [string, string] => [w, pos])),
)

// Đứng ngay trước danh từ thì là từ hạn định; "more", "most", "less" trước tính từ là trạng từ
const QUANTIFIER = list('this that these those some any all both no many much few little several more most less fewer enough other another such which what whose')

const ALWAYS_PARTICLE = list('up out away back forward together apart aside ahead')
const MAYBE_PARTICLE = list('off down over on in around round through along by about behind')
// Động từ đi với on/in/… thành cụm động từ. Ngoài bảng này thì on/in là giới từ ("rely on")
const PARTICLE_AFTER: Record<string, Set<string>> = {
  on: list('carry go put take turn hold try keep move pass get hang catch log switch'),
  in: list('fit give hand fill join take bring check log step kick move settle'),
  off: list('pay put take turn set cut call show lay switch drop give kick go break see ward log wear shut'),
  down: list('cut break slow turn let calm put close shut sit settle write knock track tear play go come bring narrow burn crack'),
  over: list('take hand turn think start'),
  around: list('turn look'),
  round: list('turn'),
  through: list('carry'),
  along: list('get'),
  by: list('get stand'),
  about: list('bring come'),
  behind: list('fall leave lag'),
}

// V-ing đứng trước danh từ: những chữ này là tính từ ("rising prices"), còn lại là động từ
// có tân ngữ ("solving problems")
const ING_ADJ = list('developing growing ageing aging rising increasing decreasing declining falling soaring existing leading living changing emerging remaining following surrounding underlying ongoing upcoming outstanding challenging demanding rewarding promising interesting exciting boring tiring annoying alarming worrying pressing striking overwhelming convincing compelling misleading lasting neighbouring neighboring working thriving booming ever-growing ever-increasing')
// V-ing đã thành danh từ hẳn
const ING_NOUN = list('smoking housing advertising living training shopping parking learning teaching spending funding warming recycling farming fishing hunting cooking drinking banking marketing engineering planning cycling swimming gaming bullying commuting overfishing upbringing meaning feeling building meeting understanding beginning ending hearing painting gathering eating wellbeing well-being being heating lighting clothing setting warning saving savings earnings belongings surroundings findings tutoring schooling parenting poaching logging dumping littering driving dancing singing running reading writing speaking listening thinking manufacturing outsourcing networking')
// Sau "be / get / feel…" hoặc trước giới từ, những V-ed này là tính từ, không phải bị động
const ED_ADJ = list('addicted interested bored tired excited worried concerned surprised disappointed satisfied dissatisfied qualified experienced skilled educated crowded limited advanced complicated dedicated devoted committed related married accustomed determined motivated overwhelmed stressed endangered balanced talented gifted detailed prepared opposed exhausted embarrassed frustrated confused pleased annoyed frightened scared relaxed isolated used supposed')
const IRREGULAR_PP = list('broken written spoken given known unknown lost stolen hidden frozen chosen forgotten worn torn sworn grown drawn driven proven shared mixed paid')

const LINKING = list('keep be is are was were been being am get gets getting got become becomes became feel feels felt seem seems look looks remain remains stay stays')
const VERB_BARE = list("let help make dare don't doesn't didn't can't won't couldn't shouldn't wouldn't") // "let go", "don't give up": động từ sau không có to
const TO_VERB_BEFORE = list('likely unlikely able unable order want need try tend used going supposed have has ought way how ready willing easy hard difficult important necessary possible impossible')
// Sau những chữ này "to" luôn là giới từ: "access to water", "commute to work"
const PREP_TO_BEFORE = list('access commute adapt adjust contribute lead due addicted related according similar close exposed devoted dedicated committed solution threat damage attention go get come move return travel walk drive belong refer relate resort respond react subject opposed eye face next prior thanks owing addition contrast back')
// Danh từ hay đứng đầu cụm với đúng giới từ này dù cũng là động từ: "increase in", "impact on"
const NOUN_BEFORE: Record<string, Set<string>> = {
  in: list('increase decrease rise fall drop decline change growth interest surge jump boost reduction'),
  on: list('impact effect influence ban tax emphasis'),
  to: list('access damage threat visit answer approach'),
  for: list('demand need desire request'),
  between: list('balance contrast'),
  with: list('contact'),
  about: list('concern'),
}
const VERB_BEFORE_OF = list('think consist dispose approve dream hear speak beware disapprove')
// Đứng trước một danh từ khác: những chữ này bổ nghĩa cho danh từ đó ("tax increases", "work
// experience"). Các chữ còn lại vừa danh vừa động thì là động từ có tân ngữ ("raise children")
const NOUN_MODIFIER = list('tax work water plant air market stress fuel land price trade travel power heat labour labor house test age sleep demand supply research project interest state group team risk process sound service design credit brand control body hand head heart peer')
// "waste management" khác "waste money", "eating habits" khác "eating fruit"
const NOUN_HEAD = list('management disposal collection treatment shortage shortages habits skills disorder disorders licence license lessons centre center')
// Đứng trước danh từ hoặc sau be / keep / stay thì là tính từ: "clean water", "keep fit"
const ADJ_TOO = list('clean open complete present separate direct narrow slow warm cool calm dry empty clear secure key average fit')
// Cuối cụm, sau động từ thì là trạng từ: "work part-time"
const ADV_TOO = list('part-time full-time online indoors outdoors')
// Động từ hay gặp trong bài viết mà compromise không biết
const MORE_VERBS = list('deter reuse emit flourish outweigh deprive destroy express ease')

// ------------------------------------------------------------------ Gán nhãn
type Nlp = (typeof import('compromise/two'))['default']
let loading: Promise<Nlp> | null = null

// Thư viện mất chừng nửa giây để dựng -> chỉ nạp khi có cụm đầu tiên cần phân tích
function load(): Promise<Nlp> {
  loading ??= import('compromise/two').then(
    (m) => m.default,
    (e) => {
      loading = null // mất mạng giữa chừng (bản web) -> lần sau nạp lại
      throw e
    },
  )
  return loading
}

// Thứ tự quan trọng: một chữ có nhiều tag thì lấy tag đặc trưng hơn
const TAG_CODE: [string, string][] = [
  ['Possessive', 'det'],
  ['Pronoun', 'pron'],
  ['Determiner', 'det'],
  ['Conjunction', 'conj'],
  ['Preposition', 'prep'],
  ['Particle', 'adv'],
  ['Adverb', 'adv'],
  ['Adjective', 'adj'],
  ['Value', 'num'],
  ['Verb', 'v'],
  ['Noun', 'n'],
]

interface Term {
  text: string
  tags: string[]
}

const readTerms = (nlp: Nlp, text: string): Term[] =>
  (nlp(text).json({ terms: { tags: true } }) as { terms: Term[] }[]).flatMap((s) => s.terms)

const codeOf = (tags: string[]) => TAG_CODE.find(([tag]) => tags.includes(tag))?.[1] ?? 'n'

/** Nhãn của compromise cho từng từ. Chữ có gạch nối bị nó tách ra, ghép lại theo số chữ cái */
function rawTags(nlp: Nlp, words: string[]): string[] {
  const size = (s: string) => s.replace(/[^a-z0-9]/gi, '').length
  const terms = readTerms(nlp, words.join(' '))
  let at = 0
  return words.map((w) => {
    let left = size(w)
    const codes: string[] = []
    while (left > 0 && at < terms.length) {
      left -= size(terms[at].text)
      codes.push(codeOf(terms[at].tags))
      at++
    }
    while (at < terms.length && !terms[at].text) at++ // phần ẩn của chữ rút gọn ("don't")
    return (w.includes('-') ? codes[codes.length - 1] : codes[0]) ?? 'n'
  })
}

const verbCache = new Map<string, boolean>()
function canBeVerb(nlp: Nlp, word: string): boolean {
  let yes = verbCache.get(word)
  if (yes === undefined) {
    const last = readTerms(nlp, `to ${word}`).pop()
    yes = MORE_VERBS.has(word) || Boolean(last?.tags.includes('Infinitive'))
    verbCache.set(word, yes)
  }
  return yes
}

const baseOf = (nlp: Nlp, verb: string): string => {
  const doc = nlp(`to ${verb}`)
  doc.compute('root')
  const withRoot = { terms: { root: true } } as object // kiểu của thư viện khai thiếu "root"
  const terms = (doc.json(withRoot) as unknown as { terms: { root?: string }[] }[])[0]?.terms
  return terms?.[terms.length - 1]?.root || verb
}

const isIng = (w: string) => /[a-z]{2}ing$/.test(w)
const isParticiple = (w: string) => /[a-z]{2}ed$/.test(w) || IRREGULAR_PP.has(w)

function tag(nlp: Nlp, input: string[]): string[] {
  const w = input.map((x) => x.toLowerCase())
  const t = rawTags(nlp, w)
  const last = w.length - 1
  const fixed = (i: number) => FIXED.get(w[i])

  // 1. Từ chỉ có một vai
  w.forEach((x, i) => {
    t[i] = FIXED.get(x) ?? t[i]
    if (x.endsWith("'s") && i < last) t[i] = t[i] === 'pron' ? 'det' : t[i]
    if (x.includes('-') && i < last && t[i + 1] === 'n') t[i] = 'adj' // well-known brands
  })

  // 2. Từ đầu cụm vừa là danh từ vừa là động từ: nhìn chữ đứng sau
  if (!fixed(0) && (t[0] === 'n' || t[0] === 'v' || MORE_VERBS.has(w[0])) && canBeVerb(nlp, w[0])) {
    const next = t[1]
    const noun = next === 'prep' && (w[1] === 'of' ? !VERB_BEFORE_OF.has(w[0]) : NOUN_BEFORE[w[1]]?.has(w[0]))
    if (noun) t[0] = 'n'
    else if (['art', 'det', 'pron', 'prep', 'adv', 'adj'].includes(next) || ALWAYS_PARTICLE.has(w[1]) || MAYBE_PARTICLE.has(w[1]))
      t[0] = 'v'
    else t[0] = NOUN_MODIFIER.has(w[0]) || NOUN_HEAD.has(w[1]) ? 'n' : 'v'
  }

  for (let i = 0; i <= last; i++) {
    const prev = i > 0 ? t[i - 1] : ''
    const next = i < last ? t[i + 1] : ''

    // 3. Tiểu từ của cụm động từ là trạng từ, còn lại là giới từ
    if (ALWAYS_PARTICLE.has(w[i])) t[i] = 'adv'
    else if (MAYBE_PARTICLE.has(w[i])) {
      const verbAt = prev === 'v' ? i - 1 : prev === 'pron' && t[i - 2] === 'v' ? i - 2 : -1
      const verb = verbAt >= 0 ? baseOf(nlp, w[verbAt]) : ''
      // "go on talking" khác "go on a diet", "go on holiday"
      const particle = PARTICLE_AFTER[w[i]]?.has(verb) && !(verb === 'go' && w[i] === 'on' && next && next !== 'v')
      t[i] = particle ? 'adv' : 'prep'
    }

    // 4. "to do" khác "to sth / to doing"
    if (w[i] === 'to') {
      const verbNext = i < last && !isIng(w[i + 1]) && !['art', 'det', 'pron', 'adj', 'num'].includes(next) && canBeVerb(nlp, w[i + 1])
      const bare = ['be', 'do', 'have'].includes(w[i + 1])
      const toVerb = TO_VERB_BEFORE.has(w[i - 1]) || (next === 'v' && !PREP_TO_BEFORE.has(w[i - 1]))
      t[i] = bare || (verbNext && toVerb) ? 'to' : 'prep'
      if (t[i] === 'to') t[i + 1] = 'v'
      if (i === last && TO_VERB_BEFORE.has(w[i - 1])) t[i] = 'to'
      continue
    }

    // 5. Từ chỉ lượng
    if (QUANTIFIER.has(w[i])) {
      if (/^(more|most|less)$/.test(w[i]) && (next === 'adj' || next === 'adv')) t[i] = 'adv'
      else if (w[i] === 'that' && prev && (next === 'art' || next === 'det' || next === 'pron' || !next)) t[i] = 'conj'
      else if (w[i] === 'other' && prev === 'art') t[i] = 'adj' // on the other hand
      else t[i] = next && next !== 'prep' ? 'det' : 'pron' // most people, the most of
      continue
    }

    // as soon as possible: as đầu là trạng từ, as sau là liên từ
    if (w[i] === 'as' && w[i + 2] === 'as') {
      t[i] = 'adv'
      t[i + 2] = 'conj'
      if (/^(well|long|far|much)$/.test(w[i + 1])) t[i + 1] = 'adv'
    }

    if (fixed(i)) continue

    const nounAhead = next === 'n' || (next === 'adj' && t[i + 2] === 'n') || (i < last && isIng(w[i + 1]) && ING_NOUN.has(w[i + 1]))
    const opensNoun = prev === 'art' || prev === 'det' || prev === 'adj' || prev === 'prep' || prev === 'num'

    // Đầu cụm thì "clean", "open"… là động từ ("open a business"), riêng "key" vẫn là tính từ
    if (ADJ_TOO.has(w[i]) && ((nounAhead && (i > 0 || w[i] === 'key')) || LINKING.has(w[i - 1]))) {
      t[i] = 'adj'
      continue
    }
    if (ADV_TOO.has(w[i]) && !next && i > 0) {
      t[i] = 'adv'
      continue
    }

    // 6. V-ing
    if (isIng(w[i]) && (t[i] === 'v' || t[i] === 'n' || t[i] === 'adj')) {
      const nounSpot = !next || next === 'n' || next === 'conj' || (next === 'prep' && w[i + 1] !== 'to')
      // "eating fruit" khác "eating habits", "a cooking class"
      const takesObject = i === 0 && next === 'n' && !NOUN_HEAD.has(w[1]) && canBeVerb(nlp, w[0].replace(/ing$/, ''))
      if (w[i] === 'living' && nounAhead) t[i] = /^(things?|organisms?|beings?|creatures?)$/.test(w[i + 1]) ? 'adj' : 'n'
      else if (nounAhead && ING_ADJ.has(w[i])) t[i] = 'adj'
      else if (prev === 'adv' && nounAhead && w[i - 1].endsWith('ly')) t[i] = 'adj' // rapidly growing cities
      else if (LINKING.has(w[i - 1]) && ING_ADJ.has(w[i])) t[i] = 'adj'
      else if (ING_NOUN.has(w[i]) && nounSpot && !takesObject) t[i] = 'n'
      else if ((prev === 'art' || prev === 'det' || prev === 'adj') && !nounAhead) t[i] = 'n'
      else if (t[i] !== 'adj' && (t[i] === 'v' || next)) t[i] = next === 'n' && opensNoun && prev !== 'prep' ? 'adj' : 'v'
      continue
    }

    // 7. V-ed / V3 làm tính từ: trước danh từ, sau trạng từ -ly, sau be/get
    if (isParticiple(w[i]) && t[i] !== 'n') {
      if (w[i] === 'used' && i === 0) t[i] = 'v' // used to do sth, khác "be used to"
      else if (nounAhead || ED_ADJ.has(w[i]) || (LINKING.has(w[i - 1]) && w[i].startsWith('un')) || (prev === 'adv' && w[i - 1].endsWith('ly') && !next)) t[i] = 'adj'
      continue
    }

    // 8. Động từ nguyên thể hay tính từ ở chỗ của danh từ
    const afterParticle = prev === 'adv' && ALWAYS_PARTICLE.has(w[i - 1])
    if (t[i] === 'v' && i > 0) {
      const afterVerb = prev === 'v' && !VERB_BARE.has(w[i - 1]) && !LINKING.has(w[i - 1]) // is built
      if (opensNoun || prev === 'n' || afterVerb || afterParticle) t[i] = 'n'
    } else if (t[i] === 'adj' && next !== 'n' && next !== 'adj') {
      if (w[i - 1] === 'the' || (afterParticle && !next)) t[i] = 'n' // the rich, throw away rubbish
    }
  }
  return t
}

/** Từ loại từng từ của một cụm. [] = không phải cụm, hoặc chưa nạp được thư viện */
export async function tagPhrase(text: string): Promise<WordPos[]> {
  const words = phraseWords(text)
  if (words.length === 0) return []
  try {
    const nlp = await load()
    const tags = tag(nlp, words)
    return words.map((word, i) => ({ word, pos: tags[i] }))
  } catch {
    return []
  }
}

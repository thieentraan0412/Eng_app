import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import Icon from './Icon'
import {
  translateWithGoogle,
  translateLines,
  translateSenses,
  groupSensesByPos,
  bareWord,
  isSingleWord,
  isAllProperNouns,
  hasVietnameseMarks,
  type PosSenses,
  type TranslateOutcome,
} from '../services/translation'
import { lookupWordDetails, posLabelVi, type DictionaryPosGroup } from '../services/dictionaryDetails'
import { lookupPhrases, patternsFor, type Pattern } from '../services/enrich'
import { foldQuery } from '../services/docSearch'
import { sortPos, splitPos, useMeaningPos, withPos } from '../services/meaningPos'
import { isTaggable, shownPos } from '../services/phrasePos'
import { usePhraseParts } from '../services/usePhraseParts'
import { quickDecks, rememberDeck } from '../services/recentDecks'
import { lookupSynonyms, synonymLines, type Synonym, type SynonymGroup } from '../services/synonyms'
import { speak, stopSpeaking, ttsSupported } from '../services/tts'
import { CloudApi, type Deck } from '../services/cloud/CloudApiClient'
import type { DesktopTranslateState } from '../vite-env'
import '../styles/desktoptranslate.css'

// ============================================================
// Popup dịch khi bôi chữ ở BẤT KỲ app nào (cửa sổ riêng, trong suốt).
//   Biểu tượng: bôi chữ xong main chỉ hiện nút nhỏ cạnh con trỏ. Rê chuột vào
//     là tải trước bản dịch; giữ 250ms hoặc bấm thì xin main mở thẻ.
//   Thẻ nhiều nguồn: mỗi nguồn một khối gập/mở được, trạng thái riêng. Đều tra online,
//   riêng Từ loại từng từ phân tích ngay trong máy.
//     Từ đơn: Google Dịch · Đồng nghĩa · Collocation · Pattern
//     Cụm: Google Dịch · Từ loại từng từ (lưu kèm vào thẻ) · Câu: Google Dịch
//   Bấm một hay nhiều nghĩa để đổ vào ô "Nghĩa lưu" (kèm từ loại: "(v) áp đặt, bắt buộc"),
//   bấm lại thì bỏ; câu dài chỉ chọn một bản dịch. Rồi Lưu vào bộ từ. Từ đồng nghĩa,
//   collocation, pattern nào được chọn thì lưu chung trong thẻ của từ đó.
// Mockup: EngMaster_Redesign/13-dich-nhanh
// ============================================================

const HOVER_OPEN_MS = 250
const SECTIONS_KEY = 'desktop_translate_sections' // khối nào đang gập (nhớ giữa các lần)

type Status = 'loading' | 'ok' | 'empty' | 'error' | 'nomeaning'
type SourceId = 'google' | 'parts' | 'syn' | 'col' | 'pat'

const SOURCE_META: Record<SourceId, { mark: string; name: string; tag: string }> = {
  google: { mark: 'G', name: 'Google Dịch', tag: 'online' },
  parts: { mark: 'T', name: 'Từ loại từng từ', tag: 'trong máy' },
  syn: { mark: '≈', name: 'Đồng nghĩa', tag: 'online' },
  col: { mark: 'C', name: 'Collocation', tag: 'online' },
  pat: { mark: 'P', name: 'Pattern', tag: 'online' },
}

function readOpenMap(): Partial<Record<SourceId, boolean>> {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

// Cửa sổ popup sống suốt phiên -> đọc lại chủ đề Sáng/Tối của app mỗi lần hiện
function applyTheme() {
  const theme = localStorage.getItem('theme')
  if (theme) document.documentElement.dataset.theme = theme
}

// ------------------------------------------------------------------ Dữ liệu
interface Translation {
  status: Status
  text?: string
  unchanged?: boolean
  limited?: boolean // lỗi do Google chặn vì gọi quá nhiều, không phải mất mạng
}

const LOADING: Translation = { status: 'loading' }

function toTranslation(o: TranslateOutcome): Translation {
  if (o.status === 'ok') return { status: 'ok', text: o.text, unchanged: o.unchanged }
  if (o.status === 'no-meaning') return { status: 'nomeaning' }
  return { status: 'error', limited: o.status === 'limited' }
}

// Tải các nguồn cho một đoạn chữ. active = false thì chưa gọi mạng (biểu tượng
// chưa được rê tới) — bôi chữ chỉ để copy không tốn request nào.
function useSources(text: string, active: boolean) {
  const kind: 'word' | 'phrase' = isSingleWord(text) ? 'word' : 'phrase'
  const query = kind === 'word' ? bareWord(text) : text.trim() // chữ gửi đi dịch
  const words = useMemo(() => text.trim().split(/\s+/).filter(Boolean), [text])
  const [attempt, setAttempt] = useState(0) // bấm "Thử lại" -> tải lại các nguồn online
  // Kết quả đang giữ là của chữ nào. Vừa sửa chữ xong, state còn là của chữ cũ cho tới khi
  // effect chạy: coi như đang tải, nếu không bấm Lưu ngay là từ mới dính nghĩa của từ cũ.
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [googleRaw, setGoogle] = useState<Translation>(LOADING)
  const [sensesRaw, setSenses] = useState<PosSenses[] | null>(null)
  const [detailsRaw, setDetails] = useState<{
    groups: DictionaryPosGroup[]
    phonetic?: string
  } | null>(null)
  const [synonymsRaw, setSynonyms] = useState<SynonymGroup[] | null>() // undefined = đang tra, null = lỗi mạng
  const [phrasesRaw, setPhrases] = useState<{ col: Pattern[]; pat: Pattern[] } | null>() // như synonyms
  const fresh = loadedFor === query
  const google = fresh ? googleRaw : LOADING
  const senses = fresh ? sensesRaw : null
  const details = fresh ? detailsRaw : null
  const synonyms = fresh ? synonymsRaw : undefined
  const phrases = fresh ? phrasesRaw : undefined

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setLoadedFor(query)
    setGoogle(LOADING)
    translateWithGoogle(query)
      .then((o) => !cancelled && setGoogle(toTranslation(o)))
      .catch(() => !cancelled && setGoogle({ status: 'error' }))
    return () => {
      cancelled = true
    }
  }, [active, query, attempt])

  useEffect(() => {
    if (!active) return
    // Xoá trước khi xét từ/câu: sửa một từ thành câu thì nghĩa của từ cũ không được sót lại
    setSenses(null)
    setDetails(null)
    setSynonyms(undefined)
    setPhrases(undefined)
    if (kind !== 'word') return
    let cancelled = false
    const word = query.toLowerCase()
    void (async () => {
      const found = await lookupPhrases(word)
      const vi = await translateLines(found?.collocations ?? []).catch(() => [])
      if (!cancelled)
        setPhrases(found && { col: found.collocations.map((text, i) => ({ text, vi: vi[i] })), pat: found.patterns })
    })()
    void lookupSynonyms(word).then((list) => !cancelled && setSynonyms(list))
    translateSenses(word)
      .then((list) => !cancelled && setSenses(groupSensesByPos(list)))
      .catch(() => !cancelled && setSenses([]))
    lookupWordDetails(word, { usagesVi: false })
      .then((d) => !cancelled && setDetails({ groups: d.groups, phonetic: d.phonetic }))
      .catch(() => !cancelled && setDetails({ groups: [] }))
    return () => {
      cancelled = true
    }
  }, [active, kind, query, attempt])

  // undefined = đoạn này không phải cụm (câu, từ đơn), null = đang phân tích
  const taggable = kind === 'phrase' && isTaggable(query)
  const tagged = usePhraseParts(active && taggable ? query : null)
  const parts = taggable ? tagged : undefined

  // Từ điển Anh–Anh không hiện ra, chỉ dùng phiên âm và từ loại
  const enGroups = (details?.groups ?? []).filter((g) => g.usages.length > 0)

  const posOf = useMeaningPos(
    kind === 'word' ? query.toLowerCase() : null,
    google.status === 'ok' && !google.unchanged ? google.text : undefined,
    senses,
    details && enGroups.map((g) => g.pos),
  )

  return {
    kind,
    query,
    words,
    google,
    senses: senses ?? [],
    sensesLoading: kind === 'word' && senses === null,
    enGroups,
    parts,
    synonyms,
    phrases,
    phonetic: details?.phonetic,
    posOf,
    retry: () => setAttempt((n) => n + 1),
  }
}

// ------------------------------------------------------------------ Gốc
// Mỗi lần main đưa chữ mới (biểu tượng mới, hoặc thẻ ghim nhận chữ khác) thì dựng
// lại toàn bộ (key) để kết quả cũ không lẫn sang chữ mới.
export default function DesktopTranslatePopup() {
  const [state, setState] = useState<DesktopTranslateState | null>(null)
  const [seq, setSeq] = useState(0)
  const lastRef = useRef<DesktopTranslateState | null>(null)

  const apply = useCallback((s: DesktopTranslateState | null | undefined) => {
    if (!s || typeof s !== 'object') return
    const prev = lastRef.current
    lastRef.current = s
    if (s.mode !== 'hidden') applyTheme()
    if (!prev || prev.mode === 'hidden' || s.mode === 'icon' || s.text !== prev.text)
      setSeq((n) => n + 1)
    setState(s)
  }, [])

  useEffect(() => {
    const off = window.api.onDesktopTranslateText(apply)
    // Vừa mount: chủ động hỏi trạng thái hiện tại (phòng khi main đã gửi trước lúc sẵn sàng)
    void window.api.requestDesktopText().then(apply)
    return off
  }, [apply])

  if (!state || state.mode === 'hidden' || !state.text) return null
  return (
    <Translator
      key={seq}
      initial={state}
      // Thẻ ghim đã sửa chữ: bôi lại đúng chữ gốc vẫn phải tính là chữ mới
      onTextEdited={(text) => {
        if (lastRef.current) lastRef.current = { ...lastRef.current, text }
      }}
    />
  )
}

// ------------------------------------------------------------------ Biểu tượng + thẻ
function Translator({
  initial,
  onTextEdited,
}: {
  initial: DesktopTranslateState
  onTextEdited: (text: string) => void
}) {
  const [text, setText] = useState(initial.text) // sửa được ngay trong thẻ
  const [mode, setMode] = useState<'icon' | 'expanding' | 'card'>(
    initial.mode === 'card' ? 'card' : 'icon',
  )
  const [pinned, setPinned] = useState(initial.pinned)
  const [maxH, setMaxH] = useState(initial.maxHeight || 560)
  const [prefetch, setPrefetch] = useState(false)
  const [saveKeys, setSaveKeys] = useState<string[]>([]) // Alt+số mà main giữ được
  const src = useSources(text, prefetch || mode !== 'icon')

  // Main tự ghim khi người dùng kéo thẻ; kéo tới chỗ mới thì đổi chiều cao tối đa
  useEffect(() => {
    const offPin = window.api.onDesktopTranslatePinned((on) => setPinned(on))
    const offLayout = window.api.onDesktopTranslateLayout((l) => setMaxH(l.maxHeight))
    return () => {
      offPin()
      offLayout()
    }
  }, [])

  const expand = useCallback(async () => {
    setMode((m) => (m === 'icon' ? 'expanding' : m))
    const r = await window.api.expandDesktopTranslate()
    if (!r) return // biểu tượng đã bị ẩn trong lúc chờ
    setMaxH(r.maxHeight)
    setSaveKeys(r.saveKeys)
    setMode('card')
  }, [])

  if (mode === 'icon') return <TranslateIcon onPrefetch={() => setPrefetch(true)} onOpen={expand} />
  if (mode === 'expanding') return null
  return (
    <TranslateCard
      text={text}
      src={src}
      pinned={pinned}
      maxH={maxH}
      saveKeys={saveKeys}
      onEditText={(next) => {
        setText(next)
        onTextEdited(next)
      }}
      onPin={(on) => {
        setPinned(on)
        void window.api.pinDesktopTranslate(on)
      }}
    />
  )
}

function TranslateIcon({ onPrefetch, onOpen }: { onPrefetch: () => void; onOpen: () => void }) {
  const [arming, setArming] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <div className="dt-root is-icon">
      <button
        type="button"
        className={arming ? 'dt-fab is-arming' : 'dt-fab'}
        aria-label="Dịch đoạn đã chọn"
        title="Dịch đoạn đã chọn"
        onMouseEnter={() => {
          void window.api.setDesktopHover(true)
          onPrefetch() // tải trước ngay khi rê vào
          setArming(true)
          timer.current = window.setTimeout(onOpen, HOVER_OPEN_MS)
        }}
        onMouseLeave={() => {
          window.clearTimeout(timer.current)
          setArming(false)
          void window.api.setDesktopHover(false)
        }}
        onClick={() => {
          window.clearTimeout(timer.current)
          onPrefetch()
          onOpen()
        }}
      >
        <Icon name="lang" />
        <svg className="dt-arc" viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="18" />
        </svg>
      </button>
    </div>
  )
}

type Sources = ReturnType<typeof useSources>

interface Meaning {
  text: string
  pos?: string
}

// Ô Nghĩa lưu người dùng đã sửa tay: tìm / bỏ một nghĩa trong chuỗi "áp đặt, bắt buộc".
// So cả cụm giữa hai dấu phẩy vì bản thân một nghĩa cũng có thể chứa dấu phẩy.
const fenced = (s: string) => `, ${s.trim().replace(/\s*[,;]\s*/g, ', ')}, `
const hasMeaning = (all: string, one: string) => fenced(all).includes(fenced(one))
const dropMeaning = (all: string, one: string) =>
  fenced(all).replace(fenced(one), ', ').replace(/^, |, $/g, '')

function TranslateCard({
  text,
  src,
  pinned,
  maxH,
  saveKeys,
  onEditText,
  onPin,
}: {
  text: string
  src: Sources
  pinned: boolean
  maxH: number
  saveKeys: string[]
  onEditText: (text: string) => void
  onPin: (on: boolean) => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const isWord = src.kind === 'word'
  const headword = isWord ? src.query.toLowerCase() : src.query

  const isSentence = /[.!?]["”’)]?$/.test(text.trim()) || src.words.length > 6
  const [editing, setEditing] = useState(false) // đang sửa chữ gốc
  const [picked, setPicked] = useState<Meaning[]>([]) // các nghĩa đã bấm, theo thứ tự bấm
  const [typed, setTyped] = useState<string | null>(null) // chữ tự gõ trong ô Nghĩa lưu
  const [synPicked, setSynPicked] = useState<string[]>([]) // từ đồng nghĩa lưu kèm (synKey)
  // Collocation / pattern lưu kèm. null = chưa bấm gì -> lưu hết
  const [colPicked, setColPicked] = useState<string[] | null>(null)
  const [patPicked, setPatPicked] = useState<string[] | null>(null)
  const [synReady, setSynReady] = useState(true) // false = DB chưa có cột để lưu
  const [posFilter, setPosFilter] = useState('all')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [srcOpen, setSrcOpen] = useState(false) // câu dài: xem hết câu gốc
  const [openMap, setOpenMap] = useState(readOpenMap)
  const [forceOpen, setForceOpen] = useState<Partial<Record<SourceId, boolean>>>({})
  const [decks, setDecks] = useState<Deck[]>([])
  const [deckId, setDeckId] = useState('')
  const [quick, setQuick] = useState<Deck[]>([]) // chốt lúc mở thẻ, không đảo chỗ khi đang bấm
  const [fullName, setFullName] = useState('') // rê vào nút Lưu nhanh bị cắt tên -> hiện đủ tên

  // Bộ từ: mặc định bộ dùng gần nhất. Popup dùng chung phiên Supabase với cửa sổ
  // chính (localStorage cùng origin) nên gọi được CloudApi.
  useEffect(() => {
    CloudApi.listDecks()
      .then((ds) => {
        setDecks(ds)
        setQuick(quickDecks(ds))
        setDeckId((cur) => {
          if (cur && ds.some((d) => d.id === cur)) return cur
          const last = localStorage.getItem('last_deck_id')
          if (last && ds.some((d) => d.id === last)) return last
          return ds[0]?.id ?? ''
        })
      })
      .catch(() => {})
    CloudApi.hasSynonymsColumn().then(setSynReady, () => {})
  }, [])

  // Báo chiều cao thật để main đặt cửa sổ vừa khít thẻ
  useEffect(() => {
    const el = cardRef.current
    if (!el) return
    const report = () => void window.api.resizeDesktopTranslate(Math.ceil(el.getBoundingClientRect().height))
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Esc trong thẻ = đóng (kể cả khi đang ghim)
  useEffect(() => {
    // Thẻ nhận chuột suốt lúc mở. Đừng bật/tắt theo chuột vào/ra thẻ: lỡ một nhịp (thẻ
    // mở ngay dưới con trỏ, chú thích của Windows hiện đè lên) là cú bấm chọn bộ từ
    // xuyên qua thẻ, rơi xuống app bên dưới.
    void window.api.setDesktopHover(true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void window.api.closeDesktopTranslate(true)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      stopSpeaking()
    }
  }, [])

  // Từ loại có trong mọi nguồn -> hàng chip lọc chung
  const posList = useMemo(() => {
    return sortPos([...src.senses, ...src.enGroups].map((g) => g.pos))
  }, [src.senses, src.enGroups])
  const inPos = (p: string) => posFilter === 'all' || posFilter === p

  // Ô Nghĩa lưu: chữ tự gõ > các nghĩa đã bấm > bản dịch chính (Google).
  // Trừ chữ tự gõ, nghĩa luôn kèm từ loại; bản dịch chính chưa chắc thuộc
  // loại nào thì theo loại đang lọc.
  const main = src.google.status === 'ok' && !src.google.unchanged ? src.google.text : undefined
  const tagsOf = (m: Meaning) => {
    const tags = m.pos ? [m.pos] : src.posOf(m.text)
    return posFilter === 'all' || tags.length === 1 ? tags : [posFilter]
  }
  const chosen: Meaning[] = picked.length > 0 ? picked : [{ text: main ?? '' }]
  const vi = typed ?? withPos(chosen.map((m) => m.text).join(', '), sortPos(chosen.flatMap(tagsOf)))

  // Từ loại lưu kèm: đúng nhãn trong ô (kể cả khi người dùng sửa nhãn). Không có nhãn thì
  // loại đang lọc > loại suy ra từ nghĩa trong ô > loại đầu
  const label = splitPos(vi)
  const activePos =
    label.pos[0] ?? (posFilter !== 'all' ? posFilter : src.posOf(label.text)[0] ?? posList[0])

  const isPicked = (value: string) =>
    typed !== null ? hasMeaning(label.text, value) : picked.some((m) => m.text === value)

  // Bấm nghĩa: chưa có thì thêm, có rồi thì bỏ. Nghĩa bấm đầu tiên thay bản dịch chính điền sẵn.
  const pick = (value: string, pos?: string) => {
    setSaved(false)
    const on = isPicked(value)
    if (isSentence) {
      setTyped(null)
      setPicked(on ? [] : [{ text: value, pos }])
    } else if (typed !== null && label.text) {
      // Ô đang có chữ tự gõ -> thêm / bớt ngay trong đó, không xoá chữ của người dùng.
      // Người dùng đã bỏ nhãn từ loại thì không tự ghi lại.
      const tags = on || label.pos.length === 0 ? [] : tagsOf({ text: value, pos })
      setTyped(
        withPos(
          on ? dropMeaning(label.text, value) : `${label.text.replace(/[\s,;]+$/, '')}, ${value}`,
          sortPos([...label.pos, ...tags]),
        ),
      )
    } else {
      setTyped(null)
      setPicked(on ? picked.filter((m) => m.text !== value) : [...picked, { text: value, pos }])
    }
  }

  const synGroups = src.synonyms ?? []
  const synChosen = synGroups.flatMap((g) => g.words).filter((s) => synPicked.includes(synKey(s)))
  const collocations = src.phrases?.col ?? []
  const patterns = patternsFor(src.phrases?.pat ?? [], posList)
  const colChosen = colPicked ?? collocations.map((p) => p.text)
  const patChosen = patPicked ?? patterns.map((p) => p.text)
  // Mọi thứ lưu kèm. Cụm và mẫu thường lưu hết nên chỉ ghi số lượng cho vừa một hàng
  const extras = [
    ...(colChosen.length > 0 ? [`${colChosen.length} collocation`] : []),
    ...(patChosen.length > 0 ? [`${patChosen.length} pattern`] : []),
    ...synChosen.map((s) => s.word),
  ]

  const choosePos = (p: string) => {
    setPosFilter(p)
    // Đổi từ loại -> ô Nghĩa lưu nhận tối đa 3 nghĩa của loại đó (như popup cũ)
    const g = src.senses.find((x) => x.pos === p)
    if (p !== 'all' && g) {
      setPicked(g.vis.slice(0, 3).map((v) => ({ text: v, pos: p })))
      setTyped(null)
      setSaved(false)
    }
  }

  const toggleSection = (id: SourceId, open: boolean, empty: boolean) => {
    if (empty) {
      setForceOpen((m) => ({ ...m, [id]: !open }))
      return
    }
    const next = { ...openMap, [id]: !open }
    setOpenMap(next)
    localStorage.setItem(SECTIONS_KEY, JSON.stringify(next))
  }

  // target: bấm nút Lưu nhanh -> lưu thẳng vào bộ đó, ô chọn bộ đổi theo
  const save = (target = deckId) => {
    if (!label.text || saved || editing) return // đang sửa: nghĩa trong ô còn là của chữ cũ
    window.api.saveDesktopTranslate(
      {
        word: headword,
        meaning: vi.trim(),
        phonetic: isWord ? src.phonetic : undefined,
        pos: activePos,
        synonyms: synChosen.length > 0 ? synonymLines(synChosen) : undefined,
        // Chưa tra xong / lỗi mạng: để trống cho cửa sổ chính tự tra. Chuỗi rỗng = đã bỏ hết
        collocation: src.phrases ? colChosen.join('\n') : undefined,
        pattern: src.phrases ? patChosen.join('\n') : undefined,
      },
      target || undefined,
    )
    if (target) {
      rememberDeck(target)
      setDeckId(target)
    }
    setFullName('')
    setSaved(true)
  }

  // Alt+1/2/3 (main báo sang, thẻ không cần focus). Giữ bản mới nhất của hàm lưu
  // trong ref để chỉ đăng ký nghe một lần.
  const saveKeyRef = useRef<(index: number) => void>(() => {})
  saveKeyRef.current = (index) => {
    if (quick[index]) save(quick[index].id)
  }
  useEffect(() => window.api.onDesktopTranslateSaveKey((i) => saveKeyRef.current(i)), [])

  const copy = async () => {
    if (!vi.trim()) return
    await window.api.copyDesktopText(vi.trim())
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  // Sửa chữ gốc xong -> dịch lại từ đầu, bỏ mọi lựa chọn thuộc về chữ cũ
  const finishEdit = (next: string | null) => {
    setEditing(false)
    const value = next?.trim()
    if (!value || value === text.trim()) return
    stopSpeaking()
    setSpeaking(false)
    setPicked([])
    setTyped(null)
    setSynPicked([])
    setColPicked(null)
    setPatPicked(null)
    setPosFilter('all')
    setSaved(false)
    setSrcOpen(false)
    setForceOpen({})
    onEditText(value)
  }

  const toggleSpeak = () => {
    if (speaking) {
      stopSpeaking()
      setSpeaking(false)
      return
    }
    setSpeaking(true)
    speak(isWord ? headword : text, isWord ? 0.86 : 0.95, () => setSpeaking(false))
  }

  // Kéo thẻ bằng phần đầu thẻ (trừ nút / câu gốc): main dời cửa sổ theo con trỏ
  const dragging = useRef(false)
  const onHeadPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, textarea, .dt-srctext')) return
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    window.api.dragDesktopTranslate('start')
  }
  const onHeadPointerMove = () => {
    if (dragging.current) window.api.dragDesktopTranslate('move')
  }
  const onHeadPointerUp = () => {
    if (!dragging.current) return
    dragging.current = false
    window.api.dragDesktopTranslate('end')
  }

  const editBtn = (
    <button
      type="button"
      className="dt-ibtn sm"
      onClick={() => setEditing(true)}
      title="Sửa và dịch lại"
      aria-label="Sửa và dịch lại"
    >
      <Icon name="pencil" />
    </button>
  )

  const pickBtn = (value: string, opts: { pos?: string; className?: string; children?: ReactNode } = {}) => (
    <button
      type="button"
      key={`${opts.pos ?? ''}|${value}`}
      className={`dt-pick${opts.className ? ` ${opts.className}` : ''}${isPicked(value) ? ' is-picked' : ''}`}
      aria-pressed={isPicked(value)}
      onClick={() => pick(value, opts.pos)}
      title={
        isPicked(value)
          ? 'Bấm để bỏ nghĩa này'
          : isSentence
            ? 'Bấm để dùng nghĩa này khi lưu'
            : 'Bấm để lưu nghĩa này, chọn được nhiều nghĩa'
      }
    >
      {opts.children ?? value}
    </button>
  )

  // ---------------- Các khối nguồn
  const sections: { id: SourceId; status: Status; state: ReactNode; body: ReactNode }[] = []

  // Bản dịch chính, kèm bảng nghĩa theo từ loại
  const pushTranslation = (r: Translation, senses: PosSenses[], more: boolean) => {
    const senseCount = senses.reduce((n, x) => n + x.vis.length, 0)
    const status: Status = senseCount > 0 && r.status !== 'ok' ? 'ok' : r.status
    let state: ReactNode = null
    let body: ReactNode = null
    if (status === 'loading') {
      state = <Loading />
      body = <Skeleton />
    } else if (status === 'error') {
      state = r.limited ? 'Tạm giới hạn' : 'Mất kết nối'
      body = <ErrorRow limited={r.limited} onRetry={src.retry} />
    } else if (status === 'nomeaning') {
      state = 'Không có nghĩa'
      body = (
        <p className="dt-note">
          Không tìm thấy nghĩa tiếng Việt của “{headword}”. Có thể là chữ gõ sai, tên riêng hoặc viết
          tắt.
        </p>
      )
    } else {
      state = isWord ? `${Math.max(senseCount, 1)} nghĩa` : 'Đã dịch'
      body = (
        <>
          {r.status === 'ok' && r.text && pickBtn(r.text, { className: isWord ? 'dt-primary' : 'dt-primary long' })}
          {r.unchanged && (
            <p className="dt-note">
              {isAllProperNouns(text)
                ? 'Đây là tên riêng hoặc viết tắt nên được giữ nguyên.'
                : hasVietnameseMarks(text)
                  ? 'Đoạn này đã là tiếng Việt nên được giữ nguyên.'
                  : 'Các phần được giữ nguyên thường là tên riêng, viết tắt hoặc chữ gõ sai.'}
            </p>
          )}
          {senses
            .filter((x) => inPos(x.pos))
            .map((x) => (
              <div className="dt-grp" key={x.pos}>
                <span className="dt-pos" title={posLabelVi(x.pos)}>
                  {x.pos}
                </span>
                <div className="dt-senses">{x.vis.map((v) => pickBtn(v, { pos: x.pos, className: 'dt-sense' }))}</div>
              </div>
            ))}
          {more && <Skeleton short />}
        </>
      )
    }
    sections.push({ id: 'google', status, state, body })
  }

  // Collocation và Pattern: lưu kèm hết, bấm cụm nào thì bỏ cụm đó
  const pushPhrases = (id: 'col' | 'pat', list: Pattern[], chosen: string[], choose: (next: string[]) => void) => {
    const { name } = SOURCE_META[id]
    if (src.phrases === undefined) {
      sections.push({ id, status: 'loading', state: <Loading />, body: <Skeleton /> })
      return
    }
    if (src.phrases === null) {
      sections.push({ id, status: 'error', state: 'Mất kết nối', body: <ErrorRow onRetry={src.retry} /> })
      return
    }
    if (list.length === 0) {
      sections.push({
        id,
        status: 'empty',
        state: 'Không có kết quả',
        body: <p className="dt-empty">Không tìm thấy {name.toLowerCase()} của “{headword}”.</p>,
      })
      return
    }
    const all = list.map((p) => p.text)
    const allPicked = chosen.length === all.length
    sections.push({
      id,
      status: 'ok',
      state: chosen.length > 0 ? `Đã chọn ${chosen.length}/${all.length}` : `${all.length} ${id === 'col' ? 'cụm' : 'mẫu'}`,
      body: (
        <>
          <div className="dt-syn-bar">
            {allPicked ? 'Lưu kèm hết, bấm để bỏ bớt' : id === 'col' ? 'Bấm cụm muốn lưu kèm' : 'Bấm mẫu muốn lưu kèm'}
            <button type="button" className="dt-link" disabled={saved} onClick={() => choose(allPicked ? [] : all)}>
              {allPicked ? 'Bỏ chọn hết' : 'Chọn hết'}
            </button>
          </div>
          <div className="dt-syns dt-phrases">
            {list.map(({ text: phrase, vi: meaning }) => {
              const on = chosen.includes(phrase)
              return (
                <button
                  type="button"
                  key={phrase}
                  className="dt-syn"
                  aria-pressed={on}
                  disabled={saved}
                  onClick={() => choose(on ? chosen.filter((x) => x !== phrase) : [...chosen, phrase])}
                >
                  <Icon name={on ? 'check' : 'plus'} />
                  <span>
                    <b>{phrase}</b>
                    {meaning && <> {meaning}</>}
                  </span>
                </button>
              )
            })}
          </div>
        </>
      ),
    })
  }

  pushTranslation(src.google, src.senses, src.sensesLoading)

  if (src.parts === null) {
    sections.push({ id: 'parts', status: 'loading', state: <Loading />, body: <Skeleton short /> })
  } else if (src.parts && src.parts.length > 0) {
    sections.push({
      id: 'parts',
      status: 'ok',
      state: `${src.parts.length} từ`,
      body: (
        <div className="dt-parts">
          {src.parts.map((p, i) => (
            <span key={i}>
              {p.word}
              {shownPos(p) && (
                <span className="dt-pos" title={posLabelVi(p.pos)}>
                  {shownPos(p)}
                </span>
              )}
            </span>
          ))}
        </div>
      ),
    })
  }

  if (isWord) {
    const shown = synGroups.filter((g) => inPos(g.pos))
    const keys = shown.flatMap((g) => g.words.map(synKey))
    const total = synGroups.reduce((n, g) => n + g.words.length, 0)
    const allPicked = keys.every((k) => synPicked.includes(k))
    const locked = saved || !synReady // đã lưu rồi thì chọn thêm cũng không vào thẻ đó nữa
    if (src.synonyms === undefined) {
      sections.push({ id: 'syn', status: 'loading', state: <Loading />, body: <Skeleton /> })
    } else if (src.synonyms === null) {
      sections.push({ id: 'syn', status: 'error', state: 'Mất kết nối', body: <ErrorRow onRetry={src.retry} /> })
    } else if (total === 0) {
      sections.push({
        id: 'syn',
        status: 'empty',
        state: 'Không có kết quả',
        body: <p className="dt-empty">Không tìm thấy từ đồng nghĩa của “{headword}”.</p>,
      })
    } else {
      sections.push({
        id: 'syn',
        status: 'ok',
        state: synChosen.length > 0 ? `Đã chọn ${synChosen.length}/${total}` : `${total} từ`,
        body: (
          <>
            {!synReady ? (
              <p className="dt-note">
                Chưa lưu kèm được: database chưa có chỗ chứa từ đồng nghĩa. Chạy file
                supabase/add_card_synonyms.sql trong Supabase → SQL Editor.
              </p>
            ) : keys.length === 0 ? (
              <p className="dt-empty">Không có từ đồng nghĩa nào thuộc loại này.</p>
            ) : (
              <div className="dt-syn-bar">
                Bấm từ muốn lưu kèm
                <button
                  type="button"
                  className="dt-link"
                  disabled={locked}
                  onClick={() =>
                    setSynPicked((cur) => {
                      const rest = cur.filter((k) => !keys.includes(k))
                      return allPicked ? rest : [...rest, ...keys]
                    })
                  }
                >
                  {allPicked ? 'Bỏ chọn hết' : 'Chọn hết'}
                </button>
              </div>
            )}
            {shown.map((g) => (
              <div className="dt-grp" key={g.pos}>
                <span className="dt-pos" title={posLabelVi(g.pos)}>
                  {g.pos}
                </span>
                <div className="dt-syns">
                  {g.words.map((s) => {
                    const key = synKey(s)
                    const on = synPicked.includes(key)
                    return (
                      <button
                        type="button"
                        key={key}
                        className="dt-syn"
                        aria-pressed={on}
                        disabled={locked}
                        onClick={() =>
                          setSynPicked((cur) => (on ? cur.filter((k) => k !== key) : [...cur, key]))
                        }
                      >
                        <Icon name={on ? 'check' : 'plus'} />
                        <span>
                          <b>{s.word}</b>
                          {s.vi && <> {s.vi}</>}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </>
        ),
      })
    }

    pushPhrases('col', collocations, colChosen, setColPicked)
    pushPhrases('pat', patterns, patChosen, setPatPicked)
  }

  return (
    <div
      className="dt-root"
      // Viền trong suốt quanh thẻ (chỗ đổ bóng) cũng nhận chuột -> coi như bấm ra ngoài
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void window.api.closeDesktopTranslate()
      }}
    >
      <div
        ref={cardRef}
        className={pinned ? 'dt-card is-pinned' : 'dt-card'}
        style={{ maxHeight: maxH }}
        role="dialog"
        aria-label="Bản dịch"
      >
        {/* ① Đầu thẻ — cũng là chỗ để kéo */}
        <header
          className="dt-head"
          onPointerDown={onHeadPointerDown}
          onPointerMove={onHeadPointerMove}
          onPointerUp={onHeadPointerUp}
          onPointerCancel={onHeadPointerUp}
        >
          <div className="dt-head-main">
            {editing ? (
              <SourceEditor initial={isWord ? headword : text} onDone={finishEdit} />
            ) : isWord ? (
              <div className="dt-word">
                <strong>{headword}</strong>
                {src.phonetic && <span className="dt-phon">{src.phonetic}</span>}
                {ttsSupported && (
                  <button
                    type="button"
                    className={speaking ? 'dt-ibtn sm is-on' : 'dt-ibtn sm'}
                    onClick={toggleSpeak}
                    title={speaking ? 'Dừng đọc' : 'Nghe phát âm'}
                    aria-label={speaking ? 'Dừng đọc' : 'Nghe phát âm'}
                  >
                    <Icon name={speaking ? 'stop' : 'speak'} />
                  </button>
                )}
                {editBtn}
              </div>
            ) : (
              <>
                <p
                  className={srcOpen ? 'dt-srctext is-open' : 'dt-srctext'}
                  onClick={() => setSrcOpen((v) => !v)}
                  title={srcOpen ? 'Thu gọn' : 'Bấm để xem hết'}
                >
                  {text}
                </p>
                <div className="dt-meta">
                  <span>
                    {isSentence ? 'Câu' : 'Cụm từ'} · {src.words.length} từ
                  </span>
                  {ttsSupported && (
                    <button
                      type="button"
                      className={speaking ? 'dt-ibtn sm is-on' : 'dt-ibtn sm'}
                      onClick={toggleSpeak}
                      title={speaking ? 'Dừng đọc' : 'Nghe câu'}
                      aria-label={speaking ? 'Dừng đọc' : 'Nghe câu'}
                    >
                      <Icon name={speaking ? 'stop' : 'speak'} />
                    </button>
                  )}
                  {editBtn}
                </div>
              </>
            )}
          </div>
          <div className="dt-head-actions">
            <button
              type="button"
              className="dt-ibtn"
              aria-pressed={pinned}
              onClick={() => onPin(!pinned)}
              title={pinned ? 'Bỏ ghim' : 'Ghim thẻ (bấm ra ngoài không đóng)'}
              aria-label={pinned ? 'Bỏ ghim' : 'Ghim thẻ'}
            >
              <Icon name="pin" />
            </button>
            <button
              type="button"
              className="dt-ibtn"
              onClick={() => void window.api.openInQuickTranslate(text)}
              title="Mở trong Dịch nhanh"
              aria-label="Mở trong Dịch nhanh"
            >
              <Icon name="expand" />
            </button>
            <button
              type="button"
              className="dt-ibtn"
              onClick={() => void window.api.closeDesktopTranslate(true)}
              title="Đóng (Esc)"
              aria-label="Đóng"
            >
              <Icon name="x" />
            </button>
          </div>
        </header>

        {/* Hàng chip từ loại — lọc chung cho các khối */}
        {isWord && posList.length > 1 && (
          <div className="dt-posbar" role="group" aria-label="Lọc theo từ loại">
            <button
              type="button"
              className={posFilter === 'all' ? 'dt-chip is-active' : 'dt-chip'}
              onClick={() => choosePos('all')}
            >
              Tất cả
            </button>
            {posList.map((p) => (
              <button
                type="button"
                key={p}
                className={posFilter === p ? 'dt-chip is-active' : 'dt-chip'}
                onClick={() => choosePos(p)}
              >
                <b>{p}</b>
                {posLabelVi(p)}
              </button>
            ))}
          </div>
        )}

        {/* ② Các khối nguồn — phần duy nhất cuộn */}
        <div className="dt-body">
          {sections.map(({ id, status, state, body }) => {
            const empty = status === 'empty' || status === 'nomeaning'
            const open = status === 'error' || (empty ? !!forceOpen[id] : openMap[id] !== false)
            const meta = SOURCE_META[id]
            return (
              <section className={empty ? 'dt-src is-empty' : 'dt-src'} key={id} data-open={open}>
                <button
                  type="button"
                  className="dt-src-head"
                  aria-expanded={open}
                  onClick={() => toggleSection(id, open, empty)}
                >
                  <span className="dt-mark">{meta.mark}</span>
                  {meta.name}
                  <span className="dt-tag">{meta.tag}</span>
                  <span className={status === 'error' ? 'dt-state err' : 'dt-state'}>{state}</span>
                  <Icon name="down" className="dt-chev" />
                </button>
                {open && <div className="dt-src-body">{body}</div>}
              </section>
            )
          })}
        </div>

        {/* ③ Chân thẻ — đứng yên, luôn thấy nút Lưu */}
        <footer className="dt-foot">
          <label className="dt-field">
            <span>Nghĩa lưu</span>
            <input
              className="dt-input"
              value={vi}
              placeholder={isSentence ? 'Bấm một bản dịch ở trên hoặc tự gõ' : 'Bấm một hay nhiều nghĩa ở trên hoặc tự gõ'}
              onChange={(e) => {
                setTyped(e.target.value)
                setPicked([])
                setSaved(false) // sửa lại sau khi lưu -> cho lưu tiếp
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  save()
                }
              }}
            />
          </label>
          {/* Các khối trên có thể đang cuộn khuất: nhắc lại ở đây những gì sẽ lưu kèm */}
          {extras.length > 0 && (
            <div className="dt-field dt-with">
              <span>Lưu kèm</span>
              <p>{extras.join(', ')}</p>
              {!saved && (
                <button
                  type="button"
                  className="dt-ibtn sm"
                  onClick={() => {
                    setSynPicked([])
                    setColPicked([])
                    setPatPicked([])
                  }}
                  title="Bỏ hết phần lưu kèm"
                  aria-label="Bỏ hết phần lưu kèm"
                >
                  <Icon name="x" />
                </button>
              )}
            </div>
          )}
          {/* Chỉ có 1 bộ thì nút Lưu là đủ. Lưu xong, hàng này báo đã vào bộ nào —
              bấm nhầm nút là thấy ngay. */}
          {quick.length > 1 && (
            <div
              className="dt-quick"
              role="group"
              aria-label="Lưu nhanh vào bộ từ"
              onMouseLeave={() => setFullName('')}
            >
              {saved ? (
                <p className="dt-quick-done" role="status">
                  <Icon name="check" />
                  <span>Đã lưu vào {decks.find((d) => d.id === deckId)?.name}</span>
                </p>
              ) : (
                <>
                  <span className="dt-quick-label">{saveKeys.length > 0 ? 'Lưu Alt +' : 'Lưu nhanh'}</span>
                  {/* Không dùng title: chú thích của Windows hiện dưới con trỏ, che mất ô
                      chọn bộ và nút Lưu ở hàng dưới */}
                  {fullName && <span className="dt-quick-full">{fullName}</span>}
                  {quick.map((d, i) => {
                    const hasKey = saveKeys.includes(`Alt+${i + 1}`)
                    return (
                      <button
                        type="button"
                        key={d.id}
                        className="dt-chip"
                        disabled={!label.text}
                        onClick={() => save(d.id)}
                        onMouseEnter={(e) => {
                          const name = e.currentTarget.lastElementChild
                          setFullName(name && name.scrollWidth > name.clientWidth ? d.name : '')
                        }}
                        aria-label={`Lưu ngay vào “${d.name}”${hasKey ? ` (Alt+${i + 1})` : ''}`}
                      >
                        {hasKey && <kbd>{i + 1}</kbd>}
                        <span>{d.name}</span>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          )}
          <div className="dt-row">
            {decks.length > 0 && (
              <DeckPicker decks={decks} value={deckId} disabled={saved} onChange={setDeckId} />
            )}
            <button
              type="button"
              className="dt-ibtn"
              onClick={() => void copy()}
              disabled={!vi.trim()}
              title={copied ? 'Đã sao chép' : 'Sao chép nghĩa'}
              aria-label="Sao chép nghĩa"
            >
              <Icon name={copied ? 'check' : 'copy'} />
            </button>
            <button
              type="button"
              className={saved ? 'dt-save is-saved' : 'dt-save'}
              onClick={() => save()}
              disabled={!label.text}
              title={saved ? 'Đã lưu vào bộ từ' : 'Lưu vào bộ từ đã chọn (Enter)'}
            >
              <Icon name={saved ? 'check' : 'save'} />
              {saved ? 'Đã lưu' : 'Lưu'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

// Sửa chữ gốc ngay ở đầu thẻ. Enter, nút Dịch lại hay bấm ra chỗ khác trong thẻ = dịch
// lại; Esc = giữ chữ cũ.
function SourceEditor({ initial, onDone }: { initial: string; onDone: (text: string | null) => void }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false) // Enter/Esc gỡ ô này đi có thể kéo theo blur -> chỉ báo một lần
  const finish = (text: string | null) => {
    if (done.current) return
    done.current = true
    onDone(text)
  }

  useEffect(() => {
    const el = ref.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  // Ô cao theo chữ; dài quá thì cuộn trong ô (max-height bên CSS)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px` // + viền trên dưới
  }, [value])

  return (
    <div className="dt-edit">
      <textarea
        ref={ref}
        className="dt-input"
        rows={1}
        spellCheck={false}
        aria-label="Sửa chữ cần dịch"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.stopPropagation() // chỉ thôi sửa, không đóng thẻ
            finish(null)
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            finish(value)
          }
        }}
        onBlur={(e) => {
          // Chuyển sang app khác (ô vẫn là activeElement) thì giữ nguyên chữ đang sửa dở
          if (document.activeElement !== e.currentTarget) finish(value)
        }}
      />
      <button
        type="button"
        className="dt-retry"
        disabled={!value.trim()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => finish(value)}
        title="Dịch lại (Enter), Esc để thôi sửa"
      >
        <Icon name="refresh" />
        Dịch lại
      </button>
    </div>
  )
}

// Cùng một chữ có thể đồng nghĩa ở hai từ loại (cut: v, n) với nghĩa khác nhau
const synKey = (s: Synonym) => `${s.pos}|${s.word}`

// Chọn bộ từ — danh sách vẽ NGAY TRONG thẻ, không dùng <select>: danh sách của
// <select> là cửa sổ riêng của hệ điều hành, thò ra ngoài cửa sổ thẻ. Bấm vào đó
// hook chuột toàn cục tưởng là bấm ra ngoài và đóng luôn thẻ.
function DeckPicker({
  decks,
  value,
  disabled,
  onChange,
}: {
  decks: Deck[]
  value: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const btnRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const current = decks.find((d) => d.id === value)

  // Gõ không dấu vẫn ra ("so dem" -> "Số đếm"); nhiều chữ thì phải khớp đủ
  const shown = useMemo(() => {
    const words = foldQuery(query).split(' ').filter(Boolean)
    if (words.length === 0) return decks
    return decks.filter((d) => {
      const name = foldQuery(d.name)
      return words.every((w) => name.includes(w))
    })
  }, [decks, query])

  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active, shown])

  const show = () => {
    setQuery('')
    setActive(Math.max(0, decks.findIndex((d) => d.id === value)))
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    btnRef.current?.focus()
  }
  const choose = (i: number) => {
    if (!shown[i]) return // không có bộ nào khớp -> giữ nguyên ô tìm
    onChange(shown[i].id)
    close()
  }

  const onSearchKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing) return // bộ gõ tiếng Việt đang ghép chữ
    const last = Math.max(0, shown.length - 1)
    if (e.key === 'Escape') {
      e.stopPropagation() // chỉ đóng danh sách, không đóng thẻ
      close()
    } else if (e.key === 'ArrowDown') setActive((n) => Math.min(last, n + 1))
    else if (e.key === 'ArrowUp') setActive((n) => Math.max(0, n - 1))
    else if (e.key === 'Enter') choose(active)
    else return
    e.preventDefault()
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="dt-deck"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Bộ từ để lưu vào: ${current?.name ?? 'chưa chọn'}`}
        disabled={disabled}
        // Đang mở: đừng để ô tìm mất focus (tự đóng) rồi click lại mở ra lần nữa
        onMouseDown={(e) => open && e.preventDefault()}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          show()
        }}
      >
        <span>{current?.name ?? 'Chọn bộ từ'}</span>
        <Icon name="down" className="dt-chev" />
      </button>
      {open && (
        <div
          className="dt-deck-panel"
          // Bấm vào danh sách vẫn giữ focus ở ô tìm để không tự đóng
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
          }}
        >
          <div ref={listRef} id="dt-deck-list" className="dt-deck-list" role="listbox" aria-label="Bộ từ">
            {shown.map((d, i) => (
              <div
                key={d.id}
                id={`dt-deck-${i}`}
                role="option"
                aria-selected={d.id === value}
                className={i === active ? 'dt-deck-opt is-active' : 'dt-deck-opt'}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(i)}
              >
                <span>{d.name}</span>
                {d.id === value && <Icon name="check" />}
              </div>
            ))}
          </div>
          {shown.length === 0 && <p className="dt-empty">Không có bộ nào khớp.</p>}
          {/* Ô tìm nằm DƯỚI, sát nút: lọc bớt thì danh sách co lại mà ô không nhảy chỗ */}
          <input
            className="dt-input dt-deck-search"
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="dt-deck-list"
            aria-activedescendant={shown[active] ? `dt-deck-${active}` : undefined}
            aria-label="Tìm bộ từ"
            placeholder="Gõ để tìm bộ từ"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onSearchKeyDown}
            onBlur={() => setOpen(false)}
          />
        </div>
      )}
    </>
  )
}

function Loading() {
  return (
    <>
      <span className="dt-spin" aria-hidden="true" />
      Đang tra
    </>
  )
}

function Skeleton({ short = false }: { short?: boolean }) {
  return (
    <div className={short ? 'dt-skel short' : 'dt-skel'} aria-label="Đang tải">
      <i />
      <i />
      {!short && <i />}
    </div>
  )
}

function ErrorRow({ limited = false, onRetry }: { limited?: boolean; onRetry: () => void }) {
  return (
    <div className="dt-err">
      <Icon name="alert" />
      {limited
        ? 'Google đang tạm giới hạn lượt dịch. Đợi ít phút rồi thử lại.'
        : 'Không kết nối được dịch vụ.'}
      <button type="button" className="dt-retry" onClick={onRetry}>
        <Icon name="refresh" />
        Thử lại
      </button>
    </div>
  )
}

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import Icon from './Icon'
import {
  translate,
  translateOnlineDetailed,
  translateSenses,
  groupSensesByPos,
  glossPhrase,
  isSingleWord,
  isAllProperNouns,
  hasVietnameseMarks,
  type PosSenses,
} from '../services/translation'
import { lookupWordDetails, posLabelVi, type DictionaryPosGroup } from '../services/dictionaryDetails'
import { shortPos } from '../services/enrich'
import { foldQuery } from '../services/docSearch'
import { quickDecks, rememberDeck } from '../services/recentDecks'
import { speak, stopSpeaking, ttsSupported } from '../services/tts'
import { CloudApi, type Deck } from '../services/cloud/CloudApiClient'
import type { DesktopTranslateState } from '../vite-env'
import '../styles/desktoptranslate.css'

// ============================================================
// Popup dịch khi bôi chữ ở BẤT KỲ app nào (cửa sổ riêng, trong suốt).
//   Biểu tượng: bôi chữ xong main chỉ hiện nút nhỏ cạnh con trỏ. Rê chuột vào
//     là tải trước bản dịch; giữ 250ms hoặc bấm thì xin main mở thẻ.
//   Thẻ nhiều nguồn: mỗi nguồn một khối gập/mở được, trạng thái riêng.
//     Từ đơn: Từ điển EngMaster (offline) · Google Dịch · Anh–Anh & ví dụ
//     Câu/cụm: Google Dịch · Nghĩa từng từ (offline)
//   Bấm một dòng nghĩa bất kỳ để đổ vào ô "Nghĩa lưu", rồi Lưu vào bộ từ.
// Mockup: EngMaster_Redesign/13-dich-nhanh
// ============================================================

const HOVER_OPEN_MS = 250
const SECTIONS_KEY = 'desktop_translate_sections' // khối nào đang gập (nhớ giữa các lần)
const POS_ORDER = ['n', 'v', 'adj', 'adv']

type Status = 'loading' | 'ok' | 'empty' | 'error' | 'nomeaning'
type SourceId = 'offline' | 'google' | 'en' | 'gloss'

const SOURCE_META: Record<SourceId, { mark: string; name: string; tag: string }> = {
  offline: { mark: 'E', name: 'Từ điển EngMaster', tag: 'offline' },
  google: { mark: 'G', name: 'Google Dịch', tag: 'online' },
  en: { mark: 'A', name: 'Anh–Anh & ví dụ', tag: 'online' },
  gloss: { mark: 'E', name: 'Nghĩa từng từ', tag: 'offline' },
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
interface GoogleResult {
  status: Status
  text?: string
  unchanged?: boolean
}

// Tải các nguồn cho một đoạn chữ. active = false thì chưa gọi mạng (biểu tượng
// chưa được rê tới) — bôi chữ chỉ để copy không tốn request nào.
function useSources(text: string, active: boolean) {
  const kind: 'word' | 'phrase' = isSingleWord(text) ? 'word' : 'phrase'
  const offline = useMemo(() => (kind === 'word' ? translate(text) : null), [kind, text])
  const words = useMemo(() => text.trim().split(/\s+/).filter(Boolean), [text])
  const gloss = useMemo(() => (kind === 'phrase' ? glossPhrase(text) : []), [kind, text])
  const [attempt, setAttempt] = useState(0) // bấm "Thử lại" -> tải lại các nguồn online
  const [google, setGoogle] = useState<GoogleResult>({ status: 'loading' })
  const [senses, setSenses] = useState<PosSenses[] | null>(null)
  const [details, setDetails] = useState<{ groups: DictionaryPosGroup[]; phonetic?: string } | null>(
    null,
  )

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setGoogle({ status: 'loading' })
    translateOnlineDetailed(text)
      .then((o) => {
        if (cancelled) return
        if (o.status === 'ok') setGoogle({ status: 'ok', text: o.text, unchanged: o.unchanged })
        else setGoogle({ status: o.status === 'no-meaning' ? 'nomeaning' : 'error' })
      })
      .catch(() => !cancelled && setGoogle({ status: 'error' }))
    return () => {
      cancelled = true
    }
  }, [active, text, attempt])

  useEffect(() => {
    if (!active || kind !== 'word') return
    let cancelled = false
    const word = text.trim().toLowerCase()
    setSenses(null)
    setDetails(null)
    translateSenses(word)
      .then((list) => !cancelled && setSenses(groupSensesByPos(list)))
      .catch(() => !cancelled && setSenses([]))
    lookupWordDetails(word)
      .then((d) => !cancelled && setDetails({ groups: d.groups, phonetic: d.phonetic }))
      .catch(() => !cancelled && setDetails({ groups: [] }))
    return () => {
      cancelled = true
    }
  }, [active, kind, text, attempt])

  // Anh–Anh chỉ dùng định nghĩa + ví dụ. Không có gì mà Google cũng không với tới
  // được thì là mất mạng, không phải "từ này không có định nghĩa".
  const enGroups = (details?.groups ?? []).filter((g) => g.usages.length > 0)
  const enStatus: Status = !details
    ? 'loading'
    : enGroups.length > 0
      ? 'ok'
      : google.status === 'error'
        ? 'error'
        : 'empty'

  return {
    kind,
    offline,
    words,
    gloss,
    google,
    senses: senses ?? [],
    sensesLoading: kind === 'word' && senses === null,
    enGroups,
    enStatus,
    phonetic: offline?.phonetic || details?.phonetic,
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
  return <Translator key={seq} initial={state} />
}

// ------------------------------------------------------------------ Biểu tượng + thẻ
function Translator({ initial }: { initial: DesktopTranslateState }) {
  const text = initial.text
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

function TranslateCard({
  text,
  src,
  pinned,
  maxH,
  saveKeys,
  onPin,
}: {
  text: string
  src: Sources
  pinned: boolean
  maxH: number
  saveKeys: string[]
  onPin: (on: boolean) => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const isWord = src.kind === 'word'
  const headword = (isWord && src.offline?.word) || text.trim()

  // Nghĩa sẽ lưu: người dùng bấm/sửa rồi thì không tự ghi đè nữa
  const [vi, setVi] = useState('')
  const [touched, setTouched] = useState(false)
  const [picked, setPicked] = useState<{ text: string; pos?: string } | null>(null)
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

  // Ô Nghĩa lưu mặc định: từ điển offline có ngay thì lấy; không thì chờ Google
  useEffect(() => {
    if (touched) return
    if (isWord && src.offline?.vi) setVi(src.offline.vi)
    else if (src.google.status === 'ok' && !src.google.unchanged) setVi(src.google.text ?? '')
  }, [touched, isWord, src.offline, src.google])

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
    // Biểu tượng bị gỡ khi mở thẻ nên không có mouseleave -> cửa sổ còn đang nhận
    // chuột. Trả về click-xuyên-qua; con trỏ vào thẻ thì mouseenter bật lại.
    void window.api.setDesktopHover(false)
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
    const seen: string[] = []
    for (const g of src.senses) if (!seen.includes(g.pos)) seen.push(g.pos)
    for (const g of src.enGroups) if (!seen.includes(g.pos)) seen.push(g.pos)
    const rank = (p: string) => (POS_ORDER.includes(p) ? POS_ORDER.indexOf(p) : POS_ORDER.length)
    return seen.sort((a, b) => rank(a) - rank(b))
  }, [src.senses, src.enGroups])
  const inPos = (p: string) => posFilter === 'all' || posFilter === p

  // Từ loại lưu kèm: nghĩa vừa bấm thuộc loại nào > loại đang lọc > loại của từ điển offline > loại đầu
  const offlinePos = src.offline?.pos ? shortPos(src.offline.pos) : undefined
  const activePos =
    picked?.pos ??
    (posFilter !== 'all'
      ? posFilter
      : offlinePos && posList.includes(offlinePos)
        ? offlinePos
        : posList[0] ?? offlinePos)

  const pick = (value: string, pos?: string) => {
    setVi(value)
    setPicked({ text: value, pos })
    setTouched(true)
    setSaved(false)
  }

  const choosePos = (p: string) => {
    setPosFilter(p)
    // Đổi từ loại -> ô Nghĩa lưu nhận tối đa 3 nghĩa của loại đó (như popup cũ)
    const g = src.senses.find((x) => x.pos === p)
    if (p !== 'all' && g) {
      setVi(g.vis.slice(0, 3).join(', '))
      setPicked({ text: '', pos: p })
      setTouched(true)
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
    const meaning = vi.trim()
    if (!meaning || saved) return
    window.api.saveDesktopTranslate(
      { word: headword, meaning, phonetic: isWord ? src.phonetic : undefined, pos: activePos },
      target || undefined,
    )
    if (target) {
      rememberDeck(target)
      setDeckId(target)
    }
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
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, .dt-srctext')) return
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

  const pickBtn = (value: string, opts: { pos?: string; className?: string; children?: ReactNode } = {}) => (
    <button
      type="button"
      key={`${opts.pos ?? ''}|${value}`}
      className={`dt-pick${opts.className ? ` ${opts.className}` : ''}${picked?.text === value ? ' is-picked' : ''}`}
      onClick={() => pick(value, opts.pos)}
      title="Bấm để dùng nghĩa này khi lưu"
    >
      {opts.children ?? value}
    </button>
  )

  // ---------------- Các khối nguồn
  const sections: { id: SourceId; status: Status; state: ReactNode; body: ReactNode }[] = []

  if (isWord) {
    const off = src.offline
    sections.push({
      id: 'offline',
      status: off?.vi ? 'ok' : 'empty',
      state: off?.vi ? '1 nghĩa' : 'Không có kết quả',
      body: !off?.vi ? (
        <p className="dt-empty">Từ này chưa có trong từ điển offline.</p>
      ) : offlinePos && !inPos(offlinePos) ? (
        // Đang lọc từ loại khác -> khối offline cũng theo bộ lọc chung
        <p className="dt-empty">Không có nghĩa {posLabelVi(posFilter).toLowerCase()} trong từ điển offline.</p>
      ) : (
        pickBtn(off.vi, {
          pos: offlinePos,
          children: (
            <>
              {off.pos && <span className="dt-pos">{shortPos(off.pos)}</span>}
              {off.vi}
            </>
          ),
        })
      ),
    })
  }

  {
    const g = src.google
    const senseCount = src.senses.reduce((n, x) => n + x.vis.length, 0)
    const hasSenses = isWord && senseCount > 0
    const status: Status = hasSenses && g.status !== 'ok' ? 'ok' : g.status
    let state: ReactNode = null
    let body: ReactNode = null
    if (status === 'loading') {
      state = <Loading />
      body = <Skeleton />
    } else if (status === 'error') {
      state = 'Mất kết nối'
      body = <ErrorRow onRetry={src.retry} />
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
          {g.status === 'ok' && g.text && pickBtn(g.text, { className: isWord ? 'dt-primary' : 'dt-primary long' })}
          {g.unchanged && (
            <p className="dt-note">
              {isAllProperNouns(text)
                ? 'Đây là tên riêng hoặc viết tắt nên được giữ nguyên.'
                : hasVietnameseMarks(text)
                  ? 'Đoạn này đã là tiếng Việt nên được giữ nguyên.'
                  : 'Các phần được giữ nguyên thường là tên riêng, viết tắt hoặc chữ gõ sai.'}
            </p>
          )}
          {src.senses
            .filter((x) => inPos(x.pos))
            .map((x) => (
              <div className="dt-grp" key={x.pos}>
                <span className="dt-pos" title={posLabelVi(x.pos)}>
                  {x.pos}
                </span>
                <div className="dt-senses">{x.vis.map((v) => pickBtn(v, { pos: x.pos, className: 'dt-sense' }))}</div>
              </div>
            ))}
          {isWord && src.sensesLoading && <Skeleton short />}
        </>
      )
    }
    sections.push({ id: 'google', status, state, body })
  }

  if (isWord) {
    const st = src.enStatus
    let state: ReactNode = null
    let body: ReactNode = null
    if (st === 'loading') {
      state = <Loading />
      body = <Skeleton />
    } else if (st === 'error') {
      state = 'Mất kết nối'
      body = <ErrorRow onRetry={src.retry} />
    } else if (st === 'empty') {
      state = 'Không có kết quả'
      body = <p className="dt-empty">Không tìm thấy định nghĩa Anh–Anh cho “{headword}”.</p>
    } else {
      const total = src.enGroups.reduce((n, g) => n + g.usages.length, 0)
      const visible = src.enGroups.filter((g) => inPos(g.pos))
      // "Tất cả": mỗi từ loại 1 định nghĩa cho gọn; đã chọn một từ loại thì tới 3
      const per = posFilter === 'all' ? 1 : 3
      const shown = visible.reduce((n, g) => n + Math.min(g.usages.length, per), 0)
      const hidden = visible.reduce((n, g) => n + g.usages.length, 0) - shown
      state = `${total} định nghĩa`
      body = (
        <>
          {visible.map((g) => (
            <div key={g.pos}>
              <div className="dt-grp-label">
                <span className="dt-pos">{g.pos}</span>
                {posLabelVi(g.pos)}
              </div>
              {g.usages.slice(0, per).map((u, i) => (
                <div className="dt-usage" key={`${u.definition}-${i}`}>
                  <span className="dt-usage-no">{i + 1}</span>
                  <div>
                    {pickBtn(u.definitionVi ?? u.definition, { pos: g.pos })}
                    {u.definitionVi && <p className="dt-def-en">{u.definition}</p>}
                    {u.example && (
                      <div className="dt-ex">
                        <q>{u.example}</q>
                        {u.exampleVi && <span>{u.exampleVi}</span>}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
          {hidden > 0 && (
            <button type="button" className="dt-link" onClick={() => void window.api.openInQuickTranslate(text)}>
              Xem thêm {hidden} định nghĩa trong Dịch nhanh <Icon name="right" />
            </button>
          )}
        </>
      )
    }
    sections.push({ id: 'en', status: st, state, body })
  } else {
    sections.push({
      id: 'gloss',
      status: 'ok',
      state: `${src.words.length} từ`,
      body: (
        <>
          <dl className="dt-gloss">
            {src.gloss.map((g, i) => (
              <div className="dt-gloss-item" key={`${g.word}-${i}`}>
                <dt>{g.word}</dt>
                <dd className={g.vi ? undefined : 'none'}>{g.vi ?? '—'}</dd>
              </div>
            ))}
          </dl>
          {src.words.length > src.gloss.length && (
            <p className="dt-note">+{src.words.length - src.gloss.length} từ nữa</p>
          )}
        </>
      ),
    })
  }

  const isSentence = /[.!?]["”’)]?$/.test(text.trim()) || src.words.length > 6

  return (
    <div className="dt-root">
      <div
        ref={cardRef}
        className={pinned ? 'dt-card is-pinned' : 'dt-card'}
        style={{ maxHeight: maxH }}
        role="dialog"
        aria-label="Bản dịch"
        // Vào thẻ -> bật nhận chuột (để bấm nút); rời thẻ -> để click xuyên qua
        onMouseEnter={() => void window.api.setDesktopHover(true)}
        onMouseLeave={() => {
          if (!dragging.current) void window.api.setDesktopHover(false)
        }}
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
            {isWord ? (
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
              placeholder="Bấm một nghĩa ở trên hoặc tự gõ"
              onChange={(e) => {
                setVi(e.target.value)
                setPicked(null)
                setTouched(true)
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
          {/* Chỉ có 1 bộ thì nút Lưu là đủ. Lưu xong, hàng này báo đã vào bộ nào —
              bấm nhầm nút là thấy ngay. */}
          {quick.length > 1 && (
            <div className="dt-quick" role="group" aria-label="Lưu nhanh vào bộ từ">
              {saved ? (
                <p className="dt-quick-done" role="status">
                  <Icon name="check" />
                  <span>Đã lưu vào {decks.find((d) => d.id === deckId)?.name}</span>
                </p>
              ) : (
                <>
                  <span className="dt-quick-label">{saveKeys.length > 0 ? 'Lưu Alt +' : 'Lưu nhanh'}</span>
                  {quick.map((d, i) => {
                    const hasKey = saveKeys.includes(`Alt+${i + 1}`)
                    return (
                      <button
                        type="button"
                        key={d.id}
                        className="dt-chip"
                        disabled={!vi.trim()}
                        onClick={() => save(d.id)}
                        title={`Lưu ngay vào “${d.name}”${hasKey ? ` (Alt+${i + 1})` : ''}`}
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
              disabled={!vi.trim()}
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
        title="Chọn bộ từ để lưu vào"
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

function ErrorRow({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="dt-err">
      <Icon name="alert" />
      Không kết nối được dịch vụ.
      <button type="button" className="dt-retry" onClick={onRetry}>
        <Icon name="refresh" />
        Thử lại
      </button>
    </div>
  )
}

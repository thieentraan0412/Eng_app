import { useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from 'react'
import { CloudApi, type Deck, type Card } from '../services/cloud/CloudApiClient'
import { previewInterval, type Rating } from '../services/srs'
import { speak, stopSpeaking, ttsSupported, unlockSpeech } from '../services/tts'
import {
  DIRECTION_LABEL,
  LISTEN_REPEAT_LABEL,
  REVIEW_DIRECTIONS,
  listenTimes,
  loadDirection,
  loadListenRepeat,
  nextDirection,
  nextListenRepeat,
  saveDirection,
  saveListenRepeat,
  type ListenRepeat,
  type ReviewDirection,
} from '../services/reviewPrefs'
import { track } from '../services/studyTracker'
import Icon, { type IconName } from '../components/Icon'
import ConfirmDialog from '../components/ConfirmDialog'
import '../styles/flashcard.css'

// Nút loa phát âm 1 lần (câu ví dụ) — dừng nổi bọt để không lật thẻ khi bấm
function SpeakButton({ text }: { text: string }) {
  if (!ttsSupported) return null
  return (
    <button
      type="button"
      className="rev-ibtn"
      title="Phát âm"
      onClick={(e) => {
        e.stopPropagation()
        speak(text)
      }}
    >
      <Icon name="speak" />
    </button>
  )
}

// Nút loa cạnh TỪ: bật/tắt chế độ TỰ PHÁT ÂM (mờ đi khi đã tắt)
function SpeakToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  if (!ttsSupported) return null
  return (
    <button
      type="button"
      className={on ? 'rev-ibtn' : 'rev-ibtn is-off'}
      title={on ? 'Đang tự phát âm — bấm để tắt' : 'Tự phát âm đang tắt — bấm để bật'}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      <Icon name="speak" />
    </button>
  )
}

// Ngày hôm nay theo GIỜ ĐỊA PHƯƠNG (yyyy-mm-dd) — so với srs_due_date để đếm thẻ đến hạn
function todayLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

// Chiều Nghe: độ dài từ để đoán chính tả — số chữ cái (bỏ khoảng trắng) và số từ.
const wordLetters = (w: string) => w.replace(/\s/g, '').length
const wordParts = (w: string) => w.trim().split(/\s+/).filter(Boolean).length

// Tìm ký tự đầu tiên người dùng nhập sai hoặc còn thiếu.
function firstMismatchIndex(answer: string, input: string): number {
  const expected = answer.toLocaleLowerCase()
  const actual = input.toLocaleLowerCase()
  const limit = Math.min(expected.length, actual.length)
  let i = 0
  while (i < limit && expected[i] === actual[i]) i += 1
  return i
}

// Bộ "Từ đã lưu khi đọc" — hiện icon bóng đèn thay chữ cái đầu (giống mockup)
const SAVED_DECK_NAME = 'Từ đã lưu khi đọc'

const DIRECTION_ICON: Record<ReviewDirection, IconName> = {
  en: 'repeat',
  vi: 'lang',
  listen: 'headphone',
}
const DIRECTION_TITLE: Record<ReviewDirection, string> = {
  en: 'Mặt trước hiện từ tiếng Anh',
  vi: 'Mặt trước hiện nghĩa tiếng Việt — gõ ra từ tiếng Anh',
  listen: 'Mặt trước chỉ phát âm từ — nghe rồi gõ lại từ tiếng Anh',
}
// Tốc độ đọc ở chiều Nghe: bình thường / chậm (nút "Nghe chậm", và khi gõ sai)
const SAY_RATE = 0.95
const SAY_RATE_SLOW = 0.6
// Chiều Nghe đọc lặp (Cài đặt "Số lần đọc"): nghỉ giữa hai lượt đọc. Kiểu "đến khi gõ đúng"
// nghỉ lâu hơn để kịp gõ; đang gõ dở thì hoãn lượt kế tới khi ngừng gõ một chút.
const REPEAT_GAP_MS = 1200
const REPEAT_GAP_UNTIL_MS = 2800
const REPEAT_TYPING_IDLE_MS = 1200
const LISTEN_REPEAT_TITLE: Record<ListenRepeat, string> = {
  once: 'Đọc 1 lần khi thẻ hiện',
  multi: 'Đọc nhiều lần liền khi thẻ hiện',
  until: 'Đọc lặp lại đến khi bạn gõ đúng',
}

export default function FlashcardPage() {
  // Kèm danh sách thẻ từng bộ để hiện tiến độ: đã học bao nhiêu / đến hạn bao nhiêu
  const [decks, setDecks] = useState<{ deck: Deck; cards: Card[] }[] | null>(null)
  const [session, setSession] = useState<Deck | null>(null)
  // Tiến độ ôn trên cloud (chứa danh sách thẻ đã học qua của từng bộ)
  const [rvMap, setRvMap] = useState<Map<string, ReviewSaved>>(() => new Map())
  // Số thẻ đã ôn hôm nay — cho vòng tròn tiến độ ở dải tổng quan
  const [reviewedToday, setReviewedToday] = useState(0)
  // Chiều học chọn trước khi vào phiên (dùng chung khóa với ReviewSession và Cài đặt)
  const [direction, setDirection] = useState<ReviewDirection>(loadDirection)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    setDecks(null)
    setLoadError(null)
    ;(async () => {
      const ds = await CloudApi.listDecks()
      const withCards = await Promise.all(
        ds.map(async (deck) => ({ deck, cards: await CloudApi.listCards(deck.id) })),
      )
      if (!cancelled) setDecks(withCards)
    })().catch((error) => {
      if (cancelled) return
      setDecks([])
      setLoadError((error as Error).message || 'Không thể tải dữ liệu ôn tập.')
    })
    CloudApi.listReviewProgress()
      .then((rows) => {
        if (!cancelled)
          setRvMap(new Map(rows.map((r) => [r.deck_id, r.data as ReviewSaved])))
      })
      .catch(() => {
        /* offline -> dùng bản local trong rvPick */
      })
    CloudApi.studyStatsByDay(1)
      .then((rows) => {
        if (!cancelled) {
          const cloudCount = rows[rows.length - 1]?.cards_reviewed ?? 0
          setReviewedToday((current) => Math.max(current, cloudCount))
        }
      })
      .catch(() => {
        if (!cancelled) setReviewedToday(0)
      })
    return () => {
      cancelled = true
    }
  }, [session, reloadKey]) // quay lại từ phiên ôn -> tải lại số liệu mới nhất

  const pickDirection = (d: ReviewDirection) => {
    setDirection(d)
    saveDirection(d)
  }

  // Chiều Nghe: thẻ đầu tiên tự đọc khi phiên vừa mở. Safari iOS chỉ cho tự đọc sau một
  // lượt đọc nằm trong thao tác bấm -> mở khóa giọng đọc ngay lúc bấm vào bộ.
  const openSession = (deck: Deck) => {
    if (direction === 'listen') unlockSpeech()
    setSession(deck)
  }

  if (session) {
    return (
      <ReviewSession
        deck={session}
        onExit={() => setSession(null)}
        onReviewed={() => setReviewedToday((count) => count + 1)}
      />
    )
  }

  const today = todayLocal()

  // Thẻ đã ĐI QUA trong phiên ôn (danh sách `s` lưu cloud/local). Gộp của mọi bộ: thẻ
  // được chuyển sang bộ khác vẫn là thẻ đã học.
  const seenSet = new Set(
    (decks ?? []).flatMap(({ deck }) => rvPick(deck.id, rvMap.get(deck.id) ?? null)?.s ?? []),
  )

  // Số liệu từng bộ + tổng thẻ đến hạn hôm nay
  const rows = (decks ?? []).map(({ deck, cards }) => {
    // "Đã học" = đã đi qua trong phiên ôn, hoặc đã bấm đánh giá SRS ít nhất 1 lần
    const learned = cards.filter((c) => c.srs_reps > 0 || seenSet.has(c.id)).length
    const due = cards.filter((c) => c.srs_due_date <= today).length
    const pct = cards.length ? Math.round((learned / cards.length) * 100) : 0
    return { deck, cards, learned, due, pct }
  })
  const totalDue = rows.reduce((s, r) => s + r.due, 0)
  // Bộ sẽ mở khi bấm "Ôn ngay": nhiều thẻ đến hạn nhất
  const topDue = rows.filter((r) => r.due > 0).sort((a, b) => b.due - a.due)[0]
  // % tiến độ ôn của HÔM NAY: đã ôn / (đã ôn + còn đến hạn)
  const dayTotal = reviewedToday + totalDue
  const dayPct = dayTotal ? Math.round((reviewedToday / dayTotal) * 100) : 0

  return (
    <div className="page fc-page">
      <div className="fc-head">
        <div>
          <h1>Ôn tập</h1>
          <p>Lịch lặp lại ngắt quãng (SRS) — chọn một bộ để ôn những thẻ đến hạn hôm nay.</p>
        </div>
        <div className="fc-seg" role="group" aria-label="Chiều học">
          {REVIEW_DIRECTIONS.map((d) => (
            <button
              key={d}
              className={direction === d ? 'is-active' : ''}
              aria-pressed={direction === d}
              onClick={() => pickDirection(d)}
              title={DIRECTION_TITLE[d]}
            >
              <Icon name={DIRECTION_ICON[d]} /> {DIRECTION_LABEL[d]}
            </button>
          ))}
        </div>
      </div>

      {/* ----------------------------------------------------- Tổng quan */}
      {decks && decks.length > 0 && (
        <div className="fc-due-banner">
          <span className="fc-ring" style={{ ['--p' as string]: dayPct }}>
            <span>{dayPct}%</span>
          </span>
          <span className="fc-due-txt">
            <b>
              {totalDue > 0 ? `${totalDue} thẻ đến hạn hôm nay` : 'Không còn thẻ nào đến hạn'}
            </b>
            <span>
              {reviewedToday > 0
                ? `Đã ôn ${reviewedToday} thẻ hôm nay — tiếp tục giữ chuỗi ngày học.`
                : totalDue > 0
                  ? 'Chưa ôn thẻ nào — bắt đầu để giữ chuỗi ngày học.'
                  : 'Bạn đã hoàn thành lịch ôn hôm nay. Có thể học lại cả bộ bất cứ lúc nào.'}
            </span>
          </span>
          <span className="fc-spacer" />
          {topDue && (
            <button
              className="fc-btn fc-btn-primary fc-btn-lg"
              onClick={() => openSession(topDue.deck)}
              title={`Mở bộ nhiều thẻ đến hạn nhất: ${topDue.deck.name}`}
            >
              <Icon name="play" /> Ôn ngay
            </button>
          )}
        </div>
      )}

      {/* ------------------------------------------------------- Chọn bộ */}
      {loadError ? (
        <div className="fc-empty">
          <Icon name="alert" />
          <b>Không thể tải dữ liệu ôn tập</b>
          <p>{loadError}</p>
          <button className="fc-btn" type="button" onClick={() => setReloadKey((key) => key + 1)}>
            <Icon name="refresh" /> Thử lại
          </button>
        </div>
      ) : !decks ? (
        <p className="muted">Đang tải…</p>
      ) : decks.length === 0 ? (
        <div className="fc-empty">
          <Icon name="layers" />
          <b>Chưa có bộ từ nào</b>
          <p>Tạo bộ từ và thêm thẻ ở mục Từ vựng để bắt đầu ôn theo lịch SRS.</p>
        </div>
      ) : (
        <>
          <h2 className="fc-section-label">Chọn bộ để ôn</h2>
          <section className="fc-grid">
            {rows.map(({ deck, cards, learned, due, pct }) => (
              <button
                key={deck.id}
                className="fc-deck"
                disabled={cards.length === 0}
                onClick={() => openSession(deck)}
              >
                <span className="fc-deck-top">
                  <span className="fc-deck-mark">
                    {deck.name.trim() === SAVED_DECK_NAME ? (
                      <Icon name="bulb" />
                    ) : (
                      deck.name.trim().charAt(0).toUpperCase()
                    )}
                  </span>
                  <span className="fc-deck-txt">
                    <span className="fc-deck-name">{deck.name}</span>
                    <span className="fc-deck-desc">
                      Đã học {learned} / {cards.length} từ · {pct}%
                    </span>
                  </span>
                </span>

                <span className="fc-bar">
                  <i style={{ width: `${pct}%` }} />
                </span>

                <span className="fc-deck-meta">
                  {cards.length === 0 ? (
                    <span className="fc-badge">Chưa có thẻ</span>
                  ) : due > 0 ? (
                    <span className="fc-badge warn dot">{due} đến hạn</span>
                  ) : (
                    <span className="fc-badge ok">
                      <Icon name="check" /> Xong hôm nay
                    </span>
                  )}
                  <span className="fc-deck-go">
                    {cards.length === 0 ? (
                      'Chưa thể ôn'
                    ) : (
                      <>
                        Bắt đầu <Icon name="right" />
                      </>
                    )}
                  </span>
                </span>
              </button>
            ))}
          </section>
        </>
      )}
    </div>
  )
}

// ---------- Lưu phiên ôn đang dở (localStorage + Supabase) ----------
// Lưu thứ tự thẻ + thẻ đang học, ghi song song 2 nơi; khi vào đọc bản có `t` mới hơn
// -> app / web PC / điện thoại đều mở đúng thẻ gần nhất đang ôn.
interface ReviewSaved {
  q: string[] // thứ tự id thẻ trong phiên
  cur: string | null // id thẻ đang học
  i: number // vị trí dự phòng (khi thẻ đang học bị xóa)
  d: number // số thẻ đã ôn
  p: boolean // true = chế độ "học lại cả bộ"
  t?: number // thời điểm lưu (ms)
  s?: string[] // id các thẻ ĐÃ HỌC QUA (giữ vĩnh viễn, không xóa khi xong phiên)
  r?: boolean // true = thứ tự phiên đã xáo ngẫu nhiên (phiên lưu từ bản cũ thì chưa)
}

const rvKey = (deckId: string) => `rv_progress_${deckId}`

// Xáo thứ tự thẻ (Fisher–Yates) — trả về mảng mới. Mỗi phiên ôn hiện đủ mọi thẻ,
// mỗi thẻ đúng 1 lần, theo thứ tự ngẫu nhiên chứ không theo thứ tự có sẵn trong bộ.
function shuffled<T>(list: T[]): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function rvLocal(deckId: string): ReviewSaved | null {
  try {
    return JSON.parse(localStorage.getItem(rvKey(deckId)) ?? '') as ReviewSaved
  } catch {
    return null
  }
}

// Gộp tiến độ local vs cloud: lấy bản lưu sau cùng
function rvPick(deckId: string, cloud: ReviewSaved | null): ReviewSaved | null {
  const local = rvLocal(deckId)
  if (local && cloud) return (cloud.t ?? 0) > (local.t ?? 0) ? cloud : local
  return cloud ?? local
}

const RATINGS: { key: Rating; label: string; cls: string }[] = [
  { key: 'again', label: 'Lại (1)', cls: 'again' },
  { key: 'hard', label: 'Khó (2)', cls: 'hard' },
  { key: 'good', label: 'Được (3)', cls: 'good' },
  { key: 'easy', label: 'Dễ (4)', cls: 'easy' },
]

function ReviewSession({
  deck,
  onExit,
  onReviewed,
}: {
  deck: Deck
  onExit: () => void
  onReviewed: () => void
}) {
  const [queue, setQueue] = useState<Card[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [done, setDone] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // Chế độ "học lại": ôn qua tất cả thẻ, KHÔNG cập nhật lịch SRS
  const [practice, setPractice] = useState(false)
  // Chiều thẻ: Anh→Việt (mặc định) · Việt→Anh (mặt trước hiện nghĩa)
  //           · Nghe→Anh (mặt trước chỉ phát âm từ, nghe rồi gõ lại)
  const [direction, setDirection] = useState<ReviewDirection>(loadDirection)
  const frontVi = direction === 'vi'
  const listen = direction === 'listen'
  // Mặt trước che từ tiếng Anh (Việt→Anh, Nghe→Anh) -> có gợi ý lộ dần chữ cái
  const hideWord = direction !== 'en'
  // Chiều Nghe: đang đọc kiểu nào (để sáng nút loa tương ứng)
  const [saying, setSaying] = useState<'normal' | 'slow' | null>(null)
  const sayTokenRef = useRef(0)
  const sayTimerRef = useRef<number | null>(null)
  // Chiều Nghe: số lần đọc (1 lần / nhiều lần / đến khi gõ đúng) — dùng chung với Cài đặt
  const [listenRepeat, setListenRepeat] = useState<ListenRepeat>(loadListenRepeat)
  // Số lượt còn phải đọc thêm trong vòng lặp hiện tại (Infinity = đến khi gõ đúng)
  const repeatLeftRef = useRef(0)
  const repeatTimerRef = useRef<number | null>(null)
  // Lần gõ gần nhất — đang gõ dở thì hoãn lượt đọc lặp kế tiếp
  const lastTypeAtRef = useRef(0)
  // Câu ví dụ của riêng bạn — nhập ở mặt sau thẻ, lưu thêm vào ví dụ của thẻ
  const [myEx, setMyEx] = useState('')
  const [savingEx, setSavingEx] = useState(false)
  const [ratingCard, setRatingCard] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Card | null>(null)
  const [deletingCard, setDeletingCard] = useState(false)
  // Chế độ Việt→Anh: gõ từ tiếng Anh; đúng thì tự sang từ mới
  // Gắn nội dung nhập với đúng thẻ để sự kiện bàn phím/IME đến trễ từ thẻ cũ
  // không thể làm giá trị đó xuất hiện trên thẻ mới.
  const [typedEntry, setTypedEntry] = useState<{ cardId: string | null; value: string }>({
    cardId: null,
    value: '',
  })
  const [answerState, setAnswerState] = useState<'idle' | 'correct' | 'wrong'>('idle')
  // Số chữ cái đã được gợi ý (lộ dần từ đầu từ)
  const [hintLevel, setHintLevel] = useState(0)
  // Tự phát âm từ tiếng Anh khi từ xuất hiện (mặc định BẬT; bấm loa để tắt)
  const [autoSpeak, setAutoSpeak] = useState(() => localStorage.getItem('fc_autospeak') !== '0')
  // Bật/tắt ô gõ từ tiếng Anh ở mặt trước (mặc định BẬT; nhớ lựa chọn)
  const [showTyping, setShowTyping] = useState(() => localStorage.getItem('fc_show_typing') !== '0')
  // Bật/tắt câu ví dụ ở mặt sau (cả ví dụ có sẵn lẫn ô tự viết; mặc định BẬT)
  const [showExamples, setShowExamples] = useState(() => localStorage.getItem('fc_show_examples') !== '0')
  const answerRef = useRef<HTMLInputElement>(null)
  const activeCardIdRef = useRef<string | null>(null)
  const isComposingRef = useRef(false)
  const answerAdvanceTimerRef = useRef<number | null>(null)
  const deletePausedAdvanceRef = useRef(false)
  const ratingRef = useRef(false)
  const savingExRef = useRef(false)
  const deletingCardRef = useRef(false)
  const mountedRef = useRef(true)
  // Vuốt ngang (mobile) để chuyển thẻ
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)

  // Xóa ngay cả giá trị DOM lẫn state để không có một nhịp nào ô nhập còn giữ từ cũ.
  // Việc này vẫn tái sử dụng cùng input nên không làm đóng bàn phím trên mobile.
  const resetTyping = () => {
    isComposingRef.current = false
    if (answerAdvanceTimerRef.current !== null) {
      window.clearTimeout(answerAdvanceTimerRef.current)
      answerAdvanceTimerRef.current = null
    }
    if (answerRef.current) answerRef.current.value = ''
    setTypedEntry({ cardId: null, value: '' })
    setAnswerState('idle')
    setHintLevel(0)
  }

  const resetCardInput = () => {
    resetTyping()
    setMyEx('')
  }

  const toggleCard = () => {
    // Lật qua lại chỉ đổi mặt thẻ: giữ nguyên nội dung đã gõ, trạng thái đúng/sai
    // và mức gợi ý. Các dữ liệu này chỉ được xóa khi thực sự chuyển/đổi thẻ.
    setFlipped((value) => !value)
  }

  const toggleTyping = () => {
    resetTyping()
    setShowTyping((v) => {
      const nv = !v
      localStorage.setItem('fc_show_typing', nv ? '1' : '0')
      return nv
    })
  }

  const toggleExamples = () => {
    setShowExamples((v) => {
      const nv = !v
      localStorage.setItem('fc_show_examples', nv ? '1' : '0')
      return nv
    })
  }

  // Đổi chiều: Anh→Việt → Việt→Anh → Nghe→Anh (nếu máy có giọng đọc) → Anh→Việt…
  const toggleFront = () => {
    const next = nextDirection(direction)
    resetCardInput()
    stopSpeaking()
    if (next === 'listen') unlockSpeech()
    setDirection(next)
    saveDirection(next)
    setFlipped(false)
  }

  const safeExit = () => {
    if (!ratingRef.current && !deletingCardRef.current && !deleteTarget) onExit()
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (answerAdvanceTimerRef.current !== null) {
        window.clearTimeout(answerAdvanceTimerRef.current)
        answerAdvanceTimerRef.current = null
      }
      if (sayTimerRef.current !== null) window.clearTimeout(sayTimerRef.current)
      stopSpeaking()
    }
  }, [])

  // Vào phiên: có phiên đang dở (local/cloud) -> khôi phục đúng thẻ đang học;
  // không có -> lấy thẻ đến hạn hôm nay như bình thường.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        let cloud: ReviewSaved | null = null
        try {
          cloud = (await CloudApi.getReviewProgress(deck.id)) as ReviewSaved | null
        } catch {
          /* offline / chưa chạy migration -> dùng bản local */
        }
        const saved = rvPick(deck.id, cloud)
        // Khôi phục danh sách thẻ ĐÃ HỌC QUA (kể cả khi phiên cũ đã xong)
        if (saved?.s?.length) seen.current = new Set(saved.s)
        if (saved && saved.q?.length) {
          const all = await CloudApi.listCards(deck.id)
          const byId = new Map(all.map((c) => [c.id, c]))
          // Giữ nguyên thứ tự phiên cũ; thẻ đã bị xóa / chuyển sang bộ khác thì loại khỏi hàng
          const restored = saved.q
            .map((id) => byId.get(id))
            .filter((c): c is Card => Boolean(c))
          let pos = saved.cur ? restored.findIndex((c) => c.id === saved.cur) : -1
          // Có thể nhiều thẻ đã rời bộ cùng lúc: những thẻ đứng trước thẻ đang học mà đã rời
          // đi thì không tính vào số đã ôn; thẻ đang học đã rời đi -> thẻ kế tiếp còn lại.
          const before = saved.q.slice(0, saved.i ?? 0)
          const gone = before.filter((id) => !byId.has(id)).length
          if (pos === -1) pos = before.length - gone
          // Các thẻ ĐỨNG TRƯỚC vị trí đang dở chắc chắn đã học qua
          // (bù cho phiên lưu từ phiên bản cũ chưa có danh sách `s`)
          restored.slice(0, pos + 1).forEach((c) => seen.current.add(c.id))
          // Phiên còn thẻ chưa ôn -> tiếp tục đúng chỗ dở
          if (restored.length > 0 && pos < restored.length) {
            if (!alive) return
            setPractice(!!saved.p)
            setDone(Math.max(0, (saved.d ?? 0) - gone))
            // Phiên lưu từ bản cũ (theo thứ tự trong bộ): xáo một lần phần chưa ôn,
            // giữ nguyên các thẻ đã qua và thẻ đang học
            setQueue(
              saved.r
                ? restored
                : [...restored.slice(0, pos + 1), ...shuffled(restored.slice(pos + 1))],
            )
            setIdx(pos)
            return
          }
        }
        const due = await CloudApi.getDueCards(deck.id)
        if (alive) setQueue(shuffled(due))
      } catch (e) {
        if (alive) setError((e as Error).message)
      }
    })()
    return () => {
      alive = false
    }
  }, [deck.id])

  const current = queue?.[idx]
  activeCardIdRef.current = current?.id ?? null
  const typed = current && typedEntry.cardId === current.id ? typedEntry.value : ''

  // Dừng vòng đọc lặp của chiều Nghe (lượt đang đọc dở vẫn đọc nốt).
  const cancelRepeat = () => {
    repeatLeftRef.current = 0
    if (repeatTimerRef.current !== null) {
      window.clearTimeout(repeatTimerRef.current)
      repeatTimerRef.current = null
    }
  }

  // Đọc từ của thẻ đang học (chiều Nghe; chậm = nút "Nghe chậm" / vừa gõ sai), `times` lượt
  // liền nhau (Infinity = lặp đến khi gõ đúng — vòng lặp bị hủy khi gõ đúng, lật thẻ, đổi
  // chiều, sang thẻ khác). Gọi lại khi đang lặp -> bỏ vòng cũ, bắt đầu vòng mới.
  // Đèn nút loa tắt khi đọc xong hoặc bị ngắt (lượt đọc khác chen vào). Có giọng không
  // báo xong -> hẹn giờ dự phòng để đèn không sáng mãi (và vòng lặp không bị kẹt).
  const sayWord = (slow = false, times = 1) => {
    if (!current) return
    const word = current.word
    const gap = times === Infinity ? REPEAT_GAP_UNTIL_MS : REPEAT_GAP_MS
    cancelRepeat()
    repeatLeftRef.current = times - 1

    function queueNext(delay: number) {
      repeatTimerRef.current = window.setTimeout(() => {
        repeatTimerRef.current = null
        if (repeatLeftRef.current <= 0 || !mountedRef.current) return
        // Đang gõ dở hoặc app đang bị ẩn -> hoãn, không đọc chen
        const idle = Date.now() - lastTypeAtRef.current
        if (document.hidden || idle < REPEAT_TYPING_IDLE_MS) {
          queueNext(document.hidden ? 1000 : REPEAT_TYPING_IDLE_MS - idle)
          return
        }
        repeatLeftRef.current -= 1
        sayOnce()
      }, delay)
    }

    function sayOnce() {
      const token = ++sayTokenRef.current
      let ended = false
      const finish = () => {
        // onend và hẹn giờ dự phòng đều có thể gọi -> chỉ xử lý lần đầu
        if (ended || sayTokenRef.current !== token || !mountedRef.current) return
        ended = true
        if (sayTimerRef.current !== null) window.clearTimeout(sayTimerRef.current)
        sayTimerRef.current = null
        setSaying(null)
        if (repeatLeftRef.current > 0) queueNext(gap)
      }
      if (sayTimerRef.current !== null) window.clearTimeout(sayTimerRef.current)
      sayTimerRef.current = window.setTimeout(
        finish,
        (slow ? 2600 : 1600) + word.length * (slow ? 220 : 140),
      )
      setSaying(slow ? 'slow' : 'normal')
      speak(word, slow ? SAY_RATE_SLOW : SAY_RATE, finish)
    }

    sayOnce()
  }

  // Bấm nghe lại (loa, Nghe chậm, Ctrl+Space, Enter khi ô trống, gõ sai): kiểu "đến khi gõ
  // đúng" tiếp tục lặp; đã lật thẻ / đã gõ đúng thì chỉ đọc 1 lượt.
  const replayTimes = () =>
    flipped || answerState === 'correct' ? 1 : listenTimes(listenRepeat, false)

  // Đổi số lần đọc ngay trong phiên: 1 lần → nhiều lần → đến khi gõ đúng → 1 lần…
  // Nhớ cho lần sau (dùng chung với Cài đặt) và đọc lại theo kiểu mới để nghe thử ngay.
  const cycleListenRepeat = () => {
    const next = nextListenRepeat(listenRepeat)
    setListenRepeat(next)
    saveListenRepeat(next)
    if (next === 'once' || flipped || answerState === 'correct') cancelRepeat()
    else sayWord(false, listenTimes(next, true))
    answerRef.current?.focus()
  }

  // Các thẻ đã học qua trong bộ này (tích lũy vĩnh viễn — hiện "Đã học x/y" ở danh sách)
  const seen = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (current) seen.current.add(current.id)
  }, [current])

  // Lưu phiên sau mỗi thao tác: localStorage ngay, cloud debounce 800ms.
  // Hết phiên -> xóa hàng thẻ (lần sau vào lấy thẻ đến hạn mới) nhưng GIỮ danh sách đã học.
  const rvTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!queue) return
    window.clearTimeout(rvTimer.current)
    const data: ReviewSaved = current
      ? {
          q: queue.map((c) => c.id),
          cur: current.id,
          i: idx,
          d: done,
          p: practice,
          t: Date.now(),
          s: [...seen.current],
          r: true,
        }
      : { q: [], cur: null, i: 0, d: done, p: practice, t: Date.now(), s: [...seen.current], r: true }
    try {
      localStorage.setItem(rvKey(deck.id), JSON.stringify(data))
    } catch {
      /* localStorage đầy -> bỏ qua */
    }
    rvTimer.current = window.setTimeout(() => {
      CloudApi.saveReviewProgress(deck.id, data).catch(() => {})
    }, 800)
  }, [deck.id, queue, idx, done, practice, current])

  // Sang thẻ khác -> xóa nội dung đang nhập trước khi trình duyệt vẽ thẻ mới.
  // Dùng layout effect để người dùng gõ nhanh không bị nối chữ mới vào đáp án của thẻ trước.
  useLayoutEffect(() => {
    resetCardInput()
    // Chỉ chạy khi đổi thẻ; resetCardInput cố ý không nằm trong dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id])

  // Chiều Nghe luôn có ô gõ (nghe rồi gõ lại chính là bài tập); 2 chiều kia bật/tắt bằng "Gõ từ"
  const typingOn = showTyping || listen

  // Tự focus vào ô gõ từ tiếng Anh mỗi khi qua thẻ mới (mọi chiều học)
  useEffect(() => {
    if (!flipped && current && typingOn) answerRef.current?.focus()
  }, [idx, direction, flipped, current, typingOn])

  // Mỗi lần trạng thái hiển thị của thẻ thay đổi, phát từ tiếng Anh nếu:
  // - chiều Nghe, mặt trước: LUÔN đọc (đó là đề bài, không phụ thuộc nút tự phát âm);
  // - còn lại: tự phát âm đang bật và từ tiếng Anh đang hiện (Anh→Việt luôn hiện,
  //   Việt→Anh / Nghe→Anh chỉ hiện sau khi lật).
  // Hẹn sang lượt render kế tiếp để thẻ đã xuất hiện hoàn chỉnh rồi mới phát âm.
  // Chiều Nghe, mặt trước: đọc theo cài đặt "Số lần đọc"; đã lật thì chỉ đọc 1 lượt.
  useEffect(() => {
    if (!current) return
    if (!(listen && !flipped) && !(autoSpeak && (!hideWord || flipped))) return
    const timer = window.setTimeout(
      () =>
        listen
          ? sayWord(false, flipped ? 1 : listenTimes(listenRepeat, true))
          : speak(current.word),
      0,
    )
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, flipped, direction, autoSpeak, current?.id])

  // Chiều Nghe: ngừng đọc lặp khi đã gõ đúng, lật thẻ xem đáp án hoặc đổi sang chiều khác…
  useEffect(() => {
    if (!listen || flipped || answerState === 'correct') cancelRepeat()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen, flipped, answerState])
  // …và khi sang thẻ khác / rời phiên ôn
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => cancelRepeat, [current?.id])

  // Bật/tắt tự phát âm (nhớ lựa chọn); tắt thì ngừng đọc ngay,
  // bật lại thì đọc luôn từ đang thấy (nếu từ đang hiển thị)
  const toggleAutoSpeak = () => {
    const next = !autoSpeak
    setAutoSpeak(next)
    localStorage.setItem('fc_autospeak', next ? '1' : '0')
    if (!next) stopSpeaking()
    else if (current && (!hideWord || flipped)) speak(current.word)
  }

  // So khớp đáp án tiếng Anh (bỏ hoa/thường, khoảng trắng thừa)
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

  const scheduleNextCard = () => {
    if (answerAdvanceTimerRef.current !== null) return
    answerAdvanceTimerRef.current = window.setTimeout(() => {
      answerAdvanceTimerRef.current = null
      void rate('good')
    }, 700)
  }

  // Người dùng gõ từ tiếng Anh (chế độ Việt→Anh). Gõ đúng -> tự sang từ mới.
  const onTypeAnswer = (value: string, cardId: string, canAdvance = true) => {
    // Bỏ qua input event còn sót lại từ ô nhập của flashcard trước.
    if (!current || activeCardIdRef.current !== cardId || current.id !== cardId) return
    lastTypeAtRef.current = Date.now()
    setTypedEntry({ cardId, value })
    // Người dùng vừa sửa câu trả lời: lần gợi ý kế tiếp bắt đầu từ lỗi mới.
    setHintLevel(0)
    if (norm(value) && norm(value) === norm(current.word)) {
      setAnswerState('correct')
      // Bộ gõ/IME có thể báo đúng trước khi commit từ cuối. Chỉ chuyển thẻ sau compositionend.
      if (canAdvance && !isComposingRef.current) scheduleNextCard()
    } else if (answerState === 'wrong') {
      setAnswerState('idle')
    }
  }

  // Nhấn Enter mà chưa đúng -> báo sai để người dùng thử lại
  const checkAnswer = () => {
    if (!current || isComposingRef.current) return
    // Chiều Nghe: Enter khi ô còn trống = nghe lại
    if (!typed.trim()) {
      if (listen) sayWord(false, replayTimes())
      return
    }
    if (norm(typed) === norm(current.word)) {
      setAnswerState('correct')
      scheduleNextCard()
    } else {
      setAnswerState('wrong')
      // Chấm sai thì tự mở ngay chữ đầu tiên tại vị trí sai/còn thiếu.
      setHintLevel(1)
      // Chiều Nghe: đọc chậm lại để nghe kỹ từng âm
      if (listen) sayWord(true, replayTimes())
    }
  }

  const hintMismatch = current ? firstMismatchIndex(current.word, typed) : 0
  // Khoảng trắng luôn được hiển thị nên không chiếm một lượt bấm gợi ý.
  const hintPositions = current
    ? current.word
        .split('')
        .map((ch, i) => ({ ch, i }))
        .filter(({ ch, i }) => i >= hintMismatch && ch !== ' ')
        .map(({ i }) => i)
    : []

  // Gợi ý: lộ thêm một chữ cái kể từ vị trí đầu tiên sai/còn thiếu.
  const revealHint = () => {
    if (!current) return
    setHintLevel((n) => Math.min(n + 1, hintPositions.length))
    answerRef.current?.focus()
  }

  // Giữ phần đã nhập đúng, mở chữ từ vị trí sai, che phần còn lại.
  const maskedWord = current
    ? current.word
        .split('')
        .map((ch, i) => {
          if (ch === ' ' || i < hintMismatch) return ch
          const revealOrder = hintPositions.indexOf(i)
          return revealOrder >= 0 && revealOrder < hintLevel ? ch : '_'
        })
        .join(' ')
    : ''

  // Lưu câu ví dụ tự nhập: nối thêm vào danh sách ví dụ của thẻ hiện tại
  const saveExample = async () => {
    if (!current) return
    const t = myEx.trim()
    if (!t) return
    const lines = (current.example ?? '').split('\n').filter(Boolean)
    if (lines.includes(t)) {
      setMyEx('')
      return
    }
    savingExRef.current = true
    setSavingEx(true)
    setError(null)
    try {
      const updated = await CloudApi.updateCardExample(current.id, [...lines, t].join('\n'))
      if (!mountedRef.current) return
      setQueue((q) => (q ? q.map((c) => (c.id === updated.id ? updated : c)) : q))
      setMyEx('')
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message)
    } finally {
      savingExRef.current = false
      if (mountedRef.current) setSavingEx(false)
    }
  }

  async function rate(rating: Rating) {
    if (!current || ratingRef.current || savingExRef.current || deletingCardRef.current) return
    ratingRef.current = true
    setRatingCard(true)
    setError(null)
    // Học lại: chỉ luyện, không ghi SRS
    try {
      if (!practice) {
        const updated = await CloudApi.reviewCard(current, rating)
        track.cards(1) // đếm vào study_stats: 1 thẻ đã ôn thật
        if (!mountedRef.current) return
        onReviewed()
        setQueue((cards) =>
          cards ? cards.map((card) => (card.id === updated.id ? updated : card)) : cards,
        )
      }
      if (!mountedRef.current) return
      setDone((d) => d + 1)
      resetCardInput()
      setFlipped(false)
      setIdx((i) => i + 1)
    } catch (e) {
      if (mountedRef.current) {
        setError((e as Error).message)
        setAnswerState('idle')
      }
    } finally {
      ratingRef.current = false
      if (mountedRef.current) setRatingCard(false)
    }
  }

  // Chuyển thẻ thủ công (không đánh giá, không ghi SRS)
  const goNext = () => {
    if (!queue || ratingRef.current || savingExRef.current || deletingCardRef.current) return
    resetCardInput()
    setFlipped(false)
    setIdx((i) => Math.min(i + 1, queue.length))
  }
  const goBack = () => {
    if (ratingRef.current || savingExRef.current || deletingCardRef.current) return
    resetCardInput()
    setFlipped(false)
    setIdx((i) => Math.max(0, i - 1))
  }

  const askDeleteCurrentCard = () => {
    if (!current || ratingRef.current || savingExRef.current || deletingCardRef.current) return
    // Không để bộ hẹn giờ "gõ đúng -> tự sang thẻ" chấm đúng thẻ trong lúc hộp xác nhận mở.
    deletePausedAdvanceRef.current = answerAdvanceTimerRef.current !== null
    if (answerAdvanceTimerRef.current !== null) {
      window.clearTimeout(answerAdvanceTimerRef.current)
      answerAdvanceTimerRef.current = null
    }
    cancelRepeat()
    stopSpeaking()
    setDeleteTarget(current)
  }

  const cancelDeleteCard = () => {
    if (deletingCardRef.current) return
    const targetId = deleteTarget?.id
    setDeleteTarget(null)
    if (
      deletePausedAdvanceRef.current &&
      targetId &&
      current?.id === targetId &&
      answerState === 'correct'
    ) {
      scheduleNextCard()
    }
    deletePausedAdvanceRef.current = false
  }

  const deleteCurrentCard = async () => {
    const target = deleteTarget
    if (!target || !queue || deletingCardRef.current) return

    deletingCardRef.current = true
    setDeletingCard(true)
    setError(null)
    try {
      await CloudApi.deleteCard(target.id)
      if (!mountedRef.current) return

      const targetIndex = queue.findIndex((card) => card.id === target.id)
      const nextQueue = queue.filter((card) => card.id !== target.id)
      deletePausedAdvanceRef.current = false
      seen.current.delete(target.id)
      window.dispatchEvent(new Event('cards-changed'))
      resetCardInput()
      setFlipped(false)
      setQueue(nextQueue)
      setIdx((currentIndex) => {
        if (nextQueue.length === 0) return 0
        const shiftedIndex =
          targetIndex >= 0 && targetIndex < currentIndex
            ? currentIndex - 1
            : currentIndex
        // Giữ nguyên vị trí để thẻ kế tiếp trượt vào; nếu vừa xóa thẻ cuối,
        // cho phép idx === length để đi tới màn hoàn thành thay vì quay ngược.
        return Math.min(Math.max(0, shiftedIndex), nextQueue.length)
      })
      setDeleteTarget(null)
    } catch (e) {
      if (mountedRef.current) {
        setDeleteTarget(null)
        setError(`Không thể xóa thẻ: ${(e as Error).message}`)
        if (
          deletePausedAdvanceRef.current &&
          current?.id === target.id &&
          answerState === 'correct'
        ) {
          scheduleNextCard()
        }
        deletePausedAdvanceRef.current = false
      }
    } finally {
      deletingCardRef.current = false
      if (mountedRef.current) setDeletingCard(false)
    }
  }

  // Vuốt ngang trên vùng thẻ: trái = từ sau, phải = từ trước.
  // Bỏ qua nếu bắt đầu vuốt trên ô nhập/nút/form (để gõ, bấm bình thường).
  const onStageTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    swiped.current = false // xóa cờ cũ mỗi lần chạm mới (phòng khi click không phát)
    if ((e.target as HTMLElement).closest('input, textarea, button, form')) {
      touchStart.current = null
      return
    }
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
  }
  const onStageTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    // Ngang đủ dài và trội hơn dọc -> coi là vuốt chuyển thẻ (không lật thẻ)
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped.current = true
      if (dx < 0) goNext()
      else goBack()
    }
  }

  // Học lại toàn bộ thẻ trong bộ (không đụng tới lịch ôn)
  const restudy = async () => {
    if (ratingRef.current) return
    setError(null)
    setPractice(true)
    resetCardInput()
    setFlipped(false)
    setIdx(0)
    setDone(0)
    setQueue(null)
    try {
      setQueue(shuffled(await CloudApi.listCards(deck.id)))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Phím tắt: Space lật, 1-4 đánh giá
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Hộp xác nhận tự xử lý Esc; không cho phím tắt phía sau đổi/lật thẻ.
      if (deleteTarget) return
      if (!current) return
      // Ctrl+Space: nghe lại từ — dùng được cả khi đang gõ trong ô nhập.
      // Chiều Nghe: Ctrl+Shift+Space = nghe chậm. Việt→Anh: chỉ khi đã lật (không lộ đáp án).
      if (e.code === 'Space' && e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        if (listen) sayWord(e.shiftKey, replayTimes())
        else if (!hideWord || flipped) speak(current.word)
        return
      }
      // Đang gõ trong ô nhập (VD: ô câu ví dụ) -> không kích hoạt phím tắt
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') {
        if (e.key === 'Escape') {
          e.preventDefault()
          safeExit()
        }
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        toggleCard()
      } else if (e.key === 'Tab') {
        // Tab cũng lật thẻ (đồng bộ với Tab trong ô nhập — xem onKeyDown của input)
        e.preventDefault()
        toggleCard()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goBack()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        safeExit()
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        void rate(RATINGS[Number(e.key) - 1].key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, flipped, deleteTarget, direction, listenRepeat, answerState])

  if (error && !queue) {
    return (
      <div className="page rev-session">
        <div className="fc-empty">
          <Icon name="alert" />
          <b>Không thể mở phiên ôn tập</b>
          <p>{error}</p>
          <button className="fc-btn" type="button" onClick={safeExit}>
            <Icon name="left" /> Quay lại
          </button>
        </div>
      </div>
    )
  }
  if (!queue) return <div className="page"><p className="muted">Đang tải…</p></div>

  if (!current) {
    return (
      <div className="page rev-session">
        <div className="rev-done">
          <Icon name="check" />
          <h1>Hoàn thành!</h1>
          <p>
            {practice ? 'Đã học lại' : 'Bạn đã ôn'} {done} thẻ trong bộ “{deck.name}”.
          </p>
          {done === 0 && !practice && (
            <p>Không có thẻ nào đến hạn hôm nay. Bạn có thể học lại cả bộ.</p>
          )}
          <div className="rev-done-actions">
            <button className="fc-btn fc-btn-primary" onClick={restudy}>
              <Icon name="undo" /> Học lại cả bộ
            </button>
            <button className="fc-btn" onClick={safeExit}>
              Xong
            </button>
          </div>
        </div>
      </div>
    )
  }

  const total = queue.length
  const pct = total ? Math.round((done / total) * 100) : 0

  // Form tự viết câu ví dụ — hiện ở mặt sau thẻ
  const exampleForm = (
    <form
      className="rev-add-ex"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault()
        saveExample()
      }}
    >
      <input
        placeholder="Thêm câu ví dụ của bạn…"
        value={myEx}
        onChange={(e) => setMyEx(e.target.value)}
      />
      <button className="fc-btn fc-btn-sm" type="submit" disabled={savingEx || !myEx.trim()}>
        <Icon name="plus" /> {savingEx ? 'Đang lưu…' : 'Lưu ví dụ'}
      </button>
    </form>
  )

  return (
    <div className="page rev-session">
      <div className="rev-top">
        <button
          className="rev-ibtn danger"
          onClick={safeExit}
          disabled={ratingCard}
          title="Thoát phiên ôn (Esc)"
        >
          <Icon name="x" />
        </button>
        <div className="rev-bar" title={`Còn lại ${total - idx} thẻ`}>
          <div className="rev-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        {practice && <span className="fc-badge">Học lại</span>}
        <span className="fc-badge" title="Đã ôn / tổng số thẻ">
          <Icon name="check" /> {done} / {total}
        </span>
        <button
          type="button"
          className="fc-btn fc-btn-sm rev-delete-card"
          onClick={askDeleteCurrentCard}
          disabled={ratingCard || savingEx || deletingCard}
          title={`Xóa thẻ “${current.word}”`}
          aria-label={`Xóa thẻ ${current.word}`}
        >
          <Icon name="trash" /> <span>Xóa thẻ</span>
        </button>
      </div>

      {error && (
        <div className="rev-error alert error">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Đóng thông báo lỗi">
            <Icon name="x" />
          </button>
        </div>
      )}

      <div className="rev-stage" onTouchStart={onStageTouchStart} onTouchEnd={onStageTouchEnd}>
        <div className="rev-toggle-row">
          <button
            className="rev-toggle is-active"
            onClick={toggleFront}
            disabled={ratingCard}
            title={`Đổi chiều học — bấm để chuyển sang ${DIRECTION_LABEL[nextDirection(direction)]}`}
          >
            <Icon name={DIRECTION_ICON[direction]} /> {DIRECTION_LABEL[direction]}
          </button>
          {/* Chiều Nghe: số lần đọc (1 lần / nhiều lần / đến khi gõ đúng) — bấm để đổi */}
          {listen && (
            <button
              className="rev-toggle is-active"
              onClick={cycleListenRepeat}
              disabled={ratingCard}
              title={`${LISTEN_REPEAT_TITLE[listenRepeat]} — bấm để chuyển sang “${LISTEN_REPEAT_LABEL[nextListenRepeat(listenRepeat)]}”`}
            >
              <Icon name="refresh" /> {LISTEN_REPEAT_LABEL[listenRepeat]}
            </button>
          )}
          <button
            className={typingOn ? 'rev-toggle is-active' : 'rev-toggle'}
            onClick={toggleTyping}
            disabled={ratingCard || listen}
            title={
              listen
                ? 'Chiều Nghe → Anh luôn có ô gõ từ'
                : showTyping
                  ? 'Đang hiện ô gõ từ — bấm để ẩn'
                  : 'Ô gõ từ đang ẩn — bấm để hiện'
            }
          >
            <Icon name="keyboard" /> Gõ từ
          </button>
          <button
            className={showExamples ? 'rev-toggle is-active' : 'rev-toggle'}
            onClick={toggleExamples}
            disabled={ratingCard}
            title={showExamples ? 'Đang hiện câu ví dụ — bấm để ẩn' : 'Câu ví dụ đang ẩn — bấm để hiện'}
          >
            <Icon name="file" /> Ví dụ
          </button>
        </div>

        <article
          className="rev-card"
          onClick={() => {
            // Vừa vuốt xong -> bỏ qua cú click (không lật thẻ)
            if (swiped.current) {
              swiped.current = false
              return
            }
            // Đang bôi chữ (để dịch/copy) -> không lật thẻ, để popup dịch hiện lên
            const sel = window.getSelection()
            if (sel && !sel.isCollapsed && sel.toString().trim()) return
            toggleCard()
          }}
        >
          <div className="rev-front">
            {listen ? (
              // Chiều Nghe: không hiện chữ — chỉ có loa phát âm + độ dài từ để đoán chính tả
              <div className="rev-listen">
                <button
                  type="button"
                  className={saying === 'normal' ? 'rev-listen-play is-say' : 'rev-listen-play'}
                  onClick={(e) => {
                    e.stopPropagation()
                    sayWord(false, replayTimes())
                  }}
                  title="Nghe lại (Ctrl+Space)"
                  aria-label="Nghe lại từ"
                >
                  <Icon name="speak" />
                </button>
                <div className="rev-listen-meta">
                  <span>
                    {wordLetters(current.word)} chữ cái
                    {wordParts(current.word) > 1 && ` · ${wordParts(current.word)} từ`}
                  </span>
                  {current.pos && <span className="rev-pos">{current.pos}</span>}
                  <button
                    type="button"
                    className={saying === 'slow' ? 'rev-listen-slow is-say' : 'rev-listen-slow'}
                    onClick={(e) => {
                      e.stopPropagation()
                      sayWord(true, replayTimes())
                    }}
                    title="Nghe chậm (Ctrl+Shift+Space)"
                  >
                    <Icon name="headphone" /> Nghe chậm
                  </button>
                </div>
              </div>
            ) : (
              <div className="rev-word-row">
                {frontVi ? (
                  <span className="rev-word">{current.meaning || '(chưa có nghĩa)'}</span>
                ) : (
                  <>
                    <span className="rev-word">{current.word}</span>
                    {current.pos && <span className="rev-pos">{current.pos}</span>}
                    <SpeakToggle on={autoSpeak} onToggle={toggleAutoSpeak} />
                  </>
                )}
              </div>
            )}

            {!flipped && (
              <>
                {/* Ô gõ từ tiếng Anh — mọi chiều học (ẩn/hiện bằng nút "Gõ từ"; chiều Nghe luôn hiện):
                    · Việt→Anh: nhớ lại từ theo nghĩa (có gợi ý lộ dần chữ cái)
                    · Nghe→Anh: gõ lại từ vừa nghe (có gợi ý; Enter khi ô trống = nghe lại)
                    · Anh→Việt: gõ lại từ đang thấy để nhớ mặt chữ/chính tả
                    Gõ đúng (hoặc Enter khi đúng) -> tự sang từ khác */}
                {typingOn && (
                  <form
                    className={`rev-typing ${answerState}`}
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault()
                      checkAnswer()
                    }}
                  >
                    <input
                      key={current.id}
                      ref={answerRef}
                      autoFocus
                      autoComplete="off"
                      name={`flashcard-answer-${current.id}`}
                      placeholder={
                        listen
                          ? 'Gõ từ bạn vừa nghe…'
                          : frontVi
                            ? 'Gõ từ tiếng Anh…'
                            : 'Gõ lại từ để nhớ chính tả…'
                      }
                      value={typed}
                      onFocus={(e) => {
                        // HMR/IME đôi khi giữ giá trị nội bộ của input cũ dù React đã reset state.
                        // Đồng bộ lại DOM ngay khi ô của thẻ mới nhận focus.
                        if (e.currentTarget.value !== typed) e.currentTarget.value = typed
                      }}
                      onBeforeInput={(e) => {
                        // Xóa giá trị DOM cũ trước khi ký tự đầu tiên của thẻ mới được chèn.
                        if (e.currentTarget.value !== typed) e.currentTarget.value = typed
                      }}
                      // Mỗi thẻ dùng một input DOM mới để trình duyệt/IME không khôi phục
                      // giá trị của thẻ trước khi người dùng gõ ký tự đầu tiên.
                      onChange={(e) => {
                        if (answerState !== 'correct') {
                          const composing =
                            isComposingRef.current ||
                            Boolean((e.nativeEvent as InputEvent).isComposing)
                          onTypeAnswer(e.target.value, current.id, !composing)
                        }
                      }}
                      onCompositionStart={() => {
                        isComposingRef.current = true
                      }}
                      onCompositionEnd={(e) => {
                        isComposingRef.current = false
                        onTypeAnswer(e.currentTarget.value, current.id, true)
                      }}
                      onKeyDown={(e) => {
                        if ((e.nativeEvent as KeyboardEvent).isComposing) return
                        // Đang gõ trong ô nhập: Tab = lật thẻ xem nghĩa (lật lại bằng Tab lần
                        // nữa — khi đó focus đã rời input nên phím tắt toàn trang xử lý)
                        if (e.key === 'Tab') {
                          e.preventDefault()
                          toggleCard()
                        }
                      }}
                    />
                    {answerState === 'correct' && (
                      <span className="rev-feedback ok">
                        <Icon name="check" /> Chính xác!
                      </span>
                    )}
                    {answerState === 'wrong' && (
                      <span className="rev-feedback no">
                        <Icon name="x" /> Chưa đúng, thử lại
                      </span>
                    )}

                    {/* Gợi ý chỉ có nghĩa khi từ đang bị che (chiều Anh→Việt từ đã hiện sẵn) */}
                    {hideWord && answerState !== 'correct' && (
                      <div className="rev-hint-row">
                        <button
                          type="button"
                          className="fc-btn fc-btn-sm"
                          onClick={revealHint}
                          disabled={hintLevel >= hintPositions.length}
                        >
                          <Icon name="bulb" /> Gợi ý
                        </button>
                        {hintLevel > 0 && (
                          <span className="rev-hint-word">
                            {maskedWord} · {current.word.replace(/\s/g, '').length} chữ cái
                          </span>
                        )}
                      </div>
                    )}
                  </form>
                )}
                <p className="rev-hint">
                  <Icon name="eye" /> Bấm thẻ hoặc <span className="fc-kbd">Tab</span> để xem{' '}
                  {listen ? 'từ và nghĩa' : frontVi ? 'từ tiếng Anh' : 'nghĩa'}
                </p>
              </>
            )}
          </div>

          {flipped && (
            <div className="rev-back">
              {hideWord && (
                <div className="rev-answer">
                  <span className="rev-answer-word">{current.word}</span>
                  {current.pos && <span className="rev-pos">{current.pos}</span>}
                  {listen && current.phonetic && (
                    <span className="rev-phonetic">{current.phonetic}</span>
                  )}
                  <SpeakToggle on={autoSpeak} onToggle={toggleAutoSpeak} />
                </div>
              )}
              {/* Việt→Anh: nghĩa đã ở mặt trước. Nghe→Anh: hiện cả từ lẫn nghĩa */}
              {!frontVi && (
                <div className="rev-meaning">{current.meaning || '(chưa có nghĩa)'}</div>
              )}
              <ExtraBlock label="Đồng nghĩa" value={current.synonyms} />
              <ExtraBlock label="Collocation" value={current.collocation} />
              <ExtraBlock label="Pattern" value={current.pattern} pattern />
              {showExamples && current.example && (
                <div className="rev-meta-row">
                  <span className="rev-meta-key">Ví dụ</span>
                  <span className="rev-meta-vals rev-ex-list">
                    {current.example
                      .split('\n')
                      .filter(Boolean)
                      .map((ex, i) => (
                        <span className="rev-ex" key={i}>
                          <span className="rev-ex-txt">{ex}</span>
                          <SpeakButton text={ex} />
                        </span>
                      ))}
                  </span>
                </div>
              )}

              {/* Tự viết câu ví dụ với từ này -> lưu thêm vào thẻ */}
              {showExamples && exampleForm}
            </div>
          )}
        </article>

        {flipped && (
          <div className="rev-grade-row">
            {RATINGS.map((r, i) => (
              <button
                key={r.key}
                className={`rev-grade rev-g${i + 1}`}
                disabled={ratingCard || savingEx}
                onClick={() => void rate(r.key)}
              >
                <b>{r.label}</b>
                <small>{ratingCard ? 'Đang lưu…' : previewInterval(current, r.key)}</small>
              </button>
            ))}
          </div>
        )}

        <div className="rev-nav">
          <button
            className="fc-btn fc-btn-sm"
            onClick={goBack}
            disabled={idx === 0 || ratingCard || savingEx}
          >
            <Icon name="left" /> Trước
          </button>
          <span className="rev-nav-pos">
            {idx + 1} / {total}
          </span>
          <button
            className="fc-btn fc-btn-sm"
            onClick={goNext}
            disabled={ratingCard || savingEx}
          >
            Tiếp <Icon name="right" />
          </button>
        </div>

        <p className="rev-foot">
          <span>
            <span className="fc-kbd">Tab</span> lật thẻ
          </span>
          {listen && (
            <span>
              <span className="fc-kbd">Ctrl</span>
              <span className="fc-kbd">Space</span> nghe lại
            </span>
          )}
          <span>
            <span className="fc-kbd">1</span>
            <span className="fc-kbd">2</span>
            <span className="fc-kbd">3</span>
            <span className="fc-kbd">4</span> đánh giá
          </span>
          <span>
            <span className="fc-kbd">←</span>
            <span className="fc-kbd">→</span> chuyển thẻ
          </span>
          <span>
            <span className="fc-kbd">Esc</span> thoát
          </span>
        </p>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa thẻ này?"
        body={
          <>
            Thẻ sẽ bị xóa khỏi bộ “{deck.name}” và không còn xuất hiện trong các phiên ôn tập.
            Thao tác này không thể hoàn tác.
          </>
        }
        items={
          deleteTarget
            ? [
                `${deleteTarget.word}${
                  deleteTarget.meaning ? ` — ${deleteTarget.meaning}` : ''
                }`,
              ]
            : undefined
        }
        confirmLabel="Xóa thẻ"
        danger
        busy={deletingCard}
        onConfirm={() => void deleteCurrentCard()}
        onCancel={cancelDeleteCard}
      />
    </div>
  )
}

// Khối phụ (Collocation / Pattern) ở mặt sau thẻ — nhiều giá trị nối bằng xuống dòng
function ExtraBlock({
  label,
  value,
  pattern,
}: {
  label: string
  value: string | null | undefined
  pattern?: boolean
}) {
  if (!value || value === ',') return null
  const items = value.split('\n').filter(Boolean)
  if (!items.length) return null
  return (
    <div className="rev-meta-row">
      <span className="rev-meta-key">{label}</span>
      <span className="rev-meta-vals">
        {items.map((v, i) => (
          <span className={pattern ? 'rev-tok is-pattern' : 'rev-tok'} key={i}>
            {v}
          </span>
        ))}
      </span>
    </div>
  )
}

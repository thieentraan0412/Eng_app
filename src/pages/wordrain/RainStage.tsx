// Mưa từ — màn chơi "Đêm bão" (port từ mockup EngMaster_Redesign/12-mua-tu/choi.html).
// Engine ở services/wordRain.ts; cảnh (bầu trời, mưa, mặt nước, súng, đạn, vụ nổ) ở stormScene.ts;
// âm thanh tự tổng hợp ở rainSound.ts. Ở đây: vòng lặp khung hình, ô nhập, HUD và các tờ Sẵn sàng /
// Tạm dừng / Kho vũ khí. Vị trí và trạng thái từng thẻ từ ghi thẳng vào DOM mỗi khung hình;
// React chỉ vẽ lại khi có sự kiện (từ mới, gõ phím, nổ, rơi xuống nước) để khỏi giật.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import Icon from '../../components/Icon'
import { useTheme } from '../../contexts/ThemeContext'
import {
  beginCountdown,
  comboMult,
  createRain,
  floorOf,
  focusOf,
  matchKey,
  pauseRain,
  quitRain,
  stepRain,
  summarizeRain,
  targetOf,
  trimBuffer,
  typeChar,
  type RainEntry,
  type RainEvent,
  type RainItem,
  type RainState,
  type RainSummary,
} from '../../services/wordRain'
import { hintMask, sanitizeTyping } from '../../services/wordRainContent'
import { hasVietnameseMarks } from '../../services/translation'
import { speak, stopSpeaking, ttsSupported, unlockSpeech, warmUpSpeech } from '../../services/tts'
import { isDesktop } from '../../platform'
import { fmtScore, isTouchFirst, type RainLaunch } from './store'
import {
  AMMO,
  AMMO_IDS,
  GUNS,
  GUN_IDS,
  THUMB_VB,
  gunMarkup,
  loadAmmo,
  loadFx,
  loadGun,
  loadSound,
  loadoutName,
  saveAmmo,
  saveFx,
  saveGun,
  saveSound,
  type AmmoId,
  type FxPref,
  type GunId,
} from './arsenal'
import { createAnnouncer, type Announcer } from './announcer'
import { createRainSound, type RainSound } from './rainSound'
import { createStormScene, type Box, type Reflection, type StormScene } from './stormScene'

interface Props {
  launch: RainLaunch
  onEnd: (summary: RainSummary) => void
}

// Thẻ vừa gõ đủ: đứng lại tại chỗ ("tích điện") chờ đòn kết liễu tới rồi vỡ thành mảnh chữ.
// Cũng dùng cho bia tập trong Kho vũ khí (pv: không cộng điểm).
interface Ghost {
  id: number
  text: string
  meaning?: string
  points: number
  mult: number
  /** tâm ngang + mép trên của thẻ lúc vừa gõ đủ */
  cx: number
  top: number
  pv?: boolean
}

interface FeedRow {
  n: number
  /** từ để đọc lại */
  say: string
  /** chữ hiện (kèm từ đồng nghĩa nếu có) */
  text: string
  meaning?: string
  ok: boolean
}

type PopBody =
  | { kind: 'pts'; x: number; y: number; pts: number; m: number }
  | { kind: 'miss'; x: number; y: number; text: string; meaning?: string }
  | { kind: 'banner'; x: number; level: number }
  | { kind: 'chip'; x: number; y: number; hot: boolean; m: number }
type Pop = PopBody & { id: number }

/** Bia tập trong Kho vũ khí: súng thật tự gõ từng chữ rồi tung đòn kết liễu */
interface Pv {
  id: number
  entry: RainEntry
  n: number
}

const COMBO_STEP = 5 // comboMult tăng một bậc sau mỗi 5 từ liên tiếp
const COMBO_TOP = 1 + 4 * COMBO_STEP // từ combo này trở đi hệ số đã kịch trần (×3)
const SEGS = 10

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const fmtM = (m: number) => '×' + m.toLocaleString('vi-VN')

// Chạy lại một animation CSS trên phần tử (gỡ class, ép tính lại bố cục, gắn lại)
function replay(el: Element | null | undefined, cls: string) {
  if (!el) return
  el.classList.remove(cls)
  void (el as HTMLElement).offsetWidth
  el.classList.add(cls)
}

function setTf(el: HTMLElement, b: Box) {
  const tf = `translate3d(${b.px.toFixed(1)}px,${b.py.toFixed(1)}px,0)`
  el.style.transform = tf
  el.style.setProperty('--tf', tf)
}

// Mỗi chữ một <span class="ch"> để lúc nổ đo vị trí và tách thành mảnh
const chars = (t: string) =>
  Array.from(t).map((c, i) => (
    <span key={i} className="ch">
      {c}
    </span>
  ))

// Màn chơi tháo ra (StrictMode, đổi lượt): đóng âm thanh trễ một nhịp cho tiếng "hết lượt" kịp ngân
let pendingDispose = 0

export default function RainStage({ launch, onEnd }: Props) {
  const { cfg } = launch
  const meaningMode = cfg.mode === 'meaning'
  // Kiểu "Nghe": thẻ không hiện chữ — từ được đọc to khi xuất hiện (Tab / bấm thẻ để nghe lại)
  const listenMode = cfg.mode === 'listen'
  const stateRef = useRef<RainState | null>(null)
  if (!stateRef.current) stateRef.current = createRain(launch.pool, cfg)
  const s = stateRef.current
  const annRef = useRef<Announcer | null>(null)
  if (!annRef.current)
    annRef.current = createAnnouncer({
      canSpeak: () => s.phase === 'playing',
      alive: (id) => s.items.some((it) => it.id === id),
    })
  const ann = annRef.current
  const { theme, toggle: toggleTheme } = useTheme()

  const [, setVer] = useState(0)
  const bump = useCallback(() => setVer((v) => v + 1), [])

  // ---------- DOM ----------
  const rootRef = useRef<HTMLDivElement>(null)
  const arenaRef = useRef<HTMLElement>(null)
  const deckRef = useRef<HTMLDivElement>(null)
  const gunRef = useRef<HTMLDivElement>(null)
  const turretRef = useRef<SVGSVGElement>(null)
  const bgRef = useRef<HTMLCanvasElement>(null)
  const waterRef = useRef<HTMLCanvasElement>(null)
  const fxRef = useRef<HTMLCanvasElement>(null)
  const wordsRef = useRef<HTMLDivElement>(null)
  const shardsRef = useRef<HTMLDivElement>(null)
  const flashRef = useRef<HTMLDivElement>(null)
  const hurtRef = useRef<HTMLDivElement>(null)
  const consoleRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const comboRef = useRef<HTMLElement>(null)
  const segsRef = useRef<HTMLSpanElement>(null)
  const armSheetRef = useRef<HTMLDivElement>(null)
  const armGunsRef = useRef<HTMLDivElement>(null)
  const armAmmoRef = useRef<HTMLDivElement>(null)

  const sceneRef = useRef<StormScene | null>(null)
  const soundRef = useRef<RainSound | null>(null)
  if (!soundRef.current) soundRef.current = createRainSound(loadSound())
  const sound = soundRef.current

  // ---------- lựa chọn (lưu theo máy) ----------
  const [gun, setGun] = useState<GunId>(loadGun)
  const [ammo, setAmmo] = useState<AmmoId>(loadAmmo)
  const [osReduce] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [fxPref, setFxPref] = useState<FxPref | null>(loadFx)
  const reduce = fxPref ? fxPref === 'calm' : osReduce
  const [soundOn, setSoundOn] = useState(() => sound.isOn())
  const [arm, setArm] = useState(false)

  // ---------- phần vẽ theo sự kiện ----------
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const [pops, setPops] = useState<Pop[]>([])
  const [feed, setFeed] = useState<FeedRow[]>([])
  const [pv, setPv] = useState<Pv | null>(null)
  const [badCh, setBadCh] = useState<string | null>(null)
  const [gain, setGain] = useState<{ n: number; pts: number } | null>(null)
  const [imeWarn, setImeWarn] = useState(false)
  const [srText, setSrText] = useState('')

  // Vòng lặp chạy từ lần vẽ đầu: đọc lựa chọn hiện tại qua ref, không qua closure
  const live = useRef({ gun, ammo, reduce, arm })
  live.current = { gun, ammo, reduce, arm }

  /** Kiểu Nghe: thẻ đã được xếp vào hàng đọc (đọc khi thẻ đã lộ gần hết khỏi mép trên) */
  const announced = useRef(new Set<number>())
  const itemEls = useRef(new Map<number, HTMLDivElement>())
  const itemBoxes = useRef(new Map<number, Box>())
  const sizes = useRef(new Map<number, { w: number; h: number }>())
  const ghostEls = useRef(new Map<number, HTMLDivElement>())
  const ghostBoxes = useRef(new Map<number, Box>())
  const pvRef = useRef<Pv | null>(null)
  const pvEl = useRef<{ id: number; el: HTMLDivElement } | null>(null)
  const pvBox = useRef<{ id: number; box: Box } | null>(null)
  const pvTimer = useRef({ t: 0, side: 1 })
  /** súng nhắm vào bia tập (kể cả lúc bia đang nổ) */
  const pvAim = useRef<number | null>(null)
  const nextNeg = useRef(-1)
  const markRef = useRef<number | null>(null)
  const countRef = useRef(0)
  const prevCombo = useRef(0)
  const nOk = useRef(0)
  const nMiss = useRef(0)
  const hits = useRef<{ t: number; c: number }[]>([])
  const spark = useRef<number[]>([])
  const seq = useRef(0)
  const badTimer = useRef(0)
  const armViaKey = useRef(false)
  const endedRef = useRef(false)
  const onEndRef = useRef(onEnd)
  onEndRef.current = onEnd
  // Bộ chuyển ô nhập -> phím: `consumed` = số ký tự đầu ô đã dùng xong (chỉ khác 0 khi
  // bộ gõ đang soạn chữ, lúc đó không được ghi đè ô); `prev` = phần còn lại đã xử lý;
  // `kept[i]` = ký tự prev[i] có được nhận vào phần đã gõ không (false = gõ sai, bị bỏ —
  // chỉ còn sót trong ô khi bộ gõ đang soạn chữ). Luôn có: số `true` = s.buffer.length.
  // Chữ thật của ô bị ẩn; thứ người chơi thấy là ô gõ (.console) vẽ s.buffer, nên chỉ
  // hiện chữ đã nhận: gõ sai không hiện, gõ trúng từ là ô trống ngay — kể cả khi bộ gõ
  // (Gboard, bộ gõ có gạch chân…) chưa cho ghi đè ô.
  const io = useRef({ consumed: 0, prev: '', kept: [] as boolean[], composing: false })
  const timers = useRef<number[]>([])
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timers.current.push(id)
    return id
  }

  // ---------- khung các thẻ (cho đạn, tia ngắm, vụ nổ) ----------
  const geo = () => sceneRef.current?.geo() ?? { AW: 800, AH: 600, deckTop: 500, PL: 0, PR: 800, travel: 470, waterBase: 30 }
  const boxOf = (id: number): Box | null =>
    ghostBoxes.current.get(id) ?? itemBoxes.current.get(id) ?? (pvBox.current?.id === id ? pvBox.current.box : null)
  const elOf = (id: number): HTMLDivElement | null =>
    ghostEls.current.get(id) ?? itemEls.current.get(id) ?? (pvEl.current?.id === id ? pvEl.current.el : null)

  // Từ rơi từ trên mép sân xuống mặt nước: y = 1 là mức nước ban đầu, chạm nước khi 55% thẻ ngập
  const placeItem = (it: RainItem, el: HTMLDivElement): Box => {
    let sz = sizes.current.get(it.id)
    if (!sz) {
      sz = { w: el.offsetWidth, h: el.offsetHeight }
      sizes.current.set(it.id, sz)
    }
    const g = geo()
    const lo = g.PL + 12
    const hi = Math.max(lo, g.PR - sz.w - 12)
    const box = {
      px: clamp(g.PL + it.x * (g.PR - g.PL) - sz.w / 2, lo, hi),
      py: -sz.h + Math.min(1, it.y) * (g.travel + 0.45 * sz.h),
      w: sz.w,
      h: sz.h,
    }
    itemBoxes.current.set(it.id, box)
    setTf(el, box)
    return box
  }

  // ---------- lớp chữ bay (điểm, nhãn lỡ, banner lên cấp, chip combo) ----------
  const addPop = (p: PopBody, ms: number) => {
    const id = ++seq.current
    const pop = { ...p, id } as Pop
    const single = p.kind === 'banner' || p.kind === 'chip'
    setPops((list) => [...(single ? list.filter((x) => x.kind !== p.kind) : list), pop])
    later(() => setPops((list) => list.filter((x) => x.id !== id)), ms)
  }

  const logAdd = (e: RainEntry, text: string, ok: boolean) => {
    const row: FeedRow = { n: ++seq.current, say: e.text, text, meaning: e.meaning, ok }
    setFeed((list) => [row, ...list].slice(0, 40))
  }

  const removeGhost = (id: number) => {
    ghostBoxes.current.delete(id)
    if (pvAim.current === id) pvAim.current = null
    setGhosts((list) => list.filter((g) => g.id !== id))
  }

  /* Đòn kết liễu tới nơi:
     1. thẻ chớp trắng, phồng nhẹ rồi tan (CSS .is-blast)
     2. từng chữ tách thành mảnh, toả ngang rồi rơi theo đường cong, đổi dần sang màu năng lượng của súng
     3. phần canvas (giọt nước, quầng sáng, tia lửa, phần riêng của súng, rung, tiếng nổ) — scene.burst
     4. "+điểm" (kèm hệ số combo nếu có) bay lên — trừ bia tập trong Kho vũ khí */
  const explode = (g: Ghost) => {
    const el = ghostEls.current.get(g.id)
    const box = ghostBoxes.current.get(g.id)
    const arena = arenaRef.current
    const layer = shardsRef.current
    const scene = sceneRef.current
    if (!el || !box || !arena || !layer || !scene || !rootRef.current) {
      removeGhost(g.id)
      return
    }
    const ar = arena.getBoundingClientRect()
    const cx = box.px + box.w / 2
    const volt = getComputedStyle(rootRef.current).getPropertyValue('--volt').trim() || '#0891b2'
    const calm = live.current.reduce
    el.querySelectorAll<HTMLElement>('.ch').forEach((ch) => {
      const r = ch.getBoundingClientRect()
      const cs = getComputedStyle(ch)
      if (!r.width || ch.textContent === ' ') return
      const sp = document.createElement('span')
      sp.className = 'shard'
      sp.textContent = ch.textContent
      sp.style.cssText = `left:${r.left - ar.left}px;top:${r.top - ar.top}px;font:${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily};letter-spacing:${cs.letterSpacing}`
      layer.appendChild(sp)
      const dir = clamp((r.left + r.width / 2 - ar.left - cx) / Math.max(24, box.w / 2), -1, 1)
      const dx = dir * (50 + Math.random() * 50) + (Math.random() - 0.5) * 16
      const up = 8 + Math.random() * 18
      const rot = dir * 44 + (Math.random() - 0.5) * 30
      const frames: Keyframe[] = calm
        ? [
            { opacity: 1, color: cs.color },
            { opacity: 0, color: volt },
          ]
        : [
            { transform: 'translate(0,0) rotate(0deg)', color: cs.color, opacity: 1, easing: 'cubic-bezier(.15,.75,.35,1)' },
            {
              transform: `translate(${(dx * 0.5).toFixed(1)}px,${(-up).toFixed(1)}px) rotate(${(rot * 0.45).toFixed(1)}deg)`,
              color: volt,
              opacity: 1,
              offset: 0.3,
              easing: 'cubic-bezier(.55,0,.85,.4)',
            },
            { transform: `translate(${dx.toFixed(1)}px,${(80 - up).toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scale(.6)`, color: volt, opacity: 0 },
          ]
      const anim = sp.animate(frames, { duration: calm ? 320 : 760 + Math.random() * 160, delay: Math.abs(dir) * 36, fill: 'both' })
      anim.onfinish = () => sp.remove()
    })
    scene.burst(box)
    if (!g.pv) addPop({ kind: 'pts', x: cx, y: box.py - 14, pts: g.points, m: g.mult }, 1050)
    el.classList.add('is-blast')
    later(() => removeGhost(g.id), 220)
  }

  // Thẻ vừa gõ đủ hiện ra (thay thẻ đang rơi): đo, đặt đúng chỗ cũ rồi gọi đòn kết liễu
  const mountGhost = (g: Ghost, el: HTMLDivElement | null) => {
    if (!el) {
      ghostEls.current.delete(g.id)
      return
    }
    ghostEls.current.set(g.id, el)
    const done = ghostBoxes.current.get(g.id)
    if (done) {
      setTf(el, done)
      return
    }
    const geom = geo()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const lo = g.pv ? 8 : geom.PL + 12
    const hi = Math.max(lo, (g.pv ? geom.AW - 8 : geom.PR - 12) - w)
    const box = { px: clamp(g.cx - w / 2, lo, hi), py: g.top, w, h }
    ghostBoxes.current.set(g.id, box)
    itemBoxes.current.delete(g.id)
    sizes.current.delete(g.id)
    setTf(el, box)
    const scene = sceneRef.current
    if (scene) scene.finish(g.id, () => explode(g))
    else explode(g)
  }

  // ---------- sự kiện của engine ----------
  const onHit = (it: RainItem, points: number, text: string) => {
    const e = it.entry
    const box = itemBoxes.current.get(it.id)
    const g = geo()
    const m = comboMult(s.combo)
    const prevM = comboMult(s.combo - 1)
    const ghost: Ghost = {
      id: it.id,
      text,
      meaning: launch.showMeaning || meaningMode ? e.meaning : undefined,
      points,
      mult: m,
      cx: box ? box.px + box.w / 2 : (g.PL + g.PR) / 2,
      top: box ? box.py : 0,
    }
    setGhosts((list) => [...list, ghost])
    sound.key(Math.max(0, text.length - 1), live.current.ammo)
    hits.current.push({ t: s.clockMs, c: text.length + 1 })
    nOk.current++
    logAdd(e, text, true)
    setGain({ n: ++seq.current, pts: points })
    if (m > prevM) {
      addPop({ kind: 'chip', hot: true, m, x: g.AW / 2, y: (sceneRef.current?.surfaceY(g.AW / 2) ?? g.deckTop) - 74 }, 1550)
      later(() => sound.combo(), 120)
    }
    // Kiểu Nghe: loa dành cho từ đang rơi (đọc lần lượt) — không đọc chen từ vừa bắn
    if (listenMode) {
      ann.drop(it.id)
      announced.current.delete(it.id)
    } else if (launch.speak) speak(text, 1)
  }

  const onMiss = (it: RainItem) => {
    const e = it.entry
    const box = itemBoxes.current.get(it.id)
    itemBoxes.current.delete(it.id)
    sizes.current.delete(it.id)
    const g = geo()
    const cx = box ? box.px + box.w / 2 : g.AW / 2
    const scene = sceneRef.current
    // phản hồi tại chỗ: nước bắn + sóng lan + mép màn đỏ + nhãn từ ngay trên mặt nước + tim vỡ; nước dâng
    const sy = scene ? scene.splash(cx, box?.w ?? 90) : g.deckTop - g.waterBase
    if (!live.current.reduce) replay(hurtRef.current, 'go')
    addPop({ kind: 'miss', x: clamp(cx, g.PL + 100, Math.max(g.PL + 100, g.PR - 100)), y: sy - 54, text: e.text, meaning: e.meaning }, 2350)
    setSrText(`Lỡ ${e.text}${e.meaning ? ': ' + e.meaning : ''}. Còn ${s.lives} mạng.`)
    nMiss.current++
    logAdd(e, e.alts?.length ? [e.text, ...e.alts].join(' / ') : e.text, false)
    if (listenMode) {
      ann.drop(it.id)
      announced.current.delete(it.id)
    } else if (launch.speak) speak(e.text, 0.9)
  }

  const onLevel = (level: number) => {
    const g = geo()
    addPop({ kind: 'banner', x: (g.PL + g.PR) / 2, level }, 2200)
    replay(segsRef.current, 'is-up')
    sceneRef.current?.skyStrike(true)
    sound.level()
    setSrText(`Lên cấp ${level}.`)
  }

  const onOver = () => {
    if (endedRef.current) return
    endedRef.current = true
    trimBuffer(s, 0)
    const flood = s.ended === 'lives'
    // các từ còn lại tan vào mưa; hết mạng thì nước dâng ngập rồi mới sang màn kết quả
    itemEls.current.forEach((el) => el.classList.add('is-gone'))
    if (flood) sceneRef.current?.flood()
    sound.over()
    ann.clear()
    stopSpeaking()
    later(() => onEndRef.current(summarizeRain(s)), flood ? 1300 : 700)
  }

  const handleEvents = (events: RainEvent[]) => {
    for (const ev of events) {
      if (ev.t === 'hit') onHit(ev.item, ev.points, ev.text)
      else if (ev.t === 'miss') onMiss(ev.item)
      else if (ev.t === 'level') onLevel(ev.level)
      else if (ev.t === 'over') onOver()
    }
  }

  // Gõ sai: chữ sai gạch đỏ trong ô gõ rồi mờ đi, ô gõ rung, súng kẹt + xì khói đỏ
  const onBad = (ch: string, comboBefore: number) => {
    sound.bad()
    sceneRef.current?.misfire()
    replay(consoleRef.current, 'is-err')
    replay(gunRef.current, 'is-jam')
    setBadCh(ch)
    window.clearTimeout(badTimer.current)
    badTimer.current = later(() => setBadCh(null), 900)
    if (comboBefore >= 6) {
      const g = geo()
      addPop({ kind: 'chip', hot: false, m: comboMult(comboBefore), x: g.AW / 2, y: (sceneRef.current?.surfaceY(g.AW / 2) ?? g.deckTop) - 74 }, 1550)
    }
  }

  // ---------- ô nhập ----------
  const writeBack = useCallback(() => {
    const el = inputRef.current
    const a = io.current
    if (el && el.value !== s.buffer) {
      el.value = s.buffer
      try {
        el.setSelectionRange(s.buffer.length, s.buffer.length)
      } catch {
        /* một số loại input không hỗ trợ chọn vùng */
      }
    }
    a.consumed = 0
    a.prev = s.buffer
    a.kept = Array.from(s.buffer, () => true)
  }, [s])

  // Chữ trong ô thay đổi (gõ, xoá, bộ gõ soạn chữ…) -> so với lần trước, phần mới gõ
  // được đưa vào engine từng ký tự. Chạy cả lúc bộ gõ kết thúc soạn chữ.
  const processInput = (raw: string) => {
    const a = io.current
    if (hasVietnameseMarks(raw)) setImeWarn(true)
    const playing = s.phase === 'playing'
    if (!playing && !a.composing) {
      writeBack()
      return
    }
    const v = sanitizeTyping(raw)
    if (a.consumed > v.length) a.consumed = v.length
    const view = v.slice(a.consumed)
    let k = 0
    while (k < view.length && k < a.prev.length && view[k] === a.prev[k]) k++
    const kept = a.kept.slice(0, k)
    // Xoá lùi ở cuối: mỗi phím xoá là một chữ người chơi NHÌN THẤY. Nếu bộ gõ chỉ xoá
    // ký tự sai (đã ẩn, còn sót trong ô) thì bỏ thêm chữ đã nhận ở cuối cho khớp.
    if (k === view.length && view.length < a.prev.length) {
      let owe = a.prev.length - view.length - a.kept.slice(k).filter(Boolean).length
      for (let j = kept.length - 1; j >= 0 && owe > 0; j--) {
        if (kept[j]) {
          kept[j] = false
          owe--
        }
      }
    }
    trimBuffer(s, kept.filter(Boolean).length)
    const events: RainEvent[] = []
    let start = 0
    let bad: string | null = null
    let badCombo = 0
    for (let i = k; i < view.length; i++) {
      if (!playing) {
        kept.push(false) // gõ lúc đếm ngược / tạm dừng: bỏ, không phạt
        continue
      }
      // ký tự sai bị bỏ (không vào phần đã gõ), các ký tự sau vẫn tính bình thường
      const before = s.combo
      const r = typeChar(s, view[i], cfg)
      events.push(...r.events)
      kept.push(r.kind === 'ok')
      if (r.kind === 'skip' || r.kind === 'hit') start = i + 1
      else if (r.kind === 'ok') {
        // mỗi chữ đúng: một nốt nhạc + một viên đạn bay tới từ đang khoá
        sound.key(s.buffer.length - 1, live.current.ammo)
        const t = targetOf(s)
        if (t) sceneRef.current?.fire(t.id, view[i])
      } else if (r.kind === 'bad') {
        bad = view[i]
        badCombo = Math.max(badCombo, before)
      }
    }
    a.consumed += start
    a.prev = view.slice(start)
    a.kept = kept.slice(start)
    if (!a.composing) writeBack()
    if (bad) onBad(bad, badCombo)
    handleEvents(events)
    bump()
  }

  const onChange = (e: ChangeEvent<HTMLInputElement>) => processInput(e.currentTarget.value)

  // Chữ thật của ô bị ẩn nên giữ con trỏ ở cuối ô — không để chọn / chèn vào giữa chữ
  const pinCaret = () => {
    const el = inputRef.current
    if (!el || io.current.composing) return
    const n = el.value.length
    if (el.selectionStart === n && el.selectionEnd === n) return
    try {
      el.setSelectionRange(n, n)
    } catch {
      /* một số loại input không hỗ trợ chọn vùng */
    }
  }

  // ---------- Kho vũ khí ----------
  const pvWords = useRef<RainEntry[]>([])
  if (!pvWords.current.length) {
    const short = launch.pool.filter((e) => e.key.length >= 3 && e.key.length <= 7 && !e.key.includes(' '))
    pvWords.current = short.length ? short : launch.pool
  }

  const dropPreview = () => {
    pvRef.current = null
    pvBox.current = null
    pvAim.current = null
    setPv(null)
    setGhosts((list) => {
      for (const g of list) if (g.pv) ghostBoxes.current.delete(g.id)
      return list.filter((g) => !g.pv)
    })
  }

  const openArmory = () => {
    if (arm || (s.phase !== 'ready' && s.phase !== 'paused')) return
    const ae = document.activeElement
    armViaKey.current = ae instanceof HTMLElement && ae.hasAttribute('data-armory')
    pvTimer.current.t = 260
    dropPreview()
    setArm(true)
    setSrText('Đã mở Kho vũ khí. Mũi tên trái phải đổi súng, lên xuống đổi đạn, Enter để dùng.')
  }

  const closeArmory = () => {
    if (!arm) return
    dropPreview()
    setArm(false)
    inputRef.current?.focus()
  }

  const pickGun = (id: GunId) => {
    setGun(id)
    saveGun(id)
    if (!reduce) replay(gunRef.current, 'is-equip')
    sound.init()
    sound.equip()
    setSrText(`Súng: ${GUNS[id].name}.`)
  }
  const pickAmmo = (id: AmmoId) => {
    setAmmo(id)
    saveAmmo(id)
    sound.init()
    sound.equip()
    setSrText(`Đạn: ${AMMO[id].name}.`)
  }
  const cycleGun = (d: number) => pickGun(GUN_IDS[(GUN_IDS.indexOf(gun) + d + GUN_IDS.length) % GUN_IDS.length])
  const cycleAmmo = (d: number) => pickAmmo(AMMO_IDS[(AMMO_IDS.indexOf(ammo) + d + AMMO_IDS.length) % AMMO_IDS.length])

  // Nhóm radio: mũi tên chuyển lựa chọn trong nhóm (focus đi theo)
  const gridKeys = (kind: 'gun' | 'ammo') => (e: KeyboardEvent<HTMLDivElement>) => {
    const d = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key]
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    const ids: string[] = kind === 'gun' ? GUN_IDS : AMMO_IDS
    const cur = kind === 'gun' ? gun : ammo
    const i = (ids.indexOf(cur) + d + ids.length) % ids.length
    if (kind === 'gun') pickGun(GUN_IDS[i])
    else pickAmmo(AMMO_IDS[i])
    const btn = e.currentTarget.querySelectorAll<HTMLButtonElement>('.arm-card')[i]
    btn?.focus({ preventScroll: true })
  }

  // Bia tập: đặt giữa tờ chọn và súng (ngăn kéo bên phải → nửa trái sân, khá cao), lần lượt hai bên súng
  const mountPv = (p: Pv, el: HTMLDivElement | null) => {
    if (!el) {
      if (pvEl.current?.id === p.id) pvEl.current = null
      return
    }
    pvEl.current = { id: p.id, el }
    if (pvBox.current?.id === p.id) {
      setTf(el, pvBox.current.box)
      return
    }
    const arena = arenaRef.current
    const sheet = armSheetRef.current
    const tur = turretRef.current
    if (!arena || !sheet || !tur) return
    const g = geo()
    const ar = arena.getBoundingClientRect()
    const sh = sheet.getBoundingClientRect()
    const tu = tur.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const sL = sh.left - ar.left
    const sB = sh.bottom - ar.top
    const gunTop = tu.top - ar.top
    const pivotX = tu.left - ar.left + tu.width / 2
    let x0: number, x1: number, y0: number, y1: number
    if (sL > g.AW * 0.4) {
      x0 = 24
      x1 = sL - 28 - w
      y0 = g.deckTop * 0.16
      y1 = g.deckTop * 0.46
    } else {
      x0 = 16
      x1 = g.AW - 16 - w
      y0 = sB + 22
      y1 = Math.max(y0, gunTop - h - 34)
    }
    const P = pvTimer.current
    P.side = -P.side
    const L0 = x0
    const L1 = pivotX - 46 - w
    const R0 = pivotX + 46
    const R1 = x1
    const rnd = (a: number, b: number) => a + Math.random() * (b - a)
    const right = P.side > 0 ? R1 >= R0 : L1 < L0
    const x = right && R1 >= R0 ? rnd(R0, R1) : L1 >= L0 ? rnd(L0, L1) : rnd(x0, Math.max(x0, x1))
    const box = { px: x, py: rnd(y0, Math.max(y0, y1)), w, h }
    pvBox.current = { id: p.id, box }
    setTf(el, box)
  }

  // Súng thật tự gõ bia: 130–190 ms mỗi chữ, chữ cuối tung đòn kết liễu, nghỉ rồi bia mới
  const pvStep = (dt: number) => {
    const P = pvTimer.current
    P.t -= dt
    if (P.t > 0) return
    const cur = pvRef.current
    const list = pvWords.current
    if (!cur) {
      if (!list.length) return
      const entry = list[Math.floor(Math.random() * list.length)]
      const nv: Pv = { id: nextNeg.current--, entry, n: 0 }
      pvRef.current = nv
      pvAim.current = nv.id
      setPv(nv)
      P.t = 420
      return
    }
    if (!pvEl.current || pvEl.current.id !== cur.id || pvBox.current?.id !== cur.id) {
      P.t = 60 // chưa kịp vẽ / đặt chỗ
      return
    }
    const key = cur.entry.key
    const n = cur.n + 1
    sound.key(n - 1, live.current.ammo)
    if (n >= key.length) {
      const b = pvBox.current.box
      pvRef.current = null
      setPv(null)
      const ghost: Ghost = {
        id: cur.id,
        text: cur.entry.text,
        meaning: launch.showMeaning || meaningMode ? cur.entry.meaning : undefined,
        points: 0,
        mult: 1,
        cx: b.px + b.w / 2,
        top: b.py,
        pv: true,
      }
      setGhosts((l) => [...l, ghost])
      P.t = 1150
    } else {
      const nv = { ...cur, n }
      pvRef.current = nv
      setPv(nv)
      sceneRef.current?.fire(cur.id, key[n - 1])
      P.t = 130 + Math.random() * 60
    }
  }

  // ---------- pha chơi ----------
  const pause = useCallback(() => {
    if (s.phase === 'playing' || s.phase === 'countdown') {
      pauseRain(s)
      ann.stop() // từ đang đọc dở được đọc lại khi chơi tiếp
      stopSpeaking()
      bump()
    }
  }, [s, ann, bump])

  // Gọi trong chính hàm xử lý chạm/bấm: iOS chỉ mở bàn phím khi focus nằm trong cùng thao tác
  const start = () => {
    sound.init()
    inputRef.current?.focus()
    if (s.phase !== 'ready' && s.phase !== 'paused') return
    if (arm) {
      dropPreview()
      setArm(false)
    }
    if (s.phase === 'ready') {
      if (isDesktop && (launch.speak || listenMode)) warmUpSpeech()
      // Kiểu Nghe trên điện thoại / trình duyệt: mở khoá đọc tự động ngay trong cú chạm / phím này
      else if (listenMode) unlockSpeech()
    }
    beginCountdown(s)
    writeBack()
    bump()
  }

  const quit = () => {
    if (endedRef.current) return
    endedRef.current = true
    quitRain(s)
    ann.clear()
    stopSpeaking()
    onEndRef.current(summarizeRain(s))
  }

  const toggleSound = () => {
    const v = !sound.isOn()
    sound.setOn(v)
    saveSound(v)
    setSoundOn(v)
  }

  const chooseFx = (f: FxPref) => {
    setFxPref(f)
    saveFx(f)
  }

  // Kiểu Nghe: đọc lại một từ đang rơi (Tab hoặc bấm vào thẻ). Chỉ khi đang chơi.
  const hearAgain = (it: RainItem | null) => {
    if (!listenMode || !it || s.phase !== 'playing') return
    announced.current.add(it.id) // đã nghe rồi thì lúc thẻ lộ hẳn ra không đọc thêm lần nữa
    ann.replay(it.id, it.entry.text)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    sound.init()
    if (arm) {
      // Kho vũ khí đang mở: ← → đổi súng · ↑ ↓ đổi đạn · Enter / Esc dùng trang bị và quay lại
      const gd = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[e.key]
      const ad = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key]
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        closeArmory()
      } else if (gd) {
        e.preventDefault()
        cycleGun(gd)
      } else if (ad) {
        e.preventDefault()
        cycleAmmo(ad)
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.phase === 'paused') start()
      else pause()
      return
    }
    if (e.nativeEvent.isComposing) return
    const active = s.phase === 'playing' || s.phase === 'countdown'
    if (e.key === 'Tab' && active) {
      e.preventDefault()
      // Kiểu Nghe: Tab = nghe lại từ đang khoá (chưa gõ gì thì từ gần mặt nước nhất)
      if (listenMode && !e.repeat) hearAgain(focusOf(s))
      return
    }
    if (s.phase === 'ready' || s.phase === 'paused') {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        start()
      }
      return
    }
    if (e.key === 'Enter') {
      // bỏ khoá từ: xoá phần đã gõ
      e.preventDefault()
      trimBuffer(s, 0)
      writeBack()
      bump()
    }
  }

  // ---------- vòng lặp khung hình ----------
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let sparkT = 0
    const sampleSpark = () => {
      const win = Math.min(10000, s.clockMs)
      const from = s.clockMs - win
      let c = 0
      for (const h of hits.current) if (h.t > from) c += h.c
      spark.current.push(win > 0 ? c / 5 / (win / 60000) : 0)
      if (spark.current.length > 40) spark.current.shift()
    }
    const frame = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - last))
      last = now
      const phase = s.phase
      const hadBuffer = s.buffer
      const events = stepRain(s, dt, cfg)
      // Kiểu Nghe: đọc tiếp từ đang chờ (vừa chơi tiếp sau tạm dừng, lượt trước vừa đọc xong…)
      if (listenMode && s.phase === 'playing') ann.pump()
      if (events.length) {
        // Từ đang gõ vừa rơi mất -> engine đã xoá phần đã gõ; đồng bộ lại ô nhập
        if (hadBuffer && !s.buffer) {
          const a = io.current
          if (a.composing) {
            a.consumed += a.prev.length
            a.prev = ''
            a.kept = []
          } else writeBack()
        }
        handleEvents(events)
      }
      if (phase === 'countdown' && s.phase === 'playing') sound.go()
      const count = s.phase === 'countdown' ? Math.max(1, Math.ceil(s.countdownMs / 600)) : 0
      if (count && count !== countRef.current) sound.tick()
      let dirty = events.length > 0 || phase !== s.phase || count !== countRef.current
      countRef.current = count
      if (s.phase === 'playing') {
        sparkT += dt
        if (sparkT >= 1000) {
          sparkT -= 1000
          sampleSpark()
          dirty = true
        }
      }

      const scene = sceneRef.current
      if (scene) {
        const L = live.current
        if (L.arm) pvStep(dt)
        const g = scene.geo()
        const playing = s.phase === 'playing'
        const over = s.phase === 'over'
        const target = s.buffer ? targetOf(s) : null
        let low: RainItem | null = null
        if (!target && playing) for (const it of s.items) if (!low || it.y > low.y) low = it
        const mark = target?.id ?? low?.id ?? null
        if (mark !== markRef.current) {
          markRef.current = mark
          dirty = true
        }
        let minGap = 1e9
        let lockDanger = false
        const refl: Reflection[] = []
        const sayId = listenMode ? ann.speakingId() : null
        for (const it of s.items) {
          const el = itemEls.current.get(it.id)
          if (!el) continue
          const box = placeItem(it, el)
          // Kiểu Nghe: đọc từ khi thẻ đã lộ ¾ khỏi mép trên — để thấy loa của thẻ nào đang sáng
          if (listenMode && !announced.current.has(it.id) && box.py >= -box.h / 4) {
            announced.current.add(it.id)
            ann.add(it.id, it.entry.text)
          }
          const gap = scene.surfaceY(box.px + box.w / 2) - (box.py + box.h)
          const isT = it === target
          const danger = !over && gap < g.deckTop * 0.16
          if (!over) minGap = Math.min(minGap, gap)
          if (isT) lockDanger = danger
          el.classList.toggle('is-say', it.id === sayId)
          el.classList.toggle('is-target', isT)
          el.classList.toggle('is-next', it === low)
          el.classList.toggle('is-dim', !!s.buffer && matchKey(it.entry, s.buffer) === null)
          el.classList.toggle('is-danger', danger)
          refl.push({ cx: box.px + box.w / 2, w: box.w, bottom: box.py + box.h, tone: isT ? 'lock' : danger ? 'danger' : 'calm' })
        }
        const pvNow = L.arm ? pvRef.current : null
        gunRef.current?.classList.toggle('is-lock', !!target || !!pvNow)
        let charge = 0
        if (target) charge = s.buffer.length / Math.max(1, (matchKey(target.entry, s.buffer) ?? target.entry.key).length)
        else if (pvNow) charge = pvNow.n / Math.max(1, pvNow.entry.key.length)
        const m = comboMult(s.combo)
        const active = playing || s.phase === 'countdown'
        scene.frame({
          dt,
          now,
          frozen: s.phase === 'paused',
          preview: L.arm,
          focusId: L.arm ? pvAim.current : mark,
          lockId: target ? target.id : pvNow && pvNow.n > 0 ? pvNow.id : null,
          lockDanger,
          charge,
          charging: charge > 0,
          // sức bão theo combo: ×1 → ×3 ⇒ mưa thưa → mưa dày
          storm: active ? 0.4 + 0.3 * (m - 1) : 0.3,
          skyAuto: playing && m >= 2,
          floor: floorOf(s, cfg),
          danger: clamp(1 - minGap / (g.deckTop * 0.32), 0, 1),
          reflections: refl,
        })
      }
      if (dirty) bump()
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Dựng cảnh khi có DOM; đo lại khi đổi cỡ (xoay máy, bàn phím ảo, kéo cửa sổ), vẽ lại khi đổi Sáng/Tối
  useLayoutEffect(() => {
    const root = rootRef.current
    const arena = arenaRef.current
    const deck = deckRef.current
    const turret = turretRef.current
    const gunEl = gunRef.current
    const bg = bgRef.current
    const water = waterRef.current
    const fx = fxRef.current
    const words = wordsRef.current
    const shards = shardsRef.current
    const flash = flashRef.current
    if (!root || !arena || !deck || !turret || !gunEl || !bg || !water || !fx || !words || !shards || !flash) return
    const scene = createStormScene(
      { root, arena, deck, turret, gun: gunEl, bg, water, fx, shake: [words, shards], flash },
      {
        box: boxOf,
        struck: (id) => replay(elOf(id), 'is-struck'),
        freeze: (id) => elOf(id)?.classList.add('is-frozen'),
      },
      sound,
    )
    scene.setGun(live.current.gun)
    scene.setAmmo(live.current.ammo)
    scene.setReduce(live.current.reduce)
    scene.measure()
    sceneRef.current = scene
    const remeasure = () => {
      scene.measure()
      sizes.current.clear()
    }
    const ro = new ResizeObserver(remeasure)
    ro.observe(arena)
    const mo = new MutationObserver(() => scene.refreshColors())
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    let alive = true
    document.fonts?.ready.then(() => {
      if (alive) sizes.current.clear()
    })
    return () => {
      alive = false
      ro.disconnect()
      mo.disconnect()
      scene.dispose()
      sceneRef.current = null
    }
  }, [])

  // Đổi súng: màu năng lượng (data-gun) đổi theo → đọc lại token, vẽ lại mây + phố
  useLayoutEffect(() => {
    const sc = sceneRef.current
    if (!sc) return
    sc.setGun(gun)
    sc.refreshColors()
  }, [gun])
  useEffect(() => {
    sceneRef.current?.setAmmo(ammo)
  }, [ammo])
  useEffect(() => {
    sceneRef.current?.setReduce(reduce)
  }, [reduce])

  // Điện thoại: hàng thẻ cuộn ngang — kéo thẻ đang chọn vào tầm nhìn (chỉ cuộn ngang)
  useLayoutEffect(() => {
    if (!arm) return
    for (const box of [armGunsRef.current, armAmmoRef.current]) {
      const c = box?.querySelector<HTMLElement>('[aria-checked="true"]')
      if (!box || !c || box.scrollWidth <= box.clientWidth) continue
      const gr = box.getBoundingClientRect()
      const cr = c.getBoundingClientRect()
      const pad = 14
      if (cr.left < gr.left + pad) box.scrollLeft -= gr.left + pad - cr.left
      else if (cr.right > gr.right - pad) box.scrollLeft += cr.right - (gr.right - pad)
    }
  }, [arm, gun, ammo])

  // Mở Kho vũ khí bằng bàn phím: focus vào súng đang chọn; bấm chuột thì giữ focus ở ô gõ
  useLayoutEffect(() => {
    if (!arm) return
    if (armViaKey.current) armGunsRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    else inputRef.current?.focus()
  }, [arm])

  // Chế độ tập trung: ẩn thanh bên / thanh trên; tự tạm dừng khi rời cửa sổ
  useEffect(() => {
    window.clearTimeout(pendingDispose)
    document.body.classList.add('wr-focus')
    const onVis = () => {
      if (document.hidden) pause()
    }
    window.addEventListener('blur', pause)
    document.addEventListener('visibilitychange', onVis)
    // Máy tính: focus sẵn ô gõ để Enter là bắt đầu. Điện thoại: chờ chạm "Bắt đầu" mới mở bàn phím.
    if (!isTouchFirst()) inputRef.current?.focus()
    const pending = timers.current
    const snd = sound
    return () => {
      document.body.classList.remove('wr-focus')
      window.removeEventListener('blur', pause)
      document.removeEventListener('visibilitychange', onVis)
      pending.forEach((t) => window.clearTimeout(t))
      annRef.current?.clear()
      stopSpeaking()
      snd.rain(0)
      pendingDispose = window.setTimeout(() => snd.dispose(), 1600)
    }
  }, [])

  // Mất chuỗi combo (gõ sai / để rơi) -> ô combo chớp đỏ
  useEffect(() => {
    if (prevCombo.current >= 2 && s.combo === 0) replay(comboRef.current, 'is-break')
    prevCombo.current = s.combo
  })

  // ---------- vẽ ----------
  const playing = s.phase === 'playing'
  const target = s.buffer ? targetOf(s) : null
  let low: RainItem | null = null
  if (!target && playing) for (const it of s.items) if (!low || it.y > low.y) low = it
  const mult = comboMult(s.combo)
  const wpl = cfg.wordsPerLevel
  // Tắt tăng tốc (wpl = 0): không có cấp -> không có thanh tiến độ, chỉ đếm số từ đã gõ
  const flat = !cfg.finite && wpl <= 0
  // Lượt ôn từ bị lỡ không lên cấp -> thanh tiến độ là phần danh sách đã ôn xong
  const total = Math.max(1, launch.pool.length)
  const reviewed = Math.max(0, total - s.queue.length - s.items.length)
  const inLevel = flat ? 0 : s.cleared % wpl
  const segsOn = cfg.finite ? Math.round((reviewed / total) * SEGS) : flat ? 0 : Math.round((inLevel / wpl) * SEGS)
  const levelName = cfg.finite ? 'Ôn từ bị lỡ' : flat ? 'Tốc độ đều' : `Cấp ${s.level}`
  const levelMeta = cfg.finite ? `${reviewed}/${total}` : flat ? `${s.cleared} từ` : `${inLevel}/${wpl}`
  const levelTitle = cfg.finite ? 'Tiến độ ôn' : flat ? 'Không tăng tốc — từ rơi đều suốt lượt' : `Lên cấp sau mỗi ${wpl} từ — từ rơi nhanh dần`
  // WPM trực tiếp (chuẩn: 5 ký tự = 1 từ); 5 giây đầu chưa đủ mẫu nên để trống
  const liveWpm = s.clockMs >= 5000 ? Math.round(s.typedChars / 5 / (s.clockMs / 60000)) : null
  const keysTotal = s.okKeys + s.badKeys
  const acc = keysTotal ? Math.round((s.okKeys / keysTotal) * 100) : null
  // Chấm combo: số từ đã gom được trong bậc hệ số hiện tại (đủ 5 chấm = lên bậc)
  const comboDots = s.combo <= 0 ? 0 : s.combo >= COMBO_TOP ? COMBO_STEP : ((s.combo - 1) % COMBO_STEP) + 1
  const count = s.phase === 'countdown' ? Math.max(1, Math.ceil(s.countdownMs / 600)) : 0
  const best = launch.prevBest
  const beat = best > 0 && s.score > best
  // biểu đồ WPM 10 giây gần nhất (mẫu mỗi giây)
  const sp = spark.current
  const spMax = Math.max(40, ...sp)
  const spPts = sp.map((v, i) => `${(sp.length < 2 ? 0 : (i / (sp.length - 1)) * 120).toFixed(1)},${(28 - (v / spMax) * 24).toFixed(1)}`)
  const loadout = loadoutName(gun, ammo)
  const fxNote = osReduce && reduce

  // Ô gõ: chữ đã nhận (màu năng lượng) · con trỏ · chữ sai (gạch, mờ dần) · phần còn lại của từ đang khoá
  const ph = <span className="c-ph">{listenMode ? 'Gõ từ vừa nghe — chữ cái đầu để khoá…' : 'Gõ chữ cái đầu của một từ để khoá…'}</span>
  let consoleView: ReactNode
  if (s.phase === 'ready' || s.phase === 'over' || arm) consoleView = ph
  else if (!target) {
    consoleView = badCh ? (
      <>
        <span className="caret" />
        <span className="c-bad">{badCh}</span>
        <span className="c-ph"> không có từ nào bắt đầu bằng “{badCh}”</span>
      </>
    ) : (
      <>
        <span className="caret" />
        {ph}
      </>
    )
  } else {
    const k = matchKey(target.entry, s.buffer) ?? target.entry.key
    const rest = k.slice(s.buffer.length)
    consoleView = (
      <>
        <span className="c-typed">{s.buffer}</span>
        <span className="caret" />
        {badCh && <span className="c-bad">{badCh}</span>}
        <span className="c-ghost">{meaningMode || listenMode ? rest.replace(/[^ ]/g, '·') : rest}</span>
      </>
    )
  }

  // Mặt nạ chữ (kiểu Nhìn nghĩa / Nghe): chữ đã gõ hiện ra, còn lại là chấm (tuỳ chọn hiện chữ cái đầu)
  const maskOf = (entry: RainEntry, n: number, mark: boolean, mk: string | null) =>
    hintMask(mk ?? entry.key, n, launch.firstLetter).map((c, i) => (
      <span key={i} className={c.typed ? 'done' : mark && i === n ? 'nx' : undefined}>
        {c.space ? ' ' : c.ch}
      </span>
    ))

  // Nội dung thẻ từ: n = số chữ đã gõ đúng, mark = gạch chân chữ cần gõ tiếp theo
  const cardBody = (entry: RainEntry, n: number, mark: boolean, mk: string | null) => {
    if (listenMode) {
      // Không hiện chữ: loa (sáng lên khi đang đọc từ này) + mặt nạ cho biết số chữ cái
      return (
        <>
          <span className="w-hear">
            <span className="w-say">
              <Icon name="speak" />
            </span>
            <span className="w-mask">{maskOf(entry, n, mark, mk)}</span>
          </span>
          {launch.showMeaning && entry.meaning && <span className="w-sub">{entry.meaning}</span>}
        </>
      )
    }
    if (!meaningMode) {
      const t = entry.text
      return (
        <>
          <span className="w-word">
            <span className="done">{t.slice(0, n)}</span>
            {mark && n < t.length ? (
              <>
                <span className="nx">{t[n]}</span>
                {t.slice(n + 1)}
              </>
            ) : (
              t.slice(n)
            )}
          </span>
          {launch.showMeaning && entry.meaning && <span className="w-sub">{entry.meaning}</span>}
        </>
      )
    }
    return (
      <>
        <span className="w-mean">{entry.meaning}</span>
        <span className="w-mask">{maskOf(entry, n, mark, mk)}</span>
      </>
    )
  }

  const feedRow = (r: FeedRow) => (
    <li key={r.n} className={`fe ${r.ok ? 'is-ok' : 'is-miss'}`}>
      <span className="fe-ico">
        <Icon name={r.ok ? 'check' : 'x'} />
      </span>
      <span className="fe-body">
        <b>{r.text}</b>
        {r.meaning && <span>{r.meaning}</span>}
      </span>
      {ttsSupported && (
        <button type="button" className="rb-ibtn" onClick={() => speak(r.say, 0.9)} aria-label={`Nghe ${r.say}`} title="Nghe">
          <Icon name="speak" />
        </button>
      )}
    </li>
  )

  const fxSwitch = (lblId: string) => (
    <div className="opt-row">
      <span className="opt-lbl" id={lblId}>
        Hiệu ứng
      </span>
      <div className="seg" role="radiogroup" aria-labelledby={lblId}>
        <button type="button" role="radio" aria-checked={!reduce} className={!reduce ? 'is-active' : ''} onClick={() => chooseFx('full')}>
          <Icon name="zap" /> Đầy đủ
        </button>
        <button type="button" role="radio" aria-checked={reduce} className={reduce ? 'is-active' : ''} onClick={() => chooseFx('calm')}>
          <Icon name="eye" /> Dịu nhẹ
        </button>
      </div>
    </div>
  )

  const loadoutBtn = (inPause: boolean) => (
    <button type="button" className={`loadout${inPause ? ' in-pause' : ''}`} data-armory onClick={openArmory}>
      <svg className="lo-art" viewBox={THUMB_VB} aria-hidden="true" dangerouslySetInnerHTML={{ __html: gunMarkup(gun, true) }} />
      <span className="lo-txt">
        <span className="lo-lbl">Trang bị</span>
        <b>{loadout}</b>
      </span>
      <span className="lo-go">
        Kho vũ khí <Icon name="right" />
      </span>
    </button>
  )

  const rootCls = [
    'wr-storm',
    listenMode ? 'is-listen' : '',
    reduce ? 'is-calm' : '',
    s.phase === 'paused' ? 'is-paused' : '',
    playing ? 'is-playing' : '',
    arm ? 'is-arm' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={rootRef}
      className={rootCls}
      data-gun={gun}
      onMouseDown={(e: ReactMouseEvent) => {
        // Giữ focus ở ô gõ (mất focus = tự tạm dừng) — bấm nút vẫn chạy bình thường
        if (e.target !== inputRef.current) e.preventDefault()
      }}
      onPointerDown={() => sound.init()}
    >
      {/* ---------------------------------------------------------------- Thanh trên */}
      <header className="rbar">
        <button type="button" className="rb-ibtn" onClick={quit} aria-label="Thoát lượt chơi" title="Thoát">
          <Icon name="x" />
        </button>
        <div className="rbar-title">
          <b>{launch.sourceLabel}</b>
          <span className="rb-badge">{listenMode ? 'Nghe' : meaningMode ? 'Nhìn nghĩa' : 'Nhìn chữ'}</span>
        </div>
        <div className="level" title={levelTitle}>
          <span className="level-name">{levelName}</span>
          {!flat && (
            <span className="segs" ref={segsRef} aria-hidden="true">
              {Array.from({ length: SEGS }, (_, i) => (
                <i key={i} className={i < segsOn ? 'on' : undefined} />
              ))}
            </span>
          )}
          <span className="level-meta">{levelMeta}</span>
        </div>
        <div className="lives" role="img" aria-label={`Còn ${s.lives} trên ${cfg.lives} mạng`}>
          {cfg.lives > 5 ? (
            // Nhiều mạng: một trái tim + số, để thanh trên không tràn trên điện thoại
            <>
              <span className={`heart${s.lives > 0 ? ' full' : ''}`}>
                <Icon name="heart" />
              </span>
              <span className="lives-num">
                {s.lives}/{cfg.lives}
              </span>
            </>
          ) : (
            // Tim vừa mất (ngay sau các tim còn lại) có hiệu ứng vỡ — chạy một lần khi đổi class
            Array.from({ length: cfg.lives }, (_, i) => (
              <span key={i} className={`heart${i < s.lives ? ' full' : i === s.lives ? ' lost' : ''}`}>
                <Icon name="heart" />
              </span>
            ))
          )}
        </div>
        <div className="rbar-actions">
          <button
            type="button"
            className="rb-ibtn"
            onClick={toggleSound}
            aria-label="Âm thanh"
            aria-pressed={soundOn}
            title={soundOn ? 'Tắt âm thanh' : 'Bật âm thanh'}
          >
            <Icon name={soundOn ? 'speak' : 'mute'} />
          </button>
          <button
            type="button"
            className="rb-ibtn"
            onClick={() => (s.phase === 'paused' ? start() : pause())}
            aria-label={s.phase === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}
            title={s.phase === 'paused' ? 'Tiếp tục (Esc)' : 'Tạm dừng (Esc)'}
          >
            <Icon name={s.phase === 'paused' ? 'play' : 'pause'} />
          </button>
          <button type="button" className="rb-ibtn" onClick={toggleTheme} aria-label="Đổi giao diện" title={theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </div>
      </header>

      {/* Màn hẹp: chỉ số gọn thay cho HUD hai bên */}
      <div className="mstats" aria-hidden="true">
        <span className="ms-lvl">
          <b>{cfg.finite ? `Ôn ${reviewed}/${total}` : flat ? 'Tốc độ đều' : `Cấp ${s.level}`}</b>
        </span>
        <span>
          <b>{fmtScore(s.score)}</b>điểm
        </span>
        <span>
          <b>{liveWpm ?? '—'}</b>WPM
        </span>
        <span className={`ms-combo${mult > 1 ? ' is-hot' : ''}`}>
          <Icon name="flame" />
          <b>{s.combo}</b>
          {mult > 1 && <span className="ms-mult">{fmtM(mult)}</span>}
        </span>
      </div>

      {/* ---------------------------------------------------------------- Sân chơi */}
      <main className="arena" ref={arenaRef} onClick={() => inputRef.current?.focus()}>
        <canvas className="layer layer-bg" ref={bgRef} aria-hidden="true" />
        <div className="flash" ref={flashRef} aria-hidden="true" />
        <div className="words" ref={wordsRef}>
          {s.items.map((it) => {
            const mk = s.buffer ? matchKey(it.entry, s.buffer) : null
            const n = mk !== null ? s.buffer.length : 0
            const mark = it === target || it === low
            return (
              <div
                key={`i${it.id}`}
                className="w"
                onClick={listenMode ? () => hearAgain(it) : undefined}
                ref={(el) => {
                  if (el) {
                    itemEls.current.set(it.id, el)
                    sizes.current.delete(it.id)
                    if (sceneRef.current) placeItem(it, el)
                  } else itemEls.current.delete(it.id)
                }}
              >
                {cardBody(it.entry, n, mark, mk)}
              </div>
            )
          })}
          {ghosts.map((g) => (
            <div key={`g${g.id}`} className={`w is-hit${g.pv ? ' is-pv' : ''}`} ref={(el) => mountGhost(g, el)}>
              {meaningMode ? (
                <>
                  <span className="w-mean">{g.meaning}</span>
                  <span className="w-ans">{chars(g.text)}</span>
                </>
              ) : (
                <>
                  <span className="w-word">{chars(g.text)}</span>
                  {g.meaning && <span className="w-sub">{g.meaning}</span>}
                </>
              )}
            </div>
          ))}
          {pv && (
            <div key={`p${pv.id}`} className="w is-pv is-target" ref={(el) => mountPv(pv, el)} aria-hidden="true">
              {cardBody(pv.entry, pv.n, true, null)}
            </div>
          )}
        </div>
        <div className="shards" ref={shardsRef} aria-hidden="true" />
        <canvas className="layer layer-water" ref={waterRef} aria-hidden="true" />

        {/* HUD trái: chỉ số */}
        <aside className="hud hud-l" aria-label="Chỉ số">
          <section className="hs">
            <span className="h-lbl">Điểm</span>
            <div className="h-big">
              <b>{fmtScore(s.score)}</b>
              <span key={gain?.n ?? 0} className={gain ? 'gain go' : 'gain'}>
                {gain ? `+${gain.pts}` : ''}
              </span>
            </div>
            {!cfg.finite && (
              <div className={`rec${beat ? ' is-beat' : ''}`}>
                <span className="bar">
                  <i style={{ width: `${best > 0 ? Math.min(100, (s.score / best) * 100) : 0}%` }} />
                </span>
                <div className="rec-txt">
                  <span>{best > 0 ? (beat ? 'Vượt kỷ lục!' : `Kỷ lục ${fmtScore(best)}`) : 'Chưa có kỷ lục'}</span>
                  <span>{best > 0 ? (beat ? `+${fmtScore(s.score - best)}` : `còn ${fmtScore(best - s.score + 1)}`) : ''}</span>
                </div>
              </div>
            )}
          </section>
          <section className="hs h-two">
            <div>
              <span className="h-lbl">WPM</span>
              <b className="h-mid">{liveWpm ?? '—'}</b>
              <svg className="spark" viewBox="0 0 120 30" preserveAspectRatio="none" aria-hidden="true">
                <path d={sp.length < 2 ? '' : `M0,30 L${spPts.join(' L')} L120,30 Z`} />
                <polyline points={spPts.join(' ')} />
              </svg>
            </div>
            <div>
              <span className="h-lbl">Chính xác</span>
              <b className="h-mid">{acc === null ? '—' : `${acc}%`}</b>
              <span className="bar acc-bar">
                <i style={{ width: `${acc ?? 0}%` }} />
              </span>
            </div>
          </section>
          <section className={`hs hs-combo${mult > 1 ? ' is-hot' : ''}`} ref={comboRef}>
            <span className="h-lbl">
              Combo · sức bão <span className="mult">{fmtM(mult)}</span>
            </span>
            <div className="h-combo-num">
              <Icon name="flame" />
              <b>{s.combo}</b>
            </div>
            <div className="pips">
              {Array.from({ length: COMBO_STEP }, (_, i) => (
                <i key={i} className={i < comboDots ? 'on' : undefined} />
              ))}
            </div>
            <p className="h-note">Mỗi 5 từ liên tiếp: hệ số điểm +0,5 (tối đa ×3) và mưa nặng hạt hơn.</p>
            <span className="h-keys">
              {s.okKeys} phím đúng · {s.badKeys} sai
            </span>
          </section>
        </aside>

        {/* HUD phải: "Vừa gặp" */}
        <aside className="hud hud-r" aria-label="Vừa gặp">
          <div className="feed-head">
            <span className="h-lbl">Vừa gặp</span>
            <span className="cnts">
              <span className="cnt cnt-ok" title="Đã bắn trúng">
                <Icon name="check" />
                <span>{nOk.current}</span>
              </span>
              <span className="cnt cnt-miss" title="Để rơi xuống nước">
                <Icon name="x" />
                <span>{nMiss.current}</span>
              </span>
            </span>
          </div>
          {feed.length ? (
            <ul className="feed">{feed.map(feedRow)}</ul>
          ) : (
            <p className="feed-empty">Từ bạn bắn trúng hoặc để rơi xuống nước sẽ hiện ở đây kèm nghĩa{ttsSupported ? ' — bấm loa để nghe lại' : ''}.</p>
          )}
        </aside>

        {/* Cầu tàu: súng + ô gõ */}
        <div className="deck" ref={deckRef}>
          <span className="gun-hint">
            {listenMode && (
              <>
                <span className="kbd">Tab</span> nghe lại ·{' '}
              </>
            )}
            <span className="kbd">Esc</span> tạm dừng
          </span>
          <div className="gun" ref={gunRef}>
            {/* súng đang chọn: bệ + nòng (.t-barrel, xoay quanh 50,44) + đầu súng có vòng nạp (.t-charge) */}
            <svg className="turret" ref={turretRef} viewBox="0 0 100 64" aria-hidden="true" dangerouslySetInnerHTML={{ __html: gunMarkup(gun, false) }} />
            <div
              className="console"
              ref={consoleRef}
              onAnimationEnd={(e) => {
                if (e.target === e.currentTarget) e.currentTarget.classList.remove('is-err')
              }}
            >
              <input
                ref={inputRef}
                className="kb"
                type="text"
                inputMode="text"
                enterKeyHint="done"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                data-form-type="other"
                aria-label={
                  listenMode
                    ? 'Ô gõ từ tiếng Anh vừa nghe. Tab để nghe lại'
                    : meaningMode
                      ? 'Ô gõ từ tiếng Anh của nghĩa đang rơi'
                      : 'Ô gõ từ đang rơi'
                }
                onChange={onChange}
                onKeyDown={onKeyDown}
                onSelect={pinCaret}
                onBlur={pause}
                onPaste={(e) => e.preventDefault()}
                onDrop={(e) => e.preventDefault()}
                onCompositionStart={() => {
                  io.current.composing = true
                }}
                onCompositionEnd={(e) => {
                  io.current.composing = false
                  processInput(e.currentTarget.value)
                }}
              />
              {/* Thứ người chơi thấy trong ô: chỉ các chữ đã nhận (xem ghi chú ở `io`) */}
              <span className="c-view" aria-hidden="true">
                {consoleView}
              </span>
            </div>
          </div>
          <span className="gun-hint r">
            <span className="kbd">Enter</span> bỏ khoá từ
          </span>
        </div>

        {imeWarn && (
          <div className="ime" role="alert">
            <Icon name="alert" />
            <span>Bộ gõ tiếng Việt đang bật (Telex gộp “oo” thành “ô”). Chuyển sang chế độ gõ tiếng Anh (E) để gõ đúng từ.</span>
            <button type="button" className="rb-ibtn" onClick={() => setImeWarn(false)} aria-label="Ẩn cảnh báo">
              <Icon name="x" />
            </button>
          </div>
        )}

        <canvas className="layer layer-fx" ref={fxRef} aria-hidden="true" />
        <div className="pops" aria-hidden="true">
          {pops.map((p) => {
            if (p.kind === 'pts')
              return (
                <div key={p.id} className="pts" style={{ left: p.x, top: p.y }}>
                  +{p.pts}
                  {p.m > 1 && <em>{fmtM(p.m)}</em>}
                </div>
              )
            if (p.kind === 'miss')
              return (
                <div key={p.id} className="miss-tag" style={{ left: p.x, top: p.y }}>
                  <Icon name="x" />
                  <b>{p.text}</b>
                  {p.meaning && <span>· {p.meaning}</span>}
                </div>
              )
            if (p.kind === 'banner')
              return (
                <div key={p.id} className="banner" style={{ left: p.x }}>
                  <b>Cấp {p.level}</b>
                  <span>
                    <Icon name="rain" />
                    Mưa nặng hạt hơn — từ rơi nhanh hơn
                  </span>
                </div>
              )
            return (
              <div key={p.id} className={`cchip ${p.hot ? 'hot' : 'err'}`} style={{ left: p.x, top: p.y }}>
                <Icon name={p.hot ? 'flame' : 'x'} />
                {p.hot ? `Combo ${fmtM(p.m)} · bão mạnh lên` : `Mất combo ${fmtM(p.m)}`}
              </div>
            )
          })}
        </div>
        <div className="hurt" ref={hurtRef} aria-hidden="true" />

        {/* Sẵn sàng */}
        <div className="ov" hidden={s.phase !== 'ready' || arm}>
          <div className="sheet">
            <span className="sheet-kicker">
              <Icon name="rain" /> Mưa từ · {launch.sourceLabel} · {launch.pool.length} từ
            </span>
            <h2>Sẵn sàng?</h2>
            {fxSwitch('wrFxLbl1')}
            {fxNote && (
              <p className="fx-note">
                Máy bạn đang bật “giảm chuyển động” nên mặc định là Dịu nhẹ: không rung, không chớp sáng, mưa đứng yên. Chọn Đầy đủ để bật lại — lựa
                chọn được ghi nhớ.
              </p>
            )}
            {loadoutBtn(false)}
            <ul className="tips">
              {listenMode && (
                <li>
                  <Icon name="headphone" />
                  <span>
                    Mỗi từ được <b>đọc to khi xuất hiện</b>, thẻ chỉ cho biết số chữ cái. Nghe lại: nhấn <b>Tab</b> (từ đang khoá hoặc gần mặt nước
                    nhất) hoặc bấm vào thẻ.
                  </span>
                </li>
              )}
              <li>
                <Icon name="target" />
                <span>
                  Gõ <b>chữ cái đầu</b> để khoá một từ — súng xoay về phía nó.
                </span>
              </li>
              <li>
                <Icon name="zap" />
                <span>Gõ đủ chữ là súng tung đòn kết liễu đánh tan từ, không cần Enter. Gõ sai không mất khoá, chỉ mất combo.</span>
              </li>
              <li>
                <Icon name="drop" />
                {cfg.lives > 1 ? (
                  <span>
                    Để từ rơi xuống nước thì mất một mạng và <b>nước dâng cao hơn</b>. Từ đó quay lại sau vài lượt.
                  </span>
                ) : (
                  <span>Chỉ có một mạng: để một từ rơi xuống nước là hết lượt.</span>
                )}
              </li>
              <li>
                <Icon name="flame" />
                <span>Giữ combo để bão mạnh lên: mỗi 5 từ liên tiếp tăng hệ số điểm, tối đa ×3.</span>
              </li>
            </ul>
            <div className="sheet-actions">
              <button type="button" className="rb-btn rb-btn-primary rb-btn-lg" onClick={start}>
                <Icon name="play" /> Bắt đầu <span className="kbd">Enter</span>
              </button>
            </div>
          </div>
        </div>

        {/* Đếm ngược */}
        <div className="ov clear" hidden={s.phase !== 'countdown'}>
          <div className="count" key={count}>
            {count || ''}
          </div>
        </div>

        {/* Tạm dừng */}
        <div className="ov" hidden={s.phase !== 'paused' || arm}>
          <div className="sheet">
            <span className="sheet-kicker">
              <Icon name="pause" /> Đang tạm dừng — mưa cũng dừng
            </span>
            <h2>Nghỉ một chút</h2>
            <div className="pstats">
              <div>
                <b>{fmtScore(s.score)}</b>
                <span>điểm</span>
              </div>
              <div>
                <b>{s.cleared}</b>
                <span>từ</span>
              </div>
              <div>
                <b>{liveWpm ?? '—'}</b>
                <span>WPM</span>
              </div>
              <div>
                <b>{acc === null ? '—' : `${acc}%`}</b>
                <span>chính xác</span>
              </div>
            </div>
            {feed.length > 0 && (
              <div className="pause-feed">
                <span className="h-lbl">Vừa gặp</span>
                <ul className="feed">{feed.slice(0, 6).map(feedRow)}</ul>
              </div>
            )}
            <div className="opt-pause">{fxSwitch('wrFxLbl2')}</div>
            {loadoutBtn(true)}
            <div className="sheet-actions">
              <button type="button" className="rb-btn rb-btn-primary rb-btn-lg" onClick={start}>
                <Icon name="play" /> Tiếp tục <span className="kbd">Enter</span>
              </button>
              <button type="button" className="rb-btn rb-btn-lg" onClick={quit}>
                Kết thúc lượt
              </button>
            </div>
          </div>
        </div>

        {/* Kho vũ khí: chọn súng + đạn; súng thật bắn thử vào bia trên sân */}
        <div
          className="ov ov-arm"
          hidden={!arm}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              closeArmory()
            }
          }}
        >
          <div className="sheet arm-sheet" ref={armSheetRef} role="dialog" aria-labelledby="wrArmTitle">
            <span className="sheet-kicker">
              <Icon name="target" /> Chỉ đổi hình và hiệu ứng — điểm không đổi
            </span>
            <h2 id="wrArmTitle">Kho vũ khí</h2>
            <div className="arm-grp">
              <span className="h-lbl">
                <span id="wrArmGun">Súng · đòn kết liễu</span>
                <span className="arm-keys" aria-hidden="true">
                  <span className="kbd">←</span>
                  <span className="kbd">→</span>
                </span>
              </span>
              <div className="arm-grid" ref={armGunsRef} role="radiogroup" aria-labelledby="wrArmGun" onKeyDown={gridKeys('gun')}>
                {GUN_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="arm-card"
                    role="radio"
                    aria-checked={gun === id}
                    tabIndex={gun === id ? 0 : -1}
                    data-gun={id}
                    onClick={() => pickGun(id)}
                  >
                    <span className="arm-tick">
                      <Icon name="check" />
                    </span>
                    <svg className="arm-art" viewBox={THUMB_VB} aria-hidden="true" dangerouslySetInnerHTML={{ __html: gunMarkup(id, true) }} />
                    <b>{GUNS[id].name}</b>
                  </button>
                ))}
              </div>
              <p className="arm-cap">
                <b>{GUNS[gun].name}</b> — {GUNS[gun].cap}
              </p>
            </div>
            <div className="arm-grp">
              <span className="h-lbl">
                <span id="wrArmAmmo">Đạn · mỗi phím đúng</span>
                <span className="arm-keys" aria-hidden="true">
                  <span className="kbd">↑</span>
                  <span className="kbd">↓</span>
                </span>
              </span>
              <div className="arm-grid" ref={armAmmoRef} role="radiogroup" aria-labelledby="wrArmAmmo" onKeyDown={gridKeys('ammo')}>
                {AMMO_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="arm-card"
                    role="radio"
                    aria-checked={ammo === id}
                    tabIndex={ammo === id ? 0 : -1}
                    onClick={() => pickAmmo(id)}
                  >
                    <span className="arm-tick">
                      <Icon name="check" />
                    </span>
                    <svg className="arm-art arm-ammo" viewBox="0 0 48 32" aria-hidden="true" dangerouslySetInnerHTML={{ __html: AMMO[id].art }} />
                    <b>{AMMO[id].name}</b>
                  </button>
                ))}
              </div>
              <p className="arm-cap">
                <b>{AMMO[ammo].name}</b> — {AMMO[ammo].cap}
              </p>
            </div>
            <div className="arm-foot">
              <span className="arm-note">
                <Icon name="eye" /> Đang bắn thử trên sân · lựa chọn được ghi nhớ
              </span>
              <button type="button" className="rb-btn rb-btn-primary rb-btn-lg" onClick={closeArmory}>
                <Icon name="check" /> Dùng trang bị này <span className="kbd">Enter</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      <div className="sr" role="status" aria-live="polite">
        {srText}
      </div>
    </div>
  )
}

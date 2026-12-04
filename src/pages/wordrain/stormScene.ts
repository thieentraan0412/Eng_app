// Mưa từ — cảnh "Đêm bão" vẽ trên 3 canvas phủ lên sân chơi (port từ mockup EngMaster_Redesign/12-mua-tu/choi.html).
//  - bg   : mây chì trôi, phố hai lớp (đèn cửa sổ), mưa 3 lớp parallax (dày theo sức bão), sét nền, tia ngắm.
//  - water: mặt nước = dãy cột lò xo (sóng lan), MỰC NƯỚC = số mạng đã mất; gợn mưa, bóng phản chiếu của từ
//           sắp chạm nước, ửng đỏ khi có từ sát mặt nước. Hết mạng thì nước dâng ngập (flood).
//  - fx   : đạn mỗi phím đúng (theo kiểu đạn), đòn kết liễu (theo súng), vụ nổ, hạt, sóng xung kích…
// Súng là SVG trong DOM (RainStage vẽ theo arsenal.gunMarkup); cảnh chỉ xoay nòng, giật lùi và nạp vòng.
// Không biết gì về React: RainStage gọi frame() mỗi khung hình và đưa vào vị trí các thẻ từ qua hooks.box(id).
import { GUNS, type AmmoId, type GunId } from './arsenal'
import type { RainSound } from './rainSound'

/** Khung một thẻ từ trên sân (toạ độ trong sân, px) */
export interface Box {
  px: number
  py: number
  w: number
  h: number
}

export interface SceneDom {
  /** Gốc màn chơi: đọc token màu (--volt, --sky…) và --gut (bề rộng HUD hai bên) */
  root: HTMLElement
  arena: HTMLElement
  deck: HTMLElement
  turret: SVGSVGElement
  gun: HTMLElement
  bg: HTMLCanvasElement
  water: HTMLCanvasElement
  fx: HTMLCanvasElement
  /** Lớp thẻ từ + mảnh chữ: rung theo vụ nổ */
  shake: HTMLElement[]
  flash: HTMLElement
}

export interface SceneHooks {
  /** Khung hiện tại của thẻ id (từ đang rơi, thẻ đang nổ, bia tập); null = thẻ không còn */
  box(id: number): Box | null
  /** Một viên đạn vừa trúng thẻ id */
  struck(id: number): void
  /** Mũi tên băng (Nỏ băng) vừa trúng thẻ id: đóng băng một nhịp */
  freeze(id: number): void
}

export interface Reflection {
  cx: number
  w: number
  /** Mép dưới thẻ */
  bottom: number
  tone: 'lock' | 'danger' | 'calm'
}

export interface FrameInput {
  dt: number
  now: number
  /** Tạm dừng: mưa, nước đứng yên (súng vẫn "thở" khi đang xem Kho vũ khí) */
  frozen: boolean
  preview: boolean
  /** Thẻ súng xoay về (từ đang khoá / thấp nhất / bia tập) */
  focusId: number | null
  /** Thẻ đang khoá: vẽ tia ngắm */
  lockId: number | null
  lockDanger: boolean
  /** Mức nạp mong muốn 0…1 (chữ đã gõ / độ dài từ) */
  charge: number
  charging: boolean
  /** Sức bão mong muốn: 0,3 (nghỉ) … 1 (combo ×3) */
  storm: number
  /** Bão ≥ ×2: thỉnh thoảng có sét nền */
  skyAuto: boolean
  /** Vạch chạm đáy của engine (1 = chưa mất mạng) — mặt nước nằm đúng ở đó */
  floor: number
  /** 0…1: từ thấp nhất sát mặt nước tới đâu */
  danger: number
  reflections: Reflection[]
}

interface Colors {
  err: string
  volt: string
  onVolt: string
  lit: string
  rain: string
  rainA: number
  cloud1: string
  cloud2: string
  cityFar: string
  cityNear: string
  win: string
  winP: number
  wTop: string
  wDeep: string
  wHi: string
  waterA: number
  waterB: number
  ice: string
  iceEdge: string
  fire: string
  fireCore: string
  smoke: string
  body: string
  metal: string
  dark: boolean
}

type PartKind = 'line' | 'drop' | 'dot' | 'smoke' | 'flame' | 'ember' | 'crystal'
interface Part {
  kind: PartKind
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size?: number
  len?: number
  w?: number
  color?: string
  grow?: number
  a?: number
  fall?: number
  rot?: number
  vr?: number
}
interface Pt {
  x: number
  y: number
}
interface Bolt {
  x0: number
  y0: number
  x1: number
  y1: number
  rough: number
  w: number
  t: number
  max: number
  regen: number
  nBr: number
  pts: Pt[]
  br: Pt[][]
  /** Đòn kết liễu: đầu sét bám nòng súng, đuôi bám thẻ */
  id?: number
}
interface Bullet {
  kind: AmmoId
  ch: string
  id: number
  x0: number
  y0: number
  x: number
  y: number
  x1: number
  y1: number
  t: number
  dur: number
  trail: Pt[]
  ang: number
  emit: number
  side: number
  spin: number
  hit: boolean
}
interface Proj {
  kind: GunId
  id: number
  x0: number
  y0: number
  x: number
  y: number
  x1: number
  y1: number
  t: number
  dur: number
  ang: number
  emit: number
  side: number
  onHit: () => void
}
interface Timed {
  t: number
  max: number
}
interface Ripple extends Timed {
  x: number
  y: number
  w: number
  h: number
  grow: number
  lw: number
  a: number
}
interface Glow extends Timed {
  x: number
  y: number
  r: number
  col?: string
}
interface Flash extends Timed {
  x: number
  y: number
  big: boolean
}
interface Arc extends Timed {
  pts: Pt[]
}
interface WRip extends Timed {
  x: number
  r: number
  a: number
  dy: number
}
interface Ring extends Timed {
  kind: 'wave' | 'zap' | 'flake'
  x: number
  y: number
  r0: number
  r1: number
  w: number
  col?: string
  rot?: number
}
interface Drop {
  x: number
  y: number
  v: number
  len: number
  k: number
}

const TAU = Math.PI * 2
/** Súng / đạn luôn cỡ lớn */
const BIG = 1.45
const WCOL = 10
const RAIN = [
  { v: [380, 520], len: [8, 13], w: 1, a: 0.55, f: 0.4 },
  { v: [620, 820], len: [15, 22], w: 1.2, a: 0.8, f: 0.36 },
  { v: [920, 1180], len: [24, 36], w: 1.6, a: 1, f: 0.24 },
]

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const easeOut = (u: number) => 1 - (1 - u) * (1 - u)
const clampAim = (a: number) => clamp(a, -Math.PI + 0.15, -0.15)
function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}
/** '#rrggbb' | 'rgb(a)(…)' → 'rgba(r,g,b,a)' để pha độ trong cho gradient canvas */
function rgba(col: string, a: number): string {
  col = String(col).trim()
  if (col[0] === '#') {
    if (col.length === 4) col = '#' + col[1] + col[1] + col[2] + col[2] + col[3] + col[3]
    const n = parseInt(col.slice(1, 7), 16)
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
  }
  const m = col.match(/rgba?\(([^)]+)\)/)
  if (m) {
    const p = m[1].split(',').map(parseFloat)
    return `rgba(${p[0]},${p[1]},${p[2]},${a * (isNaN(p[3]) ? 1 : p[3])})`
  }
  return col
}
/** Tia sét: dịch điểm giữa ngẫu nhiên (midpoint displacement) */
function zig(x0: number, y0: number, x1: number, y1: number, rough: number, iter: number): Pt[] {
  let pts: Pt[] = [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
  ]
  let d = Math.hypot(x1 - x0, y1 - y0) * rough
  for (let k = 0; k < iter; k++) {
    const np: Pt[] = [pts[0]]
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const L = Math.hypot(dx, dy) || 1
      const o = (Math.random() - 0.5) * d
      np.push({ x: (a.x + b.x) / 2 - (dy / L) * o, y: (a.y + b.y) / 2 + (dx / L) * o }, b)
    }
    pts = np
    d *= 0.5
  }
  return pts
}
function shapeBolt(b: Bolt) {
  b.pts = zig(b.x0, b.y0, b.x1, b.y1, b.rough, 5)
  b.br = []
  const main = Math.atan2(b.y1 - b.y0, b.x1 - b.x0)
  const L = Math.hypot(b.x1 - b.x0, b.y1 - b.y0)
  for (let i = 0; i < b.nBr; i++) {
    const s = b.pts[Math.floor(b.pts.length * (0.25 + Math.random() * 0.5))]
    const ang = main + (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.5)
    const l = L * (0.16 + Math.random() * 0.2)
    b.br.push(zig(s.x, s.y, s.x + Math.cos(ang) * l, s.y + Math.sin(ang) * l, 0.3, 3))
  }
}
function makeBolt(x0: number, y0: number, x1: number, y1: number, rough: number, w: number, max: number, nBr: number): Bolt {
  const b: Bolt = { x0, y0, x1, y1, rough, w, t: 0, max, regen: 45, nBr, pts: [], br: [] }
  shapeBolt(b)
  return b
}
function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
function strokePts(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.stroke()
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d') as CanvasRenderingContext2D

export function createStormScene(dom: SceneDom, hooks: SceneHooks, sound: RainSound) {
  const bgx = ctx2d(dom.bg)
  const wx = ctx2d(dom.water)
  const fx = ctx2d(dom.fx)
  const cloudCv = document.createElement('canvas')
  const cityCv = document.createElement('canvas')
  const timers = new Set<number>()
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
  }

  let C: Colors = readColors()
  let gunId: GunId = 'rod'
  let ammoId: AmmoId = 'letter'
  let G = GUNS.rod
  let reduce = false
  let barrel: Element | null = null
  let chargeEl: SVGElement | null = null

  // ---------- kích thước ----------
  let AW = 800
  let AH = 600
  let DECK_TOP = 500
  let PL = 0
  let PR = 800
  let DPR = 1
  let gunScale = 1
  let pivot = { x: 400, y: 560 }
  let waterBase = 24
  let travel = 476
  let level = 0
  let floorNow = 1
  let flood = false
  let CLOUD_H = 120
  let CITY_H = 140

  // ---------- trạng thái hiệu ứng ----------
  let aim = -Math.PI / 2
  let recoil = 0
  let puff = 0
  let shake = 0
  let chargeHold = 0
  let chargeVis = 0
  let lastChg = ''
  let lastShake = ''
  let idleT = 0
  let flash = 0
  let flashX = 0
  let stormVis = 0.3
  let danger = 0
  let nextSky = 0
  let crackT = 0
  let soundT = 0
  let skyT = 0
  let wind = 0.16
  let wt = 0
  let wh = new Float32Array(2)
  let wv = new Float32Array(2)
  let drops: Drop[][] = [[], [], []]
  const bullets: Bullet[] = []
  const projs: Proj[] = []
  const bolts: Bolt[] = []
  const skyBolts: Bolt[] = []
  const parts: Part[] = []
  const ripples: Ripple[] = []
  const glows: Glow[] = []
  const flashes: Flash[] = []
  const arcs: Arc[] = []
  const wrips: WRip[] = []
  const rings: Ring[] = []

  function readColors(): Colors {
    const cs = getComputedStyle(dom.root)
    const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f
    const num = (n: string, f: number) => {
      const x = parseFloat(v(n, ''))
      return isNaN(x) ? f : x
    }
    return {
      err: v('--err', '#be2a2a'),
      volt: v('--volt', '#0891b2'),
      onVolt: v('--on-volt', '#fff'),
      lit: v('--lit', '#fff'),
      rain: v('--rain-c', '#44557c'),
      rainA: num('--rain-a', 0.3),
      cloud1: v('--cloud-1', '#7f8cab'),
      cloud2: v('--cloud-2', '#a3aec6'),
      cityFar: v('--city-far', '#b3bed4'),
      cityNear: v('--city-near', '#8e9cba'),
      win: v('--window', '#fff'),
      winP: num('--win-p', 0.1),
      wTop: v('--water-top', '#3f6fd0'),
      wDeep: v('--water-deep', '#1d3f93'),
      wHi: v('--water-hi', '#fff'),
      waterA: num('--water-a', 0.4),
      waterB: num('--water-b', 0.7),
      ice: v('--mat-ice', '#effaff'),
      iceEdge: v('--mat-ice-edge', '#4fa9dd'),
      fire: v('--mat-fire', '#ff6d1a'),
      fireCore: v('--mat-fire-core', '#ffcf4d'),
      smoke: v('--mat-smoke', '#5d6784'),
      body: v('--tur-body', '#f5f7fb'),
      metal: v('--tur-line', '#27304d'),
      dark: document.documentElement.getAttribute('data-theme') === 'dark',
    }
  }

  const waterTarget = () => (flood ? DECK_TOP * 0.5 : waterBase + (1 - floorNow) * travel)

  function sizeCanvas(cv: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    cv.width = Math.round(AW * DPR)
    cv.height = Math.round(AH * DPR)
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
  }

  function measure() {
    DPR = Math.min(2, window.devicePixelRatio || 1)
    AW = dom.arena.clientWidth
    AH = dom.arena.clientHeight
    DECK_TOP = dom.deck.offsetTop
    const gut = parseFloat(getComputedStyle(dom.root).getPropertyValue('--gut')) || 0
    PL = gut
    PR = AW - gut
    waterBase = clamp(DECK_TOP * 0.055, 18, 38)
    travel = Math.max(60, DECK_TOP - waterBase)
    sizeCanvas(dom.bg, bgx)
    sizeCanvas(dom.water, wx)
    sizeCanvas(dom.fx, fx)
    // tâm đầu súng = điểm (50,44) trong viewBox 100×64
    const a = dom.arena.getBoundingClientRect()
    const t = dom.turret.getBoundingClientRect()
    gunScale = t.width / 100 || 1
    pivot = { x: t.left - a.left + 50 * gunScale, y: t.top - a.top + 44 * (t.height / 64) }
    level = level ? Math.min(level, DECK_TOP * 0.6) : waterTarget()
    buildScene()
    initRain()
    initWater()
  }

  // Mây chì (lát nối liền để trôi vòng) + hai lớp phố; vẽ một lần ra canvas phụ, mỗi khung chỉ dán lại
  function buildScene() {
    CLOUD_H = Math.round(clamp(DECK_TOP * 0.26, 90, 220))
    const cw = Math.max(640, Math.round(AW))
    cloudCv.width = Math.round(cw * DPR)
    cloudCv.height = Math.round(CLOUD_H * DPR)
    const c = ctx2d(cloudCv)
    c.setTransform(DPR, 0, 0, DPR, 0, 0)
    c.clearRect(0, 0, cw, CLOUD_H)
    const g = c.createLinearGradient(0, 0, 0, CLOUD_H)
    g.addColorStop(0, rgba(C.cloud1, 0.95))
    g.addColorStop(0.45, rgba(C.cloud1, 0.5))
    g.addColorStop(1, rgba(C.cloud1, 0))
    c.fillStyle = g
    c.fillRect(0, 0, cw, CLOUD_H)
    const r = seeded(7)
    const n = Math.round(cw / 34)
    for (let i = 0; i < n; i++) {
      const x = r() * cw
      const y = CLOUD_H * (0.12 + r() * 0.42)
      const rad = CLOUD_H * (0.22 + r() * 0.36)
      const col = i % 3 ? C.cloud1 : C.cloud2
      for (const xx of [x - cw, x, x + cw]) {
        if (xx + rad < 0 || xx - rad > cw) continue
        const rg = c.createRadialGradient(xx, y, 0, xx, y, rad)
        rg.addColorStop(0, rgba(col, 0.8))
        rg.addColorStop(0.6, rgba(col, 0.32))
        rg.addColorStop(1, rgba(col, 0))
        c.fillStyle = rg
        c.fillRect(xx - rad, y - rad, rad * 2, rad * 2)
      }
    }
    CITY_H = Math.round(clamp(DECK_TOP * 0.27, 80, 210))
    cityCv.width = Math.max(1, Math.round(AW * DPR))
    cityCv.height = Math.round(CITY_H * DPR)
    const k = ctx2d(cityCv)
    k.setTransform(DPR, 0, 0, DPR, 0, 0)
    k.clearRect(0, 0, AW, CITY_H)
    const q = seeded(11)
    let bx = -8
    let bw: number
    let bh: number
    k.fillStyle = C.cityFar
    while (bx < AW) {
      bw = 22 + q() * 40
      bh = CITY_H * (0.38 + q() * 0.58)
      k.fillRect(bx, CITY_H - bh, bw - 1, bh)
      if (q() < 0.22) k.fillRect(bx + bw / 2, CITY_H - bh - 6 - q() * 14, 1.4, 22)
      bx += bw + q() * 6
    }
    bx = -12
    while (bx < AW) {
      bw = 28 + q() * 52
      bh = CITY_H * (0.16 + q() * 0.44)
      k.globalAlpha = 1
      k.fillStyle = C.cityNear
      k.fillRect(bx, CITY_H - bh, bw, bh)
      k.fillStyle = C.win
      for (let wy = CITY_H - bh + 7; wy < CITY_H - 6; wy += 9)
        for (let wx2 = bx + 5; wx2 < bx + bw - 6; wx2 += 8)
          if (q() < C.winP) {
            k.globalAlpha = 0.35 + q() * 0.5
            k.fillRect(wx2, wy, 3, 4)
          }
      k.globalAlpha = 1
      bx += bw + 2 + q() * 10
    }
  }

  function initRain() {
    const total = Math.min(1100, Math.round((AW * DECK_TOP) / 2000))
    drops = RAIN.map((L) => {
      const a: Drop[] = []
      for (let i = 0; i < Math.round(total * L.f); i++)
        a.push({ x: Math.random() * AW, y: Math.random() * DECK_TOP, v: rnd(L.v[0], L.v[1]), len: rnd(L.len[0], L.len[1]), k: Math.random() })
      return a
    })
  }

  function initWater() {
    const n = Math.ceil(AW / WCOL) + 2
    wh = new Float32Array(n)
    wv = new Float32Array(n)
  }
  function surfaceY(x: number): number {
    const i = clamp(Math.round(x / WCOL), 0, wh.length - 1)
    return DECK_TOP - level + wh[i] + Math.sin(x * 0.016 + wt * 0.0017) * 2.2 + Math.sin(x * 0.043 - wt * 0.0026) * 1.1
  }
  function disturb(x: number, p: number, w: number) {
    const i = Math.round(x / WCOL)
    for (let j = -w; j <= w; j++) {
      const q = i + j
      if (q >= 0 && q < wv.length) wv[q] += p * (1 - Math.abs(j) / (w + 1))
    }
  }
  function updateWater(dt: number) {
    wt += dt
    const d = waterTarget() - level
    level += d * Math.min(1, dt / (flood ? 480 : 360))
    if (Math.abs(d) > 2 && !reduce) for (let i = 0; i < wv.length; i += 6) wv[i] += (Math.random() - 0.5) * 0.5 * Math.min(1, Math.abs(d) / 20)
    const steps = Math.max(1, Math.round(dt / 16))
    for (let s = 0; s < steps; s++) {
      for (let j = 0; j < wh.length; j++) {
        wv[j] += -0.02 * wh[j] - 0.035 * wv[j]
        wh[j] += wv[j]
      }
      for (let p = 0; p < 2; p++)
        for (let m = 1; m < wh.length; m++) {
          const dd = 0.2 * (wh[m] - wh[m - 1])
          wv[m - 1] += dd
          wv[m] -= dd
        }
    }
  }

  // ---------- súng ----------
  function muzzle(): Pt {
    const len = (G.len - recoil * 4) * gunScale
    return { x: pivot.x + Math.cos(aim) * len, y: pivot.y + Math.sin(aim) * len }
  }
  /** mép dưới giữa thẻ: đạn không đè lên chữ */
  const hitPt = (b: Box): Pt => ({ x: b.px + b.w / 2, y: b.py + b.h - 3 })
  const center = (b: Box): Pt => ({ x: b.px + b.w / 2, y: b.py + b.h / 2 })
  function emit(p: Part) {
    if (parts.length < 1400) parts.push(p)
  }
  // tia lửa nét toả đều quanh (x, y), xuất phát trên elip rx × ry (= mép thẻ)
  function sparks(x: number, y: number, n: number, rx: number, ry: number, sp: number[], len: number[], life: number, pal: string[]) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + (Math.random() - 0.5) * 0.5
      const s = sp[0] + Math.random() * (sp[1] - sp[0])
      parts.push({
        kind: 'line',
        x: x + Math.cos(a) * rx,
        y: y + Math.sin(a) * ry,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life,
        max: life,
        len: len[0] + Math.random() * (len[1] - len[0]),
        w: 2,
        color: pal[i % pal.length],
      })
    }
  }

  /** Đạn: mỗi phím đúng, bay tới thẻ id */
  function fire(id: number, ch: string) {
    const box = hooks.box(id)
    if (!box) return
    const p = hitPt(box)
    aim = clampAim(Math.atan2(p.y - pivot.y, p.x - pivot.x))
    recoil = 1
    const m = muzzle()
    const dist = Math.hypot(p.x - m.x, p.y - m.y)
    bullets.push({
      kind: ammoId,
      ch,
      id,
      x0: m.x,
      y0: m.y,
      x: m.x,
      y: m.y,
      x1: p.x,
      y1: p.y,
      t: 0,
      dur: ammoId === 'rocket' ? clamp(dist / 1.9, 170, 320) : ammoId === 'laser' ? 150 : clamp(dist / 2.4, 110, 220),
      trail: [],
      ang: aim,
      emit: 0,
      side: Math.random() < 0.5 ? -1 : 1,
      spin: Math.random() * TAU,
      hit: false,
    })
    flashes.push({ x: m.x, y: m.y, t: 0, max: 100, big: false })
  }
  function bulletTrail(b: Bullet) {
    if (b.kind === 'orb')
      emit({ kind: 'dot', x: b.x + rnd(-2, 2), y: b.y + rnd(-2, 2), vx: rnd(-30, 30), vy: rnd(-30, 30), life: 300, max: 300, size: rnd(1.2, 2.6), color: Math.random() < 0.4 ? C.lit : C.volt })
    else if (b.kind === 'rocket')
      emit({ kind: 'smoke', x: b.x - Math.cos(b.ang) * 11, y: b.y - Math.sin(b.ang) * 11, vx: rnd(-12, 12), vy: rnd(-12, 12), life: 520, max: 520, size: 2.2, grow: rnd(6, 10), a: 0.3, color: C.smoke })
    else if (b.kind === 'ice')
      emit({ kind: 'dot', x: b.x + rnd(-3, 3), y: b.y + rnd(-3, 3), vx: rnd(-20, 20), vy: rnd(-10, 20), life: 420, max: 420, size: rnd(1, 1.9), color: Math.random() < 0.5 ? C.ice : C.iceEdge, fall: 60 })
  }
  function bulletHit(b: Bullet) {
    const x = b.x1
    const y = b.y1
    if (b.kind === 'rocket') {
      glows.push({ x, y, r: 36, t: 0, max: 220, col: C.fire })
      sparks(x, y, 7, 3, 3, [120, 260], [5, 10], 260, [C.fire, C.fireCore, C.volt])
      for (let j = 0; j < 3; j++)
        emit({ kind: 'smoke', x: x + rnd(-6, 6), y: y + rnd(-4, 4), vx: rnd(-20, 20), vy: rnd(-40, -10), life: 600, max: 600, size: 3, grow: rnd(8, 14), a: 0.28, color: C.smoke })
    } else if (b.kind === 'ice') {
      for (let j = 0; j < 6; j++) {
        const a = Math.random() * TAU
        const s = rnd(60, 180)
        emit({ kind: 'crystal', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 520, max: 520, size: rnd(2, 3.6), rot: Math.random() * TAU, vr: rnd(-14, 14) })
      }
      sparks(x, y, 5, 2, 2, [80, 180], [4, 8], 220, [C.iceEdge, C.ice])
    } else if (b.kind === 'laser') {
      glows.push({ x, y, r: 28, t: 0, max: 200 })
      sparks(x, y, 6, 2, 2, [120, 260], [5, 10], 220, [C.volt, C.lit])
    } else if (b.kind === 'orb') {
      glows.push({ x, y, r: 24, t: 0, max: 180 })
      sparks(x, y, 8, 3, 3, [110, 240], [5, 10], 260, [C.volt, C.lit])
    } else sparks(x, y, 5, 2, 2, [90, 200], [4, 8], 240, [C.volt])
    if (hooks.box(b.id)) hooks.struck(b.id)
  }

  /** Đòn kết liễu theo súng: sét đánh ngay; plasma / băng / lửa là một viên lớn bay tới. onHit = lúc trúng. */
  function finish(id: number, onHit: () => void) {
    const box = hooks.box(id)
    if (!box) {
      onHit()
      return
    }
    const p = hitPt(box)
    aim = clampAim(Math.atan2(p.y - pivot.y, p.x - pivot.x))
    recoil = 1
    chargeHold = 1
    const m = muzzle()
    flashes.push({ x: m.x, y: m.y, t: 0, max: 180, big: true })
    sound.launch(gunId)
    if (gunId === 'rod' || gunId === 'tesla') {
      const tes = gunId === 'tesla'
      const b = makeBolt(m.x, m.y, p.x, p.y, tes ? 0.26 : 0.2, tes ? 1.6 : 1.4, tes ? 280 : 220, tes ? 3 : 2)
      b.id = id
      bolts.push(b)
      if (tes) chainArcs(id)
      later(onHit, 60)
      return
    }
    const dist = Math.hypot(p.x - m.x, p.y - m.y)
    projs.push({
      kind: gunId,
      id,
      x0: m.x,
      y0: m.y,
      x: m.x,
      y: m.y,
      x1: p.x,
      y1: p.y,
      t: 0,
      ang: aim,
      emit: 0,
      side: Math.random() < 0.5 ? -1 : 1,
      onHit,
      dur: gunId === 'plasma' ? clamp(dist / 1.5, 160, 280) : gunId === 'frost' ? clamp(dist / 2.6, 110, 200) : clamp(dist / 1.4, 220, 360),
    })
  }
  // Tesla: sét nhảy tiếp từ thẻ ra không trung — chỉ là hiệu ứng, không chạm từ khác
  function chainArcs(id: number) {
    later(() => {
      const box = hooks.box(id)
      if (!box) return
      const p = center(box)
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + (k - 1) * 1.15 + rnd(-0.3, 0.3)
        const L = rnd(90, 150)
        const x = p.x + Math.cos(a) * L
        const y = p.y + Math.sin(a) * L * 0.8
        bolts.push(makeBolt(p.x, p.y, x, y, 0.3, 0.8, 240, 1))
        const a2 = a + rnd(-0.8, 0.8)
        const L2 = rnd(40, 80)
        bolts.push(makeBolt(x, y, x + Math.cos(a2) * L2, y + Math.sin(a2) * L2, 0.35, 0.55, 200, 0))
      }
    }, 70)
  }
  function projTrail(pj: Proj) {
    const x = pj.x
    const y = pj.y
    const bx = Math.cos(pj.ang)
    const by = Math.sin(pj.ang)
    if (pj.kind === 'plasma')
      emit({ kind: 'dot', x: x - bx * 8 + rnd(-5, 5), y: y - by * 8 + rnd(-5, 5), vx: -bx * 60 + rnd(-40, 40), vy: -by * 60 + rnd(-40, 40), life: 380, max: 380, size: rnd(1.8, 3.6), color: Math.random() < 0.35 ? C.lit : C.volt })
    else if (pj.kind === 'frost')
      emit({ kind: 'dot', x: x - bx * 16 + rnd(-3, 3), y: y - by * 16 + rnd(-3, 3), vx: rnd(-25, 25), vy: rnd(-15, 25), life: 520, max: 520, size: rnd(1.1, 2.3), color: Math.random() < 0.5 ? C.ice : C.iceEdge, fall: 70 })
    else {
      emit({ kind: 'flame', x: x + rnd(-4, 4), y: y + rnd(-4, 4), vx: -bx * 40 + rnd(-20, 20), vy: -by * 40 + rnd(-20, 20), life: 380, max: 380, size: rnd(6, 10) })
      if (Math.random() < 0.35) emit({ kind: 'smoke', x, y, vx: rnd(-10, 10), vy: rnd(-20, 0), life: 700, max: 700, size: 3, grow: rnd(8, 14), a: 0.22, color: C.smoke })
    }
  }
  function projHit(pj: Proj) {
    if (pj.kind === 'frost') {
      // đóng băng một nhịp rồi mới vỡ
      if (hooks.box(pj.id)) hooks.freeze(pj.id)
      sound.freeze()
      rings.push({ kind: 'wave', x: pj.x1, y: pj.y1, r0: 6, r1: 46, t: 0, max: 260, w: 2.5, col: C.iceEdge })
      later(pj.onHit, 170)
    } else pj.onHit()
  }

  /**
   * Thẻ bị đánh tan (phần canvas): giọt nước bắn, quầng sáng, viền thẻ loang, tia lửa nét,
   * phần riêng của súng (vòng điện / sóng xung kích / tinh thể băng / tàn lửa + khói), rung, chớp, tiếng nổ.
   * Mảnh chữ và "+điểm" là DOM — RainStage lo.
   */
  function burst(t: Box) {
    const c = center(t)
    const water = C.dark ? C.wHi : C.wTop
    for (let i = 0; i < 20; i++) {
      const a = -Math.PI * (0.1 + Math.random() * 0.8)
      const sp = 160 + Math.random() * 280
      parts.push({ kind: 'drop', x: c.x + (Math.random() - 0.5) * t.w * 0.6, y: c.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 760, max: 760, size: 1.6 + Math.random() * 2.4, color: i % 3 ? water : C.volt })
    }
    glows.push({ x: c.x, y: c.y, r: Math.max(90, t.w * 1.1), t: 0, max: 340 })
    ripples.push({ x: t.px, y: t.py, w: t.w, h: t.h, t: 0, max: 420, grow: 30, lw: 2.8, a: 0.9 })
    ripples.push({ x: t.px, y: t.py, w: t.w, h: t.h, t: -80, max: 480, grow: 48, lw: 1.4, a: 0.35 })
    sparks(c.x, c.y, 18, t.w / 2 + 2, t.h / 2 + 2, [260, 520], [11, 22], 400, [C.volt, C.volt, C.lit])
    boomFx(c, t)
    if (!reduce) {
      shake = Math.max(shake, gunId === 'plasma' || gunId === 'fire' ? 0.85 : 0.6)
      flash = Math.max(flash, 0.05)
      flashX = c.x
    }
    sound.boom(gunId)
  }
  function boomFx(c: Pt, t: Box) {
    if (gunId === 'tesla') {
      rings.push({ kind: 'zap', x: c.x, y: c.y, r0: t.w * 0.35, r1: t.w * 0.75 + 70, t: 0, max: 380, w: 2.4 })
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * TAU
        arcs.push({ pts: zig(c.x, c.y, c.x + Math.cos(a) * rnd(40, 80), c.y + Math.sin(a) * rnd(30, 60), 0.45, 3), t: -i * 40, max: 140 })
      }
    } else if (gunId === 'plasma') {
      rings.push({ kind: 'wave', x: c.x, y: c.y, r0: 12, r1: Math.max(130, t.w * 1.3), t: 0, max: 520, w: 7 })
      rings.push({ kind: 'wave', x: c.x, y: c.y, r0: 8, r1: Math.max(80, t.w * 0.8), t: -90, max: 440, w: 3 })
      glows.push({ x: c.x, y: c.y, r: Math.max(130, t.w * 1.5), t: 0, max: 460 })
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * TAU
        const s = rnd(120, 380)
        parts.push({ kind: 'dot', x: c.x, y: c.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 520, max: 520, size: rnd(1.6, 3.4), color: i % 3 ? C.volt : C.lit })
      }
    } else if (gunId === 'frost') {
      rings.push({ kind: 'flake', x: c.x, y: c.y, r0: 10, r1: Math.max(70, t.w * 0.75), t: 0, max: 460, w: 2, rot: Math.random() * TAU })
      glows.push({ x: c.x, y: c.y, r: Math.max(90, t.w), t: 0, max: 360, col: C.iceEdge })
      for (let i = 0; i < 18; i++) {
        const a = Math.random() * TAU
        const s = rnd(120, 340)
        parts.push({
          kind: 'crystal',
          x: c.x + rnd(-t.w * 0.35, t.w * 0.35),
          y: c.y + rnd(-t.h * 0.3, t.h * 0.3),
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 120,
          life: 900,
          max: 900,
          size: rnd(3, 6.5),
          rot: Math.random() * TAU,
          vr: rnd(-12, 12),
        })
      }
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * TAU
        const s = rnd(30, 140)
        parts.push({ kind: 'dot', x: c.x, y: c.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 900, max: 900, size: rnd(1, 2.2), color: i % 2 ? C.ice : C.iceEdge, fall: 40 })
      }
    } else if (gunId === 'fire') {
      glows.push({ x: c.x, y: c.y, r: Math.max(130, t.w * 1.4), t: 0, max: 520, col: C.fire })
      rings.push({ kind: 'wave', x: c.x, y: c.y, r0: 10, r1: Math.max(110, t.w * 1.1), t: 0, max: 420, w: 5, col: C.fire })
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * TAU
        const s = rnd(60, 220)
        parts.push({ kind: 'flame', x: c.x + rnd(-10, 10), y: c.y + rnd(-6, 6), vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 560, max: 560, size: rnd(7, 13) })
      }
      for (let i = 0; i < 22; i++) {
        const a = -Math.PI * rnd(0.05, 0.95)
        const s = rnd(160, 420)
        parts.push({ kind: 'ember', x: c.x + rnd(-t.w * 0.3, t.w * 0.3), y: c.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1400, max: 1400, size: rnd(1.3, 2.6) })
      }
      for (let i = 0; i < 8; i++)
        parts.push({ kind: 'smoke', x: c.x + rnd(-t.w * 0.35, t.w * 0.35), y: c.y + rnd(-8, 8), vx: rnd(-30, 30), vy: rnd(-60, -20), life: 1100, max: 1100, size: rnd(6, 10), grow: rnd(14, 24), a: 0.32, color: C.smoke })
    }
  }
  // tàn lửa chạm nước: bốc hơi + gợn nhỏ
  function steam(x: number, y: number) {
    emit({ kind: 'smoke', x, y: y - 2, vx: rnd(-10, 10), vy: rnd(-40, -20), life: 600, max: 600, size: 2, grow: 8, a: 0.5, color: C.lit })
    if (wrips.length < 90) wrips.push({ x, t: 0, max: 380, r: 3 + Math.random() * 4, a: 0.6, dy: 0 })
  }
  // "hơi thở" của súng khi đứng yên (nhanh hơn khi đang nạp)
  function gunIdle(charging: boolean) {
    const mz = muzzle()
    const ca = Math.cos(aim)
    const sa = Math.sin(aim)
    const nx = -sa
    const ny = ca
    const sd = Math.random() < 0.5 ? -1 : 1
    if (gunId === 'tesla') {
      idleT = charging ? rnd(40, 110) : rnd(350, 900)
      const ex = mz.x + nx * sd * 15.5 * gunScale
      const ey = mz.y + ny * sd * 15.5 * gunScale
      const L = rnd(12, 26) * (charging ? 1.4 : 1)
      arcs.push({ pts: zig(ex, ey, ex + (nx * sd * 0.8 + ca * 0.5) * L, ey + (ny * sd * 0.8 + sa * 0.5) * L, 0.5, 3), t: 0, max: 110 })
    } else if (gunId === 'fire') {
      idleT = charging ? 40 : 90
      emit({ kind: 'flame', x: mz.x + rnd(-3, 3) * gunScale, y: mz.y + rnd(-1, 1), vx: ca * 20 + rnd(-10, 10), vy: sa * 20 - rnd(10, 30), life: 340, max: 340, size: rnd(2.5, 4.5) * (charging ? 1.4 : 1) })
    } else if (gunId === 'frost') {
      idleT = charging ? 60 : 150
      emit({ kind: 'dot', x: mz.x + rnd(-6, 6), y: mz.y + rnd(-6, 6), vx: rnd(-14, 14), vy: rnd(-6, 14), life: 900, max: 900, size: rnd(0.9, 1.8), color: Math.random() < 0.5 ? C.ice : C.iceEdge, fall: 18 })
    } else if (gunId === 'plasma') {
      idleT = charging ? 50 : 220
      emit({
        kind: 'dot',
        x: mz.x + nx * sd * 6.3 * gunScale,
        y: mz.y + ny * sd * 6.3 * gunScale,
        vx: ca * rnd(20, 60) + rnd(-15, 15),
        vy: sa * rnd(20, 60) + rnd(-15, 15),
        life: 360,
        max: 360,
        size: rnd(1.2, 2.4),
        color: Math.random() < 0.3 ? C.lit : C.volt,
      })
    } else idleT = 400
  }
  // sét nền: đánh từ mây xuống nóc nhà (lên cấp, hoặc thỉnh thoảng khi bão ≥ ×2)
  function skyStrike(big: boolean) {
    if (reduce) return
    const x = PL + (PR - PL) * (0.12 + Math.random() * 0.76)
    const y1 = DECK_TOP - waterBase - CITY_H * (0.35 + Math.random() * 0.35)
    skyBolts.push(makeBolt(x, CLOUD_H * 0.3, x + (Math.random() - 0.5) * 180, y1, 0.3, big ? 1.5 : 1, big ? 620 : 480, 3))
    flashX = x
    flash = Math.max(flash, big ? 0.26 : 0.1)
    if (!big) sound.rumble()
  }

  /** Từ rơi xuống nước: nước bắn (đỏ lẫn), sóng lan, rung. Trả về toạ độ mặt nước tại x. */
  function splash(x: number, w: number): number {
    const y = surfaceY(x)
    const water = C.dark ? C.wHi : C.wTop
    for (let i = 0; i < 24; i++) {
      const a = -Math.PI * (0.14 + Math.random() * 0.72)
      const s = 160 + Math.random() * 260
      parts.push({ kind: 'drop', x: x + (Math.random() - 0.5) * w * 0.6, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 820, max: 820, size: 1.6 + Math.random() * 2.6, color: i % 4 ? water : C.err })
    }
    disturb(x, 3.2, 4)
    wrips.push({ x, t: 0, max: 700, r: w * 0.55, a: 0.9, dy: 0 }, { x, t: -140, max: 800, r: w * 0.9, a: 0.5, dy: 0 })
    if (!reduce) shake = Math.max(shake, 0.8)
    sound.splash()
    return y
  }

  // ---------- cập nhật ----------
  const rainDensity = () => 0.22 + 0.78 * stormVis

  function update(inp: FrameInput) {
    const dt = inp.dt
    const s = dt / 1000
    const frozen = inp.frozen
    const fb = inp.focusId != null ? hooks.box(inp.focusId) : null
    let want = -Math.PI / 2
    if (fb) {
      const fp = hitPt(fb)
      want = clampAim(Math.atan2(fp.y - pivot.y, fp.x - pivot.x))
    }
    aim += (want - aim) * Math.min(1, dt / 70)
    recoil = Math.max(0, recoil - dt / 120)
    puff = Math.max(0, puff - dt / 380)
    shake = Math.max(0, shake - dt / 170)
    chargeHold = Math.max(0, chargeHold - dt / 320)
    flash = Math.max(0, flash - dt / 240)
    // đạn
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i]
      b.t += dt
      const bb = hooks.box(b.id)
      if (bb) {
        const p = hitPt(bb)
        b.x1 = p.x
        b.y1 = p.y
      }
      if (b.kind === 'laser') {
        // tia tức thì: trúng ngay khung đầu, còn lại chỉ mờ dần
        const mz = muzzle()
        b.x0 = mz.x
        b.y0 = mz.y
        b.x = b.x1
        b.y = b.y1
        if (!b.hit) {
          b.hit = true
          bulletHit(b)
        }
        if (b.t >= b.dur) bullets.splice(i, 1)
        continue
      }
      const u = Math.min(1, b.t / b.dur)
      const px = b.x
      const py = b.y
      if (b.kind === 'rocket') {
        // vòng cung (Bézier bậc 2, lệch ngang 30% quãng bay), tăng tốc dần
        const e = 0.35 * u + 0.65 * u * u
        const dx = b.x1 - b.x0
        const dy = b.y1 - b.y0
        const v = 1 - e
        const cx = (b.x0 + b.x1) / 2 - dy * 0.3 * b.side
        const cy = (b.y0 + b.y1) / 2 + dx * 0.3 * b.side
        b.x = v * v * b.x0 + 2 * v * e * cx + e * e * b.x1
        b.y = v * v * b.y0 + 2 * v * e * cy + e * e * b.y1
      } else {
        const e2 = easeOut(u)
        b.x = b.x0 + (b.x1 - b.x0) * e2
        b.y = b.y0 + (b.y1 - b.y0) * e2
      }
      if (b.x !== px || b.y !== py) b.ang = Math.atan2(b.y - py, b.x - px)
      b.trail.push({ x: px, y: py })
      if (b.trail.length > 7) b.trail.shift()
      b.emit -= dt
      while (b.emit <= 0) {
        b.emit += 14
        bulletTrail(b)
      }
      if (u >= 1) {
        bullets.splice(i, 1)
        bulletHit(b)
      }
    }
    // viên lớn của đòn kết liễu (plasma bay thẳng, mũi băng lao nhanh, cầu lửa bay vòng cung từ trên rơi xuống)
    for (let i = projs.length - 1; i >= 0; i--) {
      const pj = projs[i]
      pj.t += dt
      const pb = hooks.box(pj.id)
      if (pb) {
        const hq = hitPt(pb)
        pj.x1 = hq.x
        pj.y1 = hq.y
      }
      const u2 = Math.min(1, pj.t / pj.dur)
      const ox = pj.x
      const oy = pj.y
      if (pj.kind === 'fire') {
        const dd = Math.hypot(pj.x1 - pj.x0, pj.y1 - pj.y0)
        const w2 = 1 - u2
        const qx = (pj.x0 + pj.x1) / 2 + pj.side * dd * 0.22
        const qy = Math.max(16, Math.min(pj.y0, pj.y1) - dd * 0.32)
        pj.x = w2 * w2 * pj.x0 + 2 * w2 * u2 * qx + u2 * u2 * pj.x1
        pj.y = w2 * w2 * pj.y0 + 2 * w2 * u2 * qy + u2 * u2 * pj.y1
      } else {
        const e3 = pj.kind === 'plasma' ? 0.6 * u2 + 0.4 * u2 * u2 : easeOut(u2)
        pj.x = pj.x0 + (pj.x1 - pj.x0) * e3
        pj.y = pj.y0 + (pj.y1 - pj.y0) * e3
      }
      if (pj.x !== ox || pj.y !== oy) pj.ang = Math.atan2(pj.y - oy, pj.x - ox)
      pj.emit -= dt
      while (pj.emit <= 0) {
        pj.emit += 12
        projTrail(pj)
      }
      if (u2 >= 1) {
        projs.splice(i, 1)
        projHit(pj)
      }
    }
    for (const list of [bolts, skyBolts]) {
      for (let k = list.length - 1; k >= 0; k--) {
        const q = list[k]
        q.t += dt
        q.regen -= dt
        if (q.t >= q.max) {
          list.splice(k, 1)
          continue
        }
        if (q.regen <= 0 && q.t < q.max * 0.6) {
          q.regen = 45
          if (q.id != null) {
            const m = muzzle()
            q.x0 = m.x
            q.y0 = m.y
            const qb = hooks.box(q.id)
            if (qb) {
              const hp = hitPt(qb)
              q.x1 = hp.x
              q.y1 = hp.y
            }
          }
          shapeBolt(q)
        }
      }
    }
    // hạt: giọt nước / tinh thể / tàn lửa có trọng lực; khói + lửa bốc lên; còn lại trôi chậm dần
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i]
      q.life -= dt
      if (q.life <= 0) {
        parts.splice(i, 1)
        continue
      }
      if (q.kind === 'drop' || q.kind === 'crystal') q.vy += 900 * s
      else if (q.kind === 'ember') {
        q.vy += 520 * s
        q.vx *= 1 - 0.6 * s
      } else if (q.kind === 'smoke' || q.kind === 'flame') {
        q.vx *= 1 - 1.8 * s
        q.vy = q.vy * (1 - 1.8 * s) - 26 * s
      } else {
        q.vx *= 1 - 3 * s
        q.vy *= 1 - 3 * s
        if (q.fall) q.vy += q.fall * s
      }
      q.x += q.vx * s
      q.y += q.vy * s
      if (q.vr) q.rot = (q.rot ?? 0) + q.vr * s
      if (q.kind === 'ember' && q.vy > 0 && q.y >= surfaceY(q.x)) {
        parts.splice(i, 1)
        steam(q.x, surfaceY(q.x))
      }
    }
    for (const list of [ripples, glows, flashes, arcs, wrips, rings] as Timed[][]) {
      for (let k = list.length - 1; k >= 0; k--) {
        list[k].t += dt
        if (list[k].t >= list[k].max) list.splice(k, 1)
      }
    }
    // tia điện lách tách quanh đầu súng khi đang nạp
    if (!reduce && inp.charging) {
      crackT -= dt
      if (crackT <= 0) {
        crackT = 60 + Math.random() * 140 * (1.2 - chargeVis)
        const a0 = Math.random() * TAU
        const r0 = 13 * gunScale
        const a1 = a0 + (Math.random() - 0.5) * 1.2
        arcs.push({ pts: zig(pivot.x + Math.cos(a0) * r0, pivot.y + Math.sin(a0) * r0, pivot.x + Math.cos(a1) * r0 * 1.9, pivot.y + Math.sin(a1) * r0 * 1.9, 0.5, 3), t: 0, max: 90 })
      }
    }
    idleT -= dt
    if (!reduce && idleT <= 0 && (!frozen || inp.preview)) gunIdle(inp.charging)
    // sức bão (theo combo) + mưa nền
    if (!frozen) stormVis += (inp.storm - stormVis) * Math.min(1, dt / 900)
    danger += (inp.danger - danger) * Math.min(1, dt / 200)
    soundT -= dt
    if (soundT <= 0) {
      soundT = 200
      sound.rain(frozen ? 0 : 0.02 + 0.06 * stormVis)
    }
    if (inp.skyAuto && !frozen && inp.now > nextSky) {
      if (nextSky) skyStrike(false)
      nextSky = inp.now + 5000 + Math.random() * 5000
    }
    if (frozen) return
    // mưa
    skyT += dt
    wind = 0.14 + 0.05 * Math.sin(skyT / 3200) + 0.08 * stormVis
    if (reduce) return
    const floorY = DECK_TOP - level
    const dens = rainDensity()
    drops.forEach((arr, li) => {
      for (const d of arr) {
        d.y += d.v * s
        d.x += d.v * s * wind
        if (d.y > floorY) {
          if (li === 2 && d.k <= dens && Math.random() < 0.4 && wrips.length < 70)
            wrips.push({ x: d.x, t: 0, max: 380 + Math.random() * 200, r: 4 + Math.random() * 7, a: 0.55, dy: Math.random() * Math.min(level - 6, 40) })
          d.y = -Math.random() * 80
          d.x = Math.random() * (AW + 160) - 80 - wind * 200
        }
      }
    })
  }

  // ---------- vẽ ----------
  function drawBolt(ctx: CanvasRenderingContext2D, b: Bolt, a: number) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = C.volt
    ctx.globalAlpha = 0.22 * a
    ctx.lineWidth = 10 * b.w
    strokePts(ctx, b.pts)
    ctx.lineWidth = 5 * b.w
    b.br.forEach((p) => strokePts(ctx, p))
    ctx.globalAlpha = 0.9 * a
    ctx.lineWidth = 3 * b.w
    strokePts(ctx, b.pts)
    ctx.lineWidth = 1.5 * b.w
    b.br.forEach((p) => strokePts(ctx, p))
    ctx.strokeStyle = C.lit
    ctx.globalAlpha = a
    ctx.lineWidth = 1.2 * b.w
    strokePts(ctx, b.pts)
    ctx.globalAlpha = 1
  }
  function drawRain(li: number) {
    const L = RAIN[li]
    const arr = drops[li]
    const dens = rainDensity()
    bgx.strokeStyle = C.rain
    bgx.lineWidth = L.w
    bgx.lineCap = 'round'
    bgx.globalAlpha = L.a * C.rainA
    bgx.beginPath()
    for (const d of arr) {
      if (d.k > dens) continue
      bgx.moveTo(d.x - wind * d.len, d.y - d.len)
      bgx.lineTo(d.x, d.y)
    }
    bgx.stroke()
    bgx.globalAlpha = 1
  }
  function drawBg(inp: FrameInput) {
    bgx.clearRect(0, 0, AW, AH)
    const cw = cloudCv.width / DPR
    const off = (skyT * 0.008) % cw
    bgx.drawImage(cloudCv, -off, 0, cw, CLOUD_H)
    bgx.drawImage(cloudCv, cw - off, 0, cw, CLOUD_H)
    if (flash > 0.01 && !reduce) {
      const g = bgx.createRadialGradient(flashX, CLOUD_H * 0.4, 10, flashX, CLOUD_H * 0.4, 360)
      g.addColorStop(0, rgba(C.lit, Math.min(0.9, flash * 2.6)))
      g.addColorStop(1, rgba(C.lit, 0))
      bgx.fillStyle = g
      bgx.fillRect(0, 0, AW, CLOUD_H * 1.7)
    }
    drawRain(0)
    skyBolts.forEach((b) => {
      const u = b.t / b.max
      const a = u < 0.08 ? 1 : u < 0.16 ? 0.25 : u < 0.28 ? 0.95 : (1 - u) * 1.2
      drawBolt(bgx, b, clamp(a, 0, 1))
    })
    bgx.drawImage(cityCv, 0, DECK_TOP - waterBase - CITY_H + 6, AW, CITY_H)
    drawRain(1)
    drawRain(2)
    // tia ngắm tới từ đang khoá
    const lb = inp.lockId != null ? hooks.box(inp.lockId) : null
    if (lb) {
      const c = hitPt(lb)
      const m = muzzle()
      bgx.globalAlpha = 0.5
      bgx.strokeStyle = inp.lockDanger ? C.err : C.volt
      bgx.lineWidth = 1.5
      bgx.setLineDash([4, 6])
      bgx.beginPath()
      bgx.moveTo(m.x, m.y)
      bgx.lineTo(c.x, c.y)
      bgx.stroke()
      bgx.setLineDash([])
      bgx.globalAlpha = 1
    }
  }
  function drawWater(inp: FrameInput) {
    wx.clearRect(0, 0, AW, AH)
    const top = DECK_TOP - level
    if (danger > 0.01) {
      // vùng nguy hiểm: ửng đỏ ngay trên mặt nước, đậm dần theo từ thấp nhất
      const dg = wx.createLinearGradient(0, top - 150, 0, top)
      dg.addColorStop(0, rgba(C.err, 0))
      dg.addColorStop(1, rgba(C.err, 0.2 * danger))
      wx.fillStyle = dg
      wx.fillRect(0, top - 150, AW, 150)
    }
    wx.beginPath()
    wx.moveTo(0, DECK_TOP + 2)
    for (let x = 0; x <= AW + WCOL; x += WCOL) wx.lineTo(x, surfaceY(x))
    wx.lineTo(AW + WCOL, DECK_TOP + 2)
    wx.closePath()
    const g = wx.createLinearGradient(0, top - 6, 0, DECK_TOP)
    g.addColorStop(0, rgba(C.wTop, C.waterA))
    g.addColorStop(1, rgba(C.wDeep, C.waterB))
    wx.fillStyle = g
    wx.fill()
    // bóng phản chiếu của các từ sắp chạm nước
    const depth = clamp(DECK_TOP - top, 12, 90)
    for (const r of inp.reflections) {
      const gap = top - r.bottom
      if (gap > 260) continue
      const a = Math.min(1, 1 - gap / 260) * 0.42
      const col = r.tone === 'lock' ? C.volt : r.tone === 'danger' ? C.err : C.wHi
      const sy = surfaceY(r.cx)
      const rg = wx.createLinearGradient(0, sy, 0, sy + depth)
      rg.addColorStop(0, rgba(col, a))
      rg.addColorStop(1, rgba(col, 0))
      wx.fillStyle = rg
      wx.fillRect(r.cx - r.w * 0.34, sy, r.w * 0.68, depth)
    }
    wx.beginPath()
    for (let x = 0; x <= AW + WCOL; x += WCOL) {
      const y = surfaceY(x)
      if (x === 0) wx.moveTo(x, y)
      else wx.lineTo(x, y)
    }
    wx.lineWidth = 1.6
    wx.strokeStyle = C.wHi
    wx.globalAlpha = 0.75
    wx.stroke()
    if (danger > 0.01) {
      wx.strokeStyle = C.err
      wx.globalAlpha = danger * 0.85
      wx.lineWidth = 2
      wx.stroke()
    }
    wx.lineWidth = 1
    wx.strokeStyle = C.wHi
    for (const r of wrips) {
      if (r.t < 0) continue
      const u = r.t / r.max
      const rad = r.r * (0.3 + easeOut(u))
      wx.globalAlpha = (1 - u) * r.a
      wx.beginPath()
      wx.ellipse(r.x, surfaceY(r.x) + 3 + r.dy, rad, rad * 0.24, 0, 0, TAU)
      wx.stroke()
    }
    wx.globalAlpha = 1
  }
  function fxLine(x0: number, y0: number, x1: number, y1: number) {
    fx.beginPath()
    fx.moveTo(x0, y0)
    fx.lineTo(x1, y1)
    fx.stroke()
  }
  function drawRing(r: Ring) {
    if (r.t < 0) return
    const u = r.t / r.max
    const R = r.r0 + (r.r1 - r.r0) * easeOut(u)
    const col = r.col || C.volt
    if (r.kind === 'wave') {
      // sóng xung kích
      fx.globalAlpha = (1 - u) * 0.9
      fx.strokeStyle = col
      fx.lineWidth = r.w * (1 - u) + 0.6
      fx.beginPath()
      fx.arc(r.x, r.y, R, 0, TAU)
      fx.stroke()
      fx.globalAlpha = (1 - u) * 0.12
      fx.fillStyle = col
      fx.fill()
    } else if (r.kind === 'zap') {
      // vòng điện răng cưa
      fx.beginPath()
      for (let k = 0; k <= 30; k++) {
        const a = (k / 30) * TAU
        const rr = R * (1 + (Math.random() - 0.5) * 0.22)
        const x = r.x + Math.cos(a) * rr
        const y = r.y + Math.sin(a) * rr * 0.8
        if (k) fx.lineTo(x, y)
        else fx.moveTo(x, y)
      }
      fx.globalAlpha = 1 - u
      fx.strokeStyle = col
      fx.lineWidth = r.w * 2.2 * (1 - u) + 0.5
      fx.stroke()
      fx.strokeStyle = C.lit
      fx.lineWidth = 1
      fx.stroke()
    } else {
      // bông tuyết sáu cánh nở ra
      fx.globalAlpha = 1 - u
      fx.strokeStyle = C.iceEdge
      fx.lineWidth = r.w * (1 - u) + 0.6
      for (let k = 0; k < 6; k++) {
        const a2 = (k / 6) * TAU + (r.rot ?? 0)
        const cs = Math.cos(a2)
        const sn = Math.sin(a2)
        const bx = r.x + cs * R * 0.62
        const by = r.y + sn * R * 0.62
        const bl = R * 0.2
        fx.beginPath()
        fx.moveTo(r.x + cs * R * 0.25, r.y + sn * R * 0.25)
        fx.lineTo(r.x + cs * R, r.y + sn * R)
        fx.moveTo(bx, by)
        fx.lineTo(bx + Math.cos(a2 + 0.7) * bl, by + Math.sin(a2 + 0.7) * bl)
        fx.moveTo(bx, by)
        fx.lineTo(bx + Math.cos(a2 - 0.7) * bl, by + Math.sin(a2 - 0.7) * bl)
        fx.stroke()
      }
    }
  }
  function drawPart(p: Part) {
    const k = Math.max(0, p.life / p.max)
    const size = p.size ?? 1
    if (p.kind === 'line') {
      const v = Math.hypot(p.vx, p.vy) || 1
      const l = (p.len ?? 10) * (0.4 + 0.6 * k)
      fx.globalAlpha = k
      fx.strokeStyle = p.color ?? C.volt
      fx.lineWidth = (p.w ?? 2) * (0.5 + 0.5 * k)
      fxLine(p.x, p.y, p.x - (p.vx / v) * l, p.y - (p.vy / v) * l)
    } else if (p.kind === 'drop') {
      // giọt nước: elip kéo dài theo hướng bay
      fx.globalAlpha = k
      fx.fillStyle = p.color ?? C.wHi
      fx.beginPath()
      fx.ellipse(p.x, p.y, size, size * 1.7, Math.atan2(p.vy, p.vx) + Math.PI / 2, 0, TAU)
      fx.fill()
    } else if (p.kind === 'dot') {
      fx.globalAlpha = k
      fx.fillStyle = p.color ?? C.volt
      fx.beginPath()
      fx.arc(p.x, p.y, size * (0.4 + 0.6 * k), 0, TAU)
      fx.fill()
    } else if (p.kind === 'smoke') {
      fx.globalAlpha = (p.a ?? 0.3) * k
      fx.fillStyle = p.color ?? C.smoke
      fx.beginPath()
      fx.arc(p.x, p.y, size + (p.grow ?? 0) * (1 - k), 0, TAU)
      fx.fill()
    } else if (p.kind === 'flame') {
      // lõi vàng → cam → khói
      fx.globalAlpha = k > 0.3 ? Math.min(1, k * 1.3) : k * 1.2
      fx.fillStyle = k > 0.62 ? C.fireCore : k > 0.3 ? C.fire : C.smoke
      fx.beginPath()
      fx.arc(p.x, p.y, size * (0.35 + 0.65 * k), 0, TAU)
      fx.fill()
    } else if (p.kind === 'ember') {
      const ka = Math.min(1, k * 1.6)
      fx.globalAlpha = ka * 0.35
      fx.fillStyle = C.fire
      fx.beginPath()
      fx.arc(p.x, p.y, size * 2.6, 0, TAU)
      fx.fill()
      fx.globalAlpha = ka
      fx.fillStyle = C.fireCore
      fx.beginPath()
      fx.arc(p.x, p.y, size, 0, TAU)
      fx.fill()
    } else {
      fx.globalAlpha = Math.min(1, k * 1.5)
      fx.save()
      fx.translate(p.x, p.y)
      fx.rotate(p.rot ?? 0)
      fx.beginPath()
      fx.moveTo(0, -size)
      fx.lineTo(size * 0.55, size * 0.6)
      fx.lineTo(-size * 0.55, size * 0.6)
      fx.closePath()
      fx.fillStyle = C.ice
      fx.fill()
      fx.strokeStyle = C.iceEdge
      fx.lineWidth = 1
      fx.stroke()
      fx.restore()
    }
  }
  function drawBullet(b: Bullet) {
    const sc = Math.min(1, 0.55 + (b.t / b.dur) * 2.2)
    const n = b.trail.length
    if (b.kind === 'laser') {
      const a = Math.max(0, 1 - b.t / b.dur)
      fx.strokeStyle = C.volt
      fx.globalAlpha = 0.25 * a
      fx.lineWidth = 12 * BIG * (0.6 + 0.4 * a)
      fxLine(b.x0, b.y0, b.x, b.y)
      fx.globalAlpha = 0.9 * a
      fx.lineWidth = 4 * BIG * a + 1
      fxLine(b.x0, b.y0, b.x, b.y)
      fx.strokeStyle = C.lit
      fx.globalAlpha = a
      fx.lineWidth = 1.6 * BIG * a + 0.5
      fxLine(b.x0, b.y0, b.x, b.y)
      const lg = fx.createRadialGradient(b.x, b.y, 0, b.x, b.y, 11 * BIG)
      lg.addColorStop(0, rgba(C.lit, a))
      lg.addColorStop(0.4, rgba(C.volt, 0.7 * a))
      lg.addColorStop(1, rgba(C.volt, 0))
      fx.globalAlpha = 1
      fx.fillStyle = lg
      fx.beginPath()
      fx.arc(b.x, b.y, 11 * BIG, 0, TAU)
      fx.fill()
    } else if (b.kind === 'letter') {
      // chính chữ vừa gõ, trong viên sáng có vệt
      fx.strokeStyle = C.volt
      for (let i = 1; i < n; i++) {
        const k = i / n
        fx.globalAlpha = 0.5 * k
        fx.lineWidth = 4 * BIG * k
        fxLine(b.trail[i - 1].x, b.trail[i - 1].y, b.trail[i].x, b.trail[i].y)
      }
      if (n) {
        fx.globalAlpha = 0.55
        fx.lineWidth = 4 * BIG
        fxLine(b.trail[n - 1].x, b.trail[n - 1].y, b.x, b.y)
      }
      const w = 17 * BIG * sc
      const h = 19 * BIG * sc
      fx.globalAlpha = 0.35
      fx.fillStyle = C.volt
      rrect(fx, b.x - w / 2 - 4, b.y - h / 2 - 4, w + 8, h + 8, 8 * sc)
      fx.fill()
      fx.globalAlpha = 1
      rrect(fx, b.x - w / 2, b.y - h / 2, w, h, 6 * sc)
      fx.fill()
      fx.fillStyle = C.onVolt
      fx.font = `700 ${(12.5 * BIG * sc).toFixed(1)}px "Chakra Petch", "Space Grotesk", Inter, sans-serif`
      fx.textAlign = 'center'
      fx.textBaseline = 'middle'
      fx.fillText(b.ch, b.x, b.y + 0.5)
    } else if (b.kind === 'orb') {
      const r = 6.4 * BIG * sc
      const g = fx.createRadialGradient(b.x, b.y, 0, b.x, b.y, r * 2.8)
      g.addColorStop(0, rgba(C.lit, 1))
      g.addColorStop(0.22, rgba(C.volt, 1))
      g.addColorStop(0.42, rgba(C.volt, 0.4))
      g.addColorStop(1, rgba(C.volt, 0))
      fx.globalAlpha = 1
      fx.fillStyle = g
      fx.beginPath()
      fx.arc(b.x, b.y, r * 2.8, 0, TAU)
      fx.fill()
    } else if (b.kind === 'rocket') {
      const L = 15 * BIG
      const W = 5.4 * BIG
      const fl = L * (0.5 + Math.random() * 0.35)
      fx.save()
      fx.translate(b.x, b.y)
      fx.rotate(b.ang)
      fx.scale(sc, sc)
      fx.globalAlpha = 0.9
      fx.fillStyle = C.fire
      fx.beginPath()
      fx.moveTo(-L * 0.45, -W * 0.42)
      fx.lineTo(-L * 0.45 - fl, 0)
      fx.lineTo(-L * 0.45, W * 0.42)
      fx.closePath()
      fx.fill()
      fx.fillStyle = C.fireCore
      fx.beginPath()
      fx.moveTo(-L * 0.45, -W * 0.24)
      fx.lineTo(-L * 0.45 - fl * 0.55, 0)
      fx.lineTo(-L * 0.45, W * 0.24)
      fx.closePath()
      fx.fill()
      fx.globalAlpha = 1
      fx.fillStyle = C.metal
      fx.beginPath()
      fx.moveTo(-L * 0.45, -W * 0.5)
      fx.lineTo(-L * 0.62, -W * 1.05)
      fx.lineTo(-L * 0.22, -W * 0.5)
      fx.closePath()
      fx.fill()
      fx.beginPath()
      fx.moveTo(-L * 0.45, W * 0.5)
      fx.lineTo(-L * 0.62, W * 1.05)
      fx.lineTo(-L * 0.22, W * 0.5)
      fx.closePath()
      fx.fill()
      fx.fillStyle = C.body
      fx.strokeStyle = C.metal
      fx.lineWidth = 1.2
      fx.beginPath()
      fx.moveTo(-L * 0.45, -W / 2)
      fx.lineTo(L * 0.2, -W / 2)
      fx.quadraticCurveTo(L * 0.48, -W * 0.42, L * 0.55, 0)
      fx.quadraticCurveTo(L * 0.48, W * 0.42, L * 0.2, W / 2)
      fx.lineTo(-L * 0.45, W / 2)
      fx.closePath()
      fx.fill()
      fx.stroke()
      fx.fillStyle = C.volt
      fx.beginPath()
      fx.moveTo(L * 0.2, -W / 2)
      fx.quadraticCurveTo(L * 0.48, -W * 0.42, L * 0.55, 0)
      fx.quadraticCurveTo(L * 0.48, W * 0.42, L * 0.2, W / 2)
      fx.closePath()
      fx.fill()
      fx.restore()
    } else {
      // mảnh băng xoay tròn
      const L2 = 15 * BIG
      const W2 = 4.8 * BIG
      fx.save()
      fx.translate(b.x, b.y)
      fx.rotate(b.spin + b.t * 0.022)
      fx.scale(sc, sc)
      fx.globalAlpha = 0.35
      fx.fillStyle = C.iceEdge
      fx.beginPath()
      fx.ellipse(0, 0, L2 * 0.75, W2 * 1.1, 0, 0, TAU)
      fx.fill()
      fx.globalAlpha = 1
      fx.fillStyle = C.ice
      fx.strokeStyle = C.iceEdge
      fx.lineWidth = 1.3
      fx.beginPath()
      fx.moveTo(L2 * 0.62, 0)
      fx.lineTo(-L2 * 0.05, -W2 / 2)
      fx.lineTo(-L2 * 0.5, 0)
      fx.lineTo(-L2 * 0.05, W2 / 2)
      fx.closePath()
      fx.fill()
      fx.stroke()
      fx.strokeStyle = '#fff'
      fx.lineWidth = 1
      fxLine(-L2 * 0.05, -W2 * 0.18, L2 * 0.4, 0)
      fx.restore()
    }
    fx.globalAlpha = 1
  }
  function drawProj(pj: Proj) {
    const x = pj.x
    const y = pj.y
    if (pj.kind === 'plasma') {
      // quả cầu lớn: lõi trắng, quầng màu năng lượng, hai cung sáng xoay quanh
      const R = 10.5 * BIG
      const g = fx.createRadialGradient(x, y, 0, x, y, R * 3)
      g.addColorStop(0, rgba(C.lit, 1))
      g.addColorStop(0.2, rgba(C.lit, 0.95))
      g.addColorStop(0.34, rgba(C.volt, 0.95))
      g.addColorStop(0.6, rgba(C.volt, 0.3))
      g.addColorStop(1, rgba(C.volt, 0))
      fx.globalAlpha = 1
      fx.fillStyle = g
      fx.beginPath()
      fx.arc(x, y, R * 3, 0, TAU)
      fx.fill()
      const rot = pj.t * 0.02
      fx.strokeStyle = C.lit
      fx.lineWidth = 2
      fx.globalAlpha = 0.85
      fx.beginPath()
      fx.arc(x, y, R * 1.35, rot, rot + 1.5)
      fx.stroke()
      fx.beginPath()
      fx.arc(x, y, R * 1.35, rot + Math.PI, rot + Math.PI + 1.5)
      fx.stroke()
    } else if (pj.kind === 'frost') {
      // mũi tên băng dài
      const L = 24 * BIG
      const W = 7.5 * BIG
      fx.save()
      fx.translate(x, y)
      fx.rotate(pj.ang)
      fx.globalAlpha = 0.35
      fx.fillStyle = C.iceEdge
      fx.beginPath()
      fx.ellipse(-L * 0.1, 0, L * 0.8, W * 1.2, 0, 0, TAU)
      fx.fill()
      fx.globalAlpha = 1
      fx.fillStyle = C.ice
      fx.strokeStyle = C.iceEdge
      fx.lineWidth = 1.5
      fx.beginPath()
      fx.moveTo(L * 0.55, 0)
      fx.lineTo(L * 0.05, -W / 2)
      fx.lineTo(-L * 0.55, -W * 0.18)
      fx.lineTo(-L * 0.62, 0)
      fx.lineTo(-L * 0.55, W * 0.18)
      fx.lineTo(L * 0.05, W / 2)
      fx.closePath()
      fx.fill()
      fx.stroke()
      fx.strokeStyle = '#fff'
      fx.lineWidth = 1.2
      fxLine(-L * 0.4, 0, L * 0.45, 0)
      fx.restore()
    } else {
      // cầu lửa chập chờn
      const R2 = 9.5 * BIG * (0.92 + Math.random() * 0.16)
      const g = fx.createRadialGradient(x, y, 0, x, y, R2 * 2.6)
      g.addColorStop(0, rgba(C.lit, 1))
      g.addColorStop(0.18, rgba(C.fireCore, 1))
      g.addColorStop(0.42, rgba(C.fire, 0.9))
      g.addColorStop(0.7, rgba(C.fire, 0.25))
      g.addColorStop(1, rgba(C.fire, 0))
      fx.globalAlpha = 1
      fx.fillStyle = g
      fx.beginPath()
      fx.arc(x, y, R2 * 2.6, 0, TAU)
      fx.fill()
    }
    fx.globalAlpha = 1
  }
  function drawFx(inp: FrameInput) {
    fx.clearRect(0, 0, AW, AH)
    fx.lineCap = 'round'
    fx.lineJoin = 'round'
    for (const g of glows) {
      const u = g.t / g.max
      const rad = g.r * (0.6 + 0.6 * easeOut(u))
      const col = g.col || C.volt
      const rg = fx.createRadialGradient(g.x, g.y, 0, g.x, g.y, rad)
      rg.addColorStop(0, rgba(col, 0.5 * (1 - u)))
      rg.addColorStop(1, rgba(col, 0))
      fx.fillStyle = rg
      fx.fillRect(g.x - rad, g.y - rad, rad * 2, rad * 2)
    }
    for (const r of ripples) {
      if (r.t < 0) continue
      const u = r.t / r.max
      const g = easeOut(u) * r.grow
      fx.globalAlpha = (1 - u) * r.a
      fx.strokeStyle = C.volt
      fx.lineWidth = r.lw * (1 - u) + 0.5
      rrect(fx, r.x - g, r.y - g, r.w + 2 * g, r.h + 2 * g, 12 + g)
      fx.stroke()
    }
    rings.forEach(drawRing)
    parts.forEach(drawPart)
    fx.globalAlpha = 1
    // tia điện quanh đầu súng / vòng xuyến Tesla
    fx.strokeStyle = C.volt
    fx.lineWidth = 1.4
    for (const a of arcs) {
      if (a.t < 0) continue
      fx.globalAlpha = 1 - a.t / a.max
      strokePts(fx, a.pts)
    }
    fx.globalAlpha = 1
    bullets.forEach(drawBullet)
    projs.forEach(drawProj)
    bolts.forEach((b) => {
      const u = b.t / b.max
      drawBolt(fx, b, u < 0.45 ? 1 : ((1 - u) / 0.55) * (0.6 + 0.4 * Math.random()))
    })
    // chớp ở đầu nòng
    for (const f of flashes) {
      const u = f.t / f.max
      const R = (f.big ? 11 : 6.5) * gunScale * (1 - u * 0.5)
      const rg = fx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R)
      rg.addColorStop(0, rgba(C.lit, 1 - u))
      rg.addColorStop(0.4, rgba(C.volt, 0.8 * (1 - u)))
      rg.addColorStop(1, rgba(C.volt, 0))
      fx.fillStyle = rg
      fx.fillRect(f.x - R, f.y - R, R * 2, R * 2)
    }
    // gõ sai: khói đỏ nhỏ ở đầu nòng
    const m = muzzle()
    if (puff > 0) {
      fx.globalAlpha = puff * 0.5
      fx.fillStyle = C.err
      for (let i = 0; i < 3; i++) {
        fx.beginPath()
        fx.arc(m.x + (i - 1) * 8 * (1.4 - puff), m.y - (1 - puff) * 18 - i * 4, 4 + (1 - puff) * 7, 0, TAU)
        fx.fill()
      }
      fx.globalAlpha = 1
    }
    // nòng (SVG) xoay theo mục tiêu + giật lùi; vòng nạp theo tỉ lệ chữ đã gõ
    if (!barrel || !barrel.isConnected) {
      barrel = dom.turret.querySelector('.t-barrel')
      chargeEl = dom.turret.querySelector('.t-charge')
    }
    barrel?.setAttribute('transform', `rotate(${(((aim + Math.PI / 2) * 180) / Math.PI).toFixed(2)} 50 44) translate(0 ${(recoil * 4).toFixed(2)})`)
    const goal = Math.max(inp.charge, chargeHold)
    chargeVis += (goal - chargeVis) * 0.35
    if (chargeEl) {
      chargeEl.style.strokeDasharray = `${(chargeVis * 100).toFixed(1)} 100`
      chargeEl.style.opacity = chargeVis > 0.02 ? '1' : '0'
    }
    const chg = chargeVis.toFixed(2)
    if (chg !== lastChg) {
      lastChg = chg
      dom.gun.style.setProperty('--chg', chg)
    }
    dom.gun.classList.toggle('is-fire', chargeHold > 0 || chargeVis > 0.6)
    const o = shake > 0 && !reduce ? `translate(${((Math.random() - 0.5) * shake * 5).toFixed(1)}px,${((Math.random() - 0.5) * shake * 5).toFixed(1)}px)` : ''
    if (o !== lastShake) {
      lastShake = o
      for (const el of dom.shake) el.style.transform = o
    }
    dom.flash.style.opacity = reduce ? '0' : Math.min(0.32, flash * (C.dark ? 1 : 1.3)).toFixed(3)
  }

  return {
    measure,
    /** Đọc lại token màu (đổi Sáng/Tối, đổi súng) và vẽ lại mây + phố */
    refreshColors() {
      C = readColors()
      buildScene()
    },
    setGun(id: GunId) {
      gunId = id
      G = GUNS[id]
      barrel = null
      chargeEl = null
      lastChg = ''
    },
    setAmmo(id: AmmoId) {
      ammoId = id
    },
    setReduce(r: boolean) {
      reduce = r
      if (r) {
        shake = 0
        flash = 0
        skyBolts.length = 0
      }
    },
    frame(inp: FrameInput) {
      floorNow = inp.floor
      update(inp)
      if (!inp.frozen) updateWater(inp.dt)
      drawBg(inp)
      drawWater(inp)
      drawFx(inp)
    },
    fire,
    finish,
    burst,
    splash,
    skyStrike,
    /** Gõ sai: nòng xì khói đỏ */
    misfire() {
      puff = 1
    },
    /** Hết mạng: nước dâng ngập nửa sân */
    flood() {
      flood = true
      disturb(AW / 2, 2.5, 30)
      skyStrike(true)
    },
    surfaceY,
    /** Kích thước sân hiện tại (sau measure) */
    geo() {
      return { AW, AH, deckTop: DECK_TOP, PL, PR, travel, waterBase }
    },
    dispose() {
      timers.forEach((t) => window.clearTimeout(t))
      timers.clear()
    },
  }
}

export type StormScene = ReturnType<typeof createStormScene>

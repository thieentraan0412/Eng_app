// Mưa từ — lựa chọn và kỷ lục lưu theo TỪNG MÁY (localStorage). Bản cài, bản dev và
// web có localStorage riêng; lịch sử đồng bộ nằm ở bảng typing_sessions trên cloud.
import { asRainMode, type RainConfig, type RainEntry, type RainMode } from '../../services/wordRain'

// ---------- Tốc độ rơi và số mạng (người chơi chọn ở màn chọn bộ từ) ----------
export type RainSpeed = 'slow' | 'normal' | 'fast' | 'faster'

/** mult nhân vào tốc độ rơi và nhịp ra từ mới (1 = như mặc định của game) */
export const SPEEDS: { id: RainSpeed; label: string; mult: number }[] = [
  { id: 'slow', label: 'Chậm', mult: 0.7 },
  { id: 'normal', label: 'Vừa', mult: 1 },
  { id: 'fast', label: 'Nhanh', mult: 1.3 },
  { id: 'faster', label: 'Rất nhanh', mult: 1.6 },
]
export const LIVES_OPTIONS = [1, 3, 5, 10] as const

export const speedOf = (id: string | undefined) => SPEEDS.find((s) => s.id === id) ?? SPEEDS[1]

// ---------- Tăng tốc dần: lên cấp (từ rơi nhanh hơn, ra dày hơn) sau mỗi N từ gõ đúng ----------
export const RAMP_DEFAULT = 10
export const RAMP_MIN = 1
export const RAMP_MAX = 100

/** Số từ mỗi cấp hợp lệ (số nguyên RAMP_MIN–RAMP_MAX); không phải số = mặc định. */
export function clampRamp(n: unknown): number {
  const v = typeof n === 'number' ? Math.round(n) : NaN
  return Number.isFinite(v) ? Math.min(RAMP_MAX, Math.max(RAMP_MIN, v)) : RAMP_DEFAULT
}

/** Số từ mỗi cấp đưa vào engine (RainConfig.wordsPerLevel): 0 = tắt tăng tốc. */
export const rampWords = (s: Pick<RainSetupState, 'ramp' | 'rampEvery'>) => (s.ramp ? s.rampEvery : 0)

/** "tăng tốc mỗi 10 từ" / "không tăng tốc" (words = RainConfig.wordsPerLevel) */
export const rampLabel = (words: number) => (words > 0 ? `tăng tốc mỗi ${words} từ` : 'không tăng tốc')

/** Nguồn từ duy nhất là bộ thẻ Từ vựng (lượt "Ôn các từ bị lỡ" ghi là 'missed'). */
export interface RainSetupState {
  deckId: string
  mode: RainMode
  /** Kiểu "Nhìn nghĩa" và "Nghe": hiện sẵn chữ cái đầu trong mặt nạ chữ */
  firstLetter: boolean
  /** Kiểu "Nhìn chữ": hiện thêm nghĩa tiếng Việt dưới từ đang rơi */
  showMeaning: boolean
  /** Kiểu "Nghe": hiện nghĩa tiếng Việt dưới thẻ (gợi ý) — mặc định tắt để luyện nghe thuần */
  listenMeaning: boolean
  speed: RainSpeed
  lives: number
  /** Tăng tốc dần (bật / tắt) — tắt thì từ rơi đều một tốc độ suốt lượt */
  ramp: boolean
  /** Số từ gõ đúng để lên một cấp khi bật tăng tốc (RAMP_MIN–RAMP_MAX) */
  rampEvery: number
}

/** Mọi thứ cần để bắt đầu một lượt chơi. */
export interface RainLaunch {
  pool: RainEntry[]
  cfg: RainConfig
  kind: 'deck' | 'missed'
  sourceKey: string
  sourceLabel: string
  speed: RainSpeed
  /** Kỷ lục trước lượt này (máy + cloud), để biết có phá kỷ lục không */
  prevBest: number
  speak: boolean
  firstLetter: boolean
  /** Hiện nghĩa dưới thẻ đang rơi (kiểu Nhìn chữ: showMeaning; kiểu Nghe: listenMeaning) */
  showMeaning: boolean
}

const SETUP_KEY = 'wr_setup_v1'
const SPEAK_KEY = 'wr_speak'
const BEST_KEY = 'wr_best_v1'

export const DEFAULT_SETUP: RainSetupState = {
  deckId: '',
  mode: 'word',
  firstLetter: true,
  showMeaning: true,
  listenMeaning: false,
  speed: 'normal',
  lives: 5,
  ramp: true,
  rampEvery: RAMP_DEFAULT,
}

export function loadSetup(): RainSetupState {
  try {
    const raw = localStorage.getItem(SETUP_KEY)
    if (raw) {
      // Chỉ lấy các trường còn dùng (bản cũ còn lưu kind / folderId / level của nguồn đã bỏ)
      const s = JSON.parse(raw) as Partial<RainSetupState>
      return {
        deckId: typeof s.deckId === 'string' ? s.deckId : DEFAULT_SETUP.deckId,
        mode: asRainMode(s.mode),
        firstLetter: s.firstLetter !== false,
        showMeaning: s.showMeaning !== false,
        listenMeaning: s.listenMeaning === true,
        speed: speedOf(s.speed).id,
        lives: LIVES_OPTIONS.find((n) => n === s.lives) ?? DEFAULT_SETUP.lives,
        ramp: s.ramp !== false,
        rampEvery: clampRamp(s.rampEvery),
      }
    }
  } catch {
    /* localStorage bị chặn / dữ liệu hỏng -> dùng mặc định */
  }
  return DEFAULT_SETUP
}

export function saveSetup(s: RainSetupState): void {
  try {
    localStorage.setItem(SETUP_KEY, JSON.stringify(s))
  } catch {
    /* bỏ qua */
  }
}

export function loadSpeak(): boolean {
  try {
    return localStorage.getItem(SPEAK_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveSpeak(on: boolean): void {
  try {
    localStorage.setItem(SPEAK_KEY, on ? '1' : '0')
  } catch {
    /* bỏ qua */
  }
}

/**
 * Khoá kỷ lục: kiểu chơi + nguồn từ + tốc độ + số mạng + tăng tốc — kỷ lục ở mức dễ không đè mức khó.
 * Mức mặc định (Vừa, 5 mạng, tăng tốc mỗi 10 từ) giữ khoá cũ "word:deck:<id>" để kỷ lục có từ trước
 * vẫn còn; tăng tốc mặc định không thêm gì vào khoá. ramp = số từ mỗi cấp, 0 = không tăng tốc.
 */
export function bestKey(mode: RainMode, sourceKey: string, speed: string = 'normal', lives = 5, ramp = RAMP_DEFAULT): string {
  const base = `${mode}:${sourceKey}`
  if (ramp !== RAMP_DEFAULT) return `${base}:${speed}:${lives}:r${ramp}`
  return speed === 'normal' && lives === 5 ? base : `${base}:${speed}:${lives}`
}

export function loadBests(): Record<string, number> {
  try {
    const raw = localStorage.getItem(BEST_KEY)
    if (raw) return JSON.parse(raw) as Record<string, number>
  } catch {
    /* bỏ qua */
  }
  return {}
}

export function saveBest(k: string, score: number): void {
  try {
    const all = loadBests()
    if ((all[k] ?? 0) >= score) return
    all[k] = score
    localStorage.setItem(BEST_KEY, JSON.stringify(all))
  } catch {
    /* bỏ qua */
  }
}

/** Màn hẹp (điện thoại) -> ít làn hơn, từ rơi chậm hơn. */
export function isNarrowScreen(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches
}

/** Thiết bị cảm ứng là chính -> phải chạm nút để mở bàn phím ảo (iOS). */
export function isTouchFirst(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
}

export function fmtDuration(ms: number): string {
  const sec = Math.round(ms / 1000)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m ? `${m} phút ${s.toString().padStart(2, '0')} giây` : `${s} giây`
}

export function fmtScore(n: number): string {
  return n.toLocaleString('vi-VN')
}

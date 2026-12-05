// Tùy chọn của trang Ôn tập (dùng chung với Cài đặt › Ôn tập). Lưu theo từng máy (localStorage).
// Chiều học:
//  - 'en'     Anh → Việt: mặt trước hiện từ tiếng Anh
//  - 'vi'     Việt → Anh: mặt trước hiện nghĩa, gõ ra từ tiếng Anh
//  - 'listen' Nghe → Anh: mặt trước chỉ phát âm từ (không hiện chữ), nghe rồi gõ từ tiếng Anh
import { ttsSupported } from './tts'

export type ReviewDirection = 'en' | 'vi' | 'listen'

const DIR_KEY = 'fc_direction'
/** Khoá cũ (trước khi có chiều Nghe): '1' = Việt → Anh. Vẫn ghi để bản cũ đọc đúng 2 chiều kia. */
const OLD_KEY = 'fc_front_vi'

/** Các chiều dùng được trên máy này (không có giọng đọc thì không có chiều Nghe). */
export const REVIEW_DIRECTIONS: ReviewDirection[] = ttsSupported ? ['en', 'vi', 'listen'] : ['en', 'vi']

export const DIRECTION_LABEL: Record<ReviewDirection, string> = {
  en: 'Anh → Việt',
  vi: 'Việt → Anh',
  listen: 'Nghe → Anh',
}

export function loadDirection(): ReviewDirection {
  try {
    const d = localStorage.getItem(DIR_KEY)
    if (d === 'en' || d === 'vi' || d === 'listen') return REVIEW_DIRECTIONS.includes(d) ? d : 'en'
    return localStorage.getItem(OLD_KEY) === '1' ? 'vi' : 'en'
  } catch {
    return 'en'
  }
}

export function saveDirection(d: ReviewDirection): void {
  try {
    localStorage.setItem(DIR_KEY, d)
    localStorage.setItem(OLD_KEY, d === 'vi' ? '1' : '0')
  } catch {
    /* localStorage bị chặn -> chỉ đổi trong phiên này */
  }
}

/** Chiều kế tiếp khi bấm nút đổi chiều trong phiên ôn: Anh→Việt → Việt→Anh → Nghe → Anh→Việt… */
export function nextDirection(d: ReviewDirection): ReviewDirection {
  const i = REVIEW_DIRECTIONS.indexOf(d)
  return REVIEW_DIRECTIONS[(i + 1) % REVIEW_DIRECTIONS.length]
}

// Số lần đọc ở chiều Nghe → Anh (Cài đặt › Ôn tập và nút trong phiên ôn). Lưu theo từng máy.
//  - 'once'  đọc 1 lần khi thẻ hiện (bấm loa / Ctrl+Space để nghe lại)
//  - 'multi' đọc LISTEN_MULTI_TIMES lần liền khi thẻ hiện, nghỉ ngắn giữa các lượt
//  - 'until' đọc lặp lại đến khi gõ đúng (hoặc lật thẻ xem đáp án / sang thẻ khác)
export type ListenRepeat = 'once' | 'multi' | 'until'

export const LISTEN_REPEATS: ListenRepeat[] = ['once', 'multi', 'until']
export const LISTEN_MULTI_TIMES = 3

export const LISTEN_REPEAT_LABEL: Record<ListenRepeat, string> = {
  once: 'Đọc 1 lần',
  multi: `Đọc ${LISTEN_MULTI_TIMES} lần`,
  until: 'Đọc đến khi gõ đúng',
}

const REPEAT_KEY = 'fc_listen_repeat'

export function loadListenRepeat(): ListenRepeat {
  try {
    const r = localStorage.getItem(REPEAT_KEY)
    return r === 'multi' || r === 'until' ? r : 'once'
  } catch {
    return 'once'
  }
}

export function saveListenRepeat(r: ListenRepeat): void {
  try {
    localStorage.setItem(REPEAT_KEY, r)
  } catch {
    /* localStorage bị chặn -> chỉ đổi trong phiên này */
  }
}

/** Kiểu kế tiếp khi bấm nút trong phiên ôn: 1 lần → nhiều lần → đến khi gõ đúng → 1 lần… */
export function nextListenRepeat(r: ListenRepeat): ListenRepeat {
  return LISTEN_REPEATS[(LISTEN_REPEATS.indexOf(r) + 1) % LISTEN_REPEATS.length]
}

/**
 * Số lượt đọc liền nhau (Infinity = lặp đến khi gõ đúng).
 * onShow: lượt tự đọc khi thẻ vừa hiện. Bấm nghe lại ở kiểu "nhiều lần" chỉ đọc 1 lượt;
 * ở kiểu "đến khi gõ đúng" thì tiếp tục lặp.
 */
export function listenTimes(r: ListenRepeat, onShow: boolean): number {
  if (r === 'until') return Infinity
  return r === 'multi' && onShow ? LISTEN_MULTI_TIMES : 1
}

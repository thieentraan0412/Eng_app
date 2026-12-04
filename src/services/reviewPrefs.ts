// Chiều học của trang Ôn tập (dùng chung với Cài đặt › Ôn tập). Lưu theo từng máy (localStorage).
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

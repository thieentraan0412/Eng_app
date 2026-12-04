// Mưa từ — kiểu "Nghe": đọc to từng từ khi nó xuất hiện.
// Các từ được đọc LẦN LƯỢT (không lượt nào cắt ngang lượt khác) — speak() của services/tts
// luôn ngắt lượt đang đọc, nên ở đây tự giữ hàng chờ và chỉ đọc lượt kế khi lượt trước xong.
//  - add:    từ mới xuất hiện -> xếp cuối hàng
//  - replay: người chơi muốn nghe lại -> đọc ngay; lượt đang đọc dở (từ khác) được đọc lại sau đó
//  - drop:   từ đã bắn trúng / rơi xuống nước -> bỏ khỏi hàng, đang đọc thì dừng
//  - stop:   tạm dừng -> im; lượt đang đọc dở quay về đầu hàng để đọc lại khi chơi tiếp
//  - pump:   gọi mỗi khung hình; chỉ đọc khi canSpeak() (đang chơi)
import { applyEnglishVoice, ttsSupported } from '../../services/tts'

interface Say {
  id: number
  text: string
}

export interface Announcer {
  add(id: number, text: string): void
  replay(id: number, text: string): void
  drop(id: number): void
  stop(): void
  clear(): void
  pump(): void
  /** id của từ đang được đọc (để thẻ đó sáng loa); null = đang im */
  speakingId(): number | null
}

/** Chờ lượt đọc bắt đầu tối đa chừng này; quá thì coi như lỗi, bỏ qua để hàng không kẹt. */
const START_TIMEOUT_MS = 4000
/** Một số trình duyệt thỉnh thoảng không báo đọc xong -> tự giải phóng sau chừng này. */
const endTimeout = (text: string) => 2500 + 120 * text.length

export function createAnnouncer(opts: { canSpeak: () => boolean; alive: (id: number) => boolean; rate?: number }): Announcer {
  const rate = opts.rate ?? 0.9
  let queue: Say[] = []
  let cur: (Say & { u: SpeechSynthesisUtterance; started: boolean }) | null = null
  let timer = 0

  const synth = () => window.speechSynthesis

  // Lượt `u` kết thúc. requeue = bị ngắt từ bên ngoài (VD bấm loa ở "Vừa gặp") -> đọc lại sau.
  const finish = (u: SpeechSynthesisUtterance, requeue: boolean) => {
    if (!cur || cur.u !== u) return
    window.clearTimeout(timer)
    const done = cur
    cur = null
    if (requeue && opts.alive(done.id)) queue.unshift({ id: done.id, text: done.text })
    pump()
  }

  // Bỏ lượt đang đọc (không gọi finish: cur đã null nên sự kiện end / error về sau bị bỏ qua)
  const cutCurrent = (): Say | null => {
    if (!cur) return null
    const c = { id: cur.id, text: cur.text }
    window.clearTimeout(timer)
    cur = null
    synth().cancel()
    return c
  }

  function pump() {
    if (!ttsSupported || cur || !opts.canSpeak()) return
    let next: Say | undefined
    while ((next = queue.shift()) && !opts.alive(next.id)) {
      /* từ đã bị bắn / rơi -> bỏ */
    }
    if (!next) return
    const u = new SpeechSynthesisUtterance(next.text)
    applyEnglishVoice(u)
    u.rate = rate
    const entry = { ...next, u, started: false }
    cur = entry
    u.onstart = () => {
      if (cur !== entry) return
      entry.started = true
      window.clearTimeout(timer)
      timer = window.setTimeout(() => finish(u, false), endTimeout(entry.text))
    }
    u.onend = () => finish(u, false)
    u.onerror = (e) => finish(u, e.error === 'interrupted' || e.error === 'canceled')
    timer = window.setTimeout(() => finish(u, false), START_TIMEOUT_MS)
    synth().speak(u)
  }

  return {
    add(id, text) {
      if (!queue.some((q) => q.id === id)) queue.push({ id, text })
      pump()
    },
    replay(id, text) {
      queue = queue.filter((q) => q.id !== id)
      if (cur && cur.id === id) {
        // đang đọc đúng từ này: đã bắt đầu thì đọc lại từ đầu, chưa thì cứ để nó đọc
        if (!cur.started) return
        cutCurrent()
        queue.unshift({ id, text })
      } else {
        const was = cutCurrent()
        queue.unshift({ id, text })
        if (was) queue.splice(1, 0, was)
      }
      pump()
    },
    drop(id) {
      queue = queue.filter((q) => q.id !== id)
      if (cur && cur.id === id) {
        cutCurrent()
        pump()
      }
    },
    stop() {
      const was = cutCurrent()
      if (was) queue.unshift(was)
    },
    clear() {
      queue = []
      cutCurrent()
    },
    pump,
    speakingId: () => (cur && cur.started ? cur.id : null),
  }
}

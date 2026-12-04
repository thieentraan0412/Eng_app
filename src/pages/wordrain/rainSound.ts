// Mưa từ — âm thanh tự tổng hợp bằng Web Audio (không dùng file).
// Mỗi chữ đúng là một nốt ngũ cung đi lên (gõ một từ = một đoạn arpeggio), âm sắc theo kiểu đạn;
// đòn kết liễu có tiếng phóng + tiếng nổ theo súng; nước bắn khi lỡ; mưa nền theo sức bão.
// AudioContext chỉ tạo sau thao tác đầu tiên của người chơi (init()) theo luật tự phát của trình duyệt.
import type { AmmoId, GunId } from './arsenal'

type Wave = OscillatorType

const VOL = 0.55
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28]
const note = (i: number) => 392 * Math.pow(2, SCALE[Math.min(Math.max(0, i), SCALE.length - 1)] / 12)

export function createRainSound(initialOn: boolean) {
  let on = initialOn
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let rainG: GainNode | null = null
  let rainSrc: AudioBufferSourceNode | null = null
  let buf: AudioBuffer | null = null
  let lastRain = -1

  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') void ctx.resume()
      return
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    try {
      ctx = new AC()
    } catch {
      return
    }
    master = ctx.createGain()
    master.gain.value = on ? VOL : 0
    master.connect(ctx.destination)
    const len = ctx.sampleRate * 2
    buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
    // mưa nền: nhiễu trắng qua lọc dải, âm lượng theo sức bão
    const src = ctx.createBufferSource()
    const hp = ctx.createBiquadFilter()
    const lp = ctx.createBiquadFilter()
    src.buffer = buf
    src.loop = true
    hp.type = 'highpass'
    hp.frequency.value = 500
    lp.type = 'lowpass'
    lp.frequency.value = 5200
    rainG = ctx.createGain()
    rainG.gain.value = 0
    src.connect(hp)
    hp.connect(lp)
    lp.connect(rainG)
    rainG.connect(master)
    src.start()
    rainSrc = src
  }

  const live = () => !!ctx && on && ctx.state === 'running'

  function env(g: GainNode, t0: number, peak: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  }

  function tone(type: Wave, f0: number, f1: number, dur: number, vol: number, delay = 0) {
    if (!live() || !ctx || !master) return
    const t0 = ctx.currentTime + delay
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(f0, t0)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur)
    env(g, t0, vol, dur)
    o.connect(g)
    g.connect(master)
    o.start(t0)
    o.stop(t0 + dur + 0.03)
  }

  function noise(dur: number, vol: number, type: BiquadFilterType, f0: number, f1: number, delay = 0, q = 0.8) {
    if (!live() || !ctx || !master || !buf) return
    const t0 = ctx.currentTime + delay
    const s = ctx.createBufferSource()
    const f = ctx.createBiquadFilter()
    const g = ctx.createGain()
    s.buffer = buf
    f.type = type
    f.Q.value = q
    f.frequency.setValueAtTime(f0, t0)
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur)
    env(g, t0, vol, dur)
    s.connect(f)
    f.connect(g)
    g.connect(master)
    s.start(t0, Math.random() * 1.4)
    s.stop(t0 + dur + 0.03)
  }

  function crack() {
    noise(0.07, 0.3, 'highpass', 2600, 2600)
    noise(0.55, 0.26, 'lowpass', 1800, 110)
    tone('sine', 110, 42, 0.38, 0.22)
  }

  return {
    init,
    isOn: () => on,
    setOn(v: boolean) {
      on = v
      if (v) init()
      if (ctx && master) master.gain.setTargetAtTime(on ? VOL : 0, ctx.currentTime, 0.05)
    },
    /** Âm lượng mưa nền (0 … ~0,08) */
    rain(v: number) {
      if (!rainG || !ctx) return
      v = Math.round(v * 200) / 200
      if (v === lastRain) return
      lastRain = v
      rainG.gain.setTargetAtTime(v, ctx.currentTime, 0.5)
    },
    /** Chữ đúng thứ i của từ: nốt ngũ cung giữ nguyên, âm sắc theo kiểu đạn */
    key(i: number, kind: AmmoId) {
      const f = note(i)
      if (kind === 'orb') {
        tone('sine', f, f * 1.5, 0.11, 0.2)
        tone('triangle', f * 2, f * 2, 0.04, 0.03)
      } else if (kind === 'rocket') {
        tone('triangle', f, f, 0.08, 0.12)
        noise(0.18, 0.09, 'bandpass', 700, 2600, 0, 1.6)
      } else if (kind === 'laser') {
        tone('square', f * 4, f * 1.5, 0.08, 0.035)
        tone('triangle', f, f, 0.07, 0.12)
      } else if (kind === 'ice') {
        tone('sine', f * 2, f * 2, 0.16, 0.09)
        tone('triangle', f, f, 0.05, 0.08)
        noise(0.05, 0.04, 'highpass', 5000, 5000)
      } else {
        tone('triangle', f, f, 0.09, 0.16)
        tone('square', f * 2, f * 2.02, 0.035, 0.025)
      }
    },
    bad() {
      tone('sawtooth', 150, 82, 0.14, 0.08)
      noise(0.06, 0.05, 'lowpass', 900, 400)
    },
    /** Đòn kết liễu: tiếng phóng lúc bắn */
    launch(g: GunId) {
      if (g === 'tesla') {
        tone('sawtooth', 60, 120, 0.22, 0.06)
        noise(0.2, 0.08, 'bandpass', 3000, 1500, 0, 3)
      } else if (g === 'plasma') {
        tone('sawtooth', 180, 900, 0.18, 0.04)
        tone('sine', 520, 1400, 0.18, 0.09)
      } else if (g === 'frost') {
        noise(0.14, 0.1, 'highpass', 3500, 7000)
        tone('sine', 1760, 2637, 0.12, 0.05)
      } else if (g === 'fire') {
        noise(0.34, 0.22, 'bandpass', 260, 1300, 0, 1.1)
        tone('sine', 140, 90, 0.25, 0.1)
      }
    },
    /** Đòn kết liễu: tiếng nổ lúc trúng */
    boom(g: GunId) {
      if (g === 'tesla') {
        crack()
        for (let k = 0; k < 4; k++) tone('sawtooth', 90 + Math.random() * 120, 60, 0.05, 0.05, 0.04 + k * 0.05)
      } else if (g === 'plasma') {
        noise(0.7, 0.32, 'lowpass', 1500, 70)
        tone('sine', 150, 32, 0.55, 0.3)
        tone('triangle', 1200, 240, 0.25, 0.05)
      } else if (g === 'frost') {
        noise(0.16, 0.22, 'highpass', 4200, 2400)
        noise(0.4, 0.08, 'bandpass', 3200, 1200, 0.05, 2)
        ;[2637, 3136, 3520, 4186, 2794].forEach((f, k) => tone('sine', f, f * 0.98, 0.22, 0.05, 0.02 + k * 0.035 + Math.random() * 0.02))
      } else if (g === 'fire') {
        noise(0.85, 0.36, 'lowpass', 1100, 55)
        tone('sine', 95, 30, 0.65, 0.32)
        noise(0.6, 0.07, 'bandpass', 2600, 900, 0.18, 1.5)
      } else crack()
    },
    freeze() {
      noise(0.16, 0.14, 'bandpass', 5200, 2600, 0, 2.5)
      tone('sine', 3136, 3520, 0.12, 0.04)
    },
    equip() {
      tone('square', 196, 294, 0.06, 0.04)
      tone('triangle', 784, 784, 0.12, 0.07, 0.05)
      noise(0.05, 0.08, 'highpass', 3000, 3000)
    },
    rumble() {
      noise(1.5, 0.2, 'lowpass', 520, 60, 0.25)
    },
    combo() {
      ;[0, 4, 7, 12].forEach((s, k) => {
        const f = 523 * Math.pow(2, s / 12)
        tone('triangle', f, f, 0.16, 0.1, k * 0.055)
      })
    },
    splash() {
      noise(0.5, 0.28, 'bandpass', 1600, 260, 0, 1.2)
      tone('sine', 300, 70, 0.32, 0.2)
    },
    level() {
      ;[0, 7, 12, 19].forEach((s, k) => {
        const f = 392 * Math.pow(2, s / 12)
        tone('triangle', f, f, 0.22, 0.11, k * 0.07)
      })
      noise(1.7, 0.34, 'lowpass', 900, 70, 0.18)
      tone('sine', 70, 32, 1.2, 0.26, 0.18)
    },
    tick() {
      tone('square', 660, 660, 0.06, 0.045)
    },
    go() {
      tone('square', 988, 988, 0.14, 0.05)
      tone('triangle', 494, 494, 0.22, 0.08)
    },
    over() {
      ;[392, 330, 262, 196].forEach((f, k) => tone('triangle', f, f * 0.97, 0.3, 0.11, k * 0.16))
      noise(1.4, 0.2, 'lowpass', 700, 90, 0.1)
    },
    /** Rời màn chơi: tắt mưa nền và đóng AudioContext */
    dispose() {
      try {
        rainSrc?.stop()
      } catch {
        /* đã dừng */
      }
      void ctx?.close().catch(() => undefined)
      ctx = null
      master = null
      rainG = null
      rainSrc = null
    },
  }
}

export type RainSound = ReturnType<typeof createRainSound>

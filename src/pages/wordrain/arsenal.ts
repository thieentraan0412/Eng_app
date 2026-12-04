// Mưa từ — Kho vũ khí: 5 súng + 5 kiểu đạn. Chỉ đổi hình và hiệu ứng, không đổi điểm.
// Súng vẽ bằng SVG trong viewBox 100×64, tâm xoay (50,44): bệ + nòng (.t-barrel, xoay theo mục tiêu)
// + đầu súng có VÒNG NẠP (.t-charge) đầy dần theo số chữ đã gõ. Màu năng lượng của mỗi súng nằm
// trong CSS ([data-gun=…] đổi --volt), nên đổi súng là đổi màu cả màn.
// Lựa chọn (súng, đạn, hiệu ứng, âm thanh) lưu theo TỪNG MÁY như các lựa chọn khác của Mưa từ.

export type GunId = 'rod' | 'tesla' | 'plasma' | 'frost' | 'fire'
export type AmmoId = 'letter' | 'orb' | 'rocket' | 'laser' | 'ice'
export type FxPref = 'full' | 'calm'

export const GUN_IDS: GunId[] = ['rod', 'tesla', 'plasma', 'frost', 'fire']
export const AMMO_IDS: AmmoId[] = ['letter', 'orb', 'rocket', 'laser', 'ice']

const MOUNT =
  '<path class="t-mount" d="M8 66C23 66 25 52 37 52H63C75 52 77 66 92 66Z"/>' +
  '<path class="t-mount-edge" d="M8 65.2C23 65.2 25 52 37 52H63C75 52 77 65.2 92 65.2"/>'

const chargeRing = (r: number) =>
  `<circle class="t-track" cx="50" cy="44" r="${r}"/><circle class="t-charge" cx="50" cy="44" r="${r}" pathLength="100" transform="rotate(-90 50 44)"/>`

function rivets(r: number, n: number): string {
  let s = ''
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2
    s += `<circle class="t-rivet" cx="${(50 + Math.cos(a) * r).toFixed(2)}" cy="${(44 + Math.sin(a) * r).toFixed(2)}" r=".95"/>`
  }
  return s
}

export interface GunDef {
  name: string
  /** Tâm xoay → đầu nòng (đơn vị viewBox): nơi đạn bay ra */
  len: number
  /** Mô tả đòn kết liễu (sau tên súng, trong Kho vũ khí) */
  cap: string
  barrel: string
  head: string
}

export const GUNS: Record<GunId, GunDef> = {
  rod: {
    name: 'Cột thu lôi',
    len: 34,
    cap: 'tia sét phân nhánh từ quả cầu đầu cột đánh tan từ.',
    barrel:
      '<path class="t-rod" d="M47.2 44 48 12.5H52L52.8 44Z"/><rect class="t-ins" x="42.5" y="22" width="15" height="3.6" rx="1.8"/>' +
      '<rect class="t-ins" x="43.8" y="29.5" width="12.4" height="3.6" rx="1.8"/><circle class="t-tip" cx="50" cy="10" r="4.2"/>',
    head: '<circle class="t-head" cx="50" cy="44" r="13"/>' + chargeRing(8.6) + '<circle class="t-core" cx="50" cy="44" r="3.2"/>',
  },
  tesla: {
    name: 'Cuộn Tesla',
    len: 32,
    cap: 'sét lan dây chuyền từ vòng xuyến, nổ kèm một vòng điện toả ra quanh thẻ.',
    barrel:
      '<path class="t-body" d="M44 44 45 19h10l1 25z"/><path class="t-coil" d="M45 22.5h10M44.9 25.5h10.2M44.8 28.5h10.4M44.6 31.5h10.8M44.5 34.5h11M44.4 37.5h11.2M44.2 40.5h11.6"/>' +
      '<rect class="t-body" x="46.6" y="14.5" width="6.8" height="5" rx="1"/><ellipse class="t-body" cx="50" cy="12" rx="15.5" ry="5.4"/><ellipse class="t-glow" cx="50" cy="11.2" rx="10.5" ry="1.7"/>' +
      '<circle class="t-tip" cx="50" cy="4.6" r="2.4"/><path class="t-line" d="M50 6.6v.6"/>',
    head: '<circle class="t-head" cx="50" cy="44" r="12.5"/>' + chargeRing(8.2) + '<circle class="t-core" cx="50" cy="44" r="3"/>',
  },
  plasma: {
    name: 'Pháo plasma',
    len: 32,
    cap: 'nòng đôi bắn một quả cầu plasma lớn, nổ tung kèm sóng xung kích.',
    barrel:
      '<path class="t-body" d="M39.5 42 40.5 13h7.5l.5 29zM51.5 42l.5-29h7.5l1 29z"/><rect class="t-body" x="38.5" y="9.5" width="10.5" height="5" rx="1.6"/><rect class="t-body" x="51" y="9.5" width="10.5" height="5" rx="1.6"/>' +
      '<rect class="t-glow" x="40.6" y="10.7" width="6.3" height="2.4" rx="1.2"/><rect class="t-glow" x="53.1" y="10.7" width="6.3" height="2.4" rx="1.2"/>' +
      '<rect class="t-body" x="44" y="18.5" width="12" height="19.5" rx="3.5"/><rect class="t-glow" x="46.3" y="21" width="7.4" height="14.5" rx="2.4"/>',
    head: '<path class="t-head" d="M44 31h12l8 8v10l-8 8H44l-8-8V39z"/>' + chargeRing(8.2) + '<circle class="t-core" cx="50" cy="44" r="3"/>',
  },
  frost: {
    name: 'Nỏ băng',
    len: 34,
    cap: 'mũi tên băng đóng băng thẻ một nhịp, rồi thẻ vỡ vụn thành tinh thể.',
    barrel:
      '<path class="t-body" d="M47.4 44 48 14h4l.6 30z"/><path class="t-limb" d="M26.5 33.5C32.5 22.5 42 19.5 50 19.5S67.5 22.5 73.5 33.5"/><path class="t-string" d="M27 33 50 38 73 33"/>' +
      '<path class="t-ice" d="M24 37.5 26 30 30.2 34Z"/><path class="t-ice" d="M76 37.5 74 30 69.8 34Z"/><path class="t-ice" d="M50 2 54.4 10.4 50 16.8 45.6 10.4Z"/><path class="t-glow" d="M50 5.6 52 10.4 50 13.6 48 10.4Z"/>',
    head:
      '<circle class="t-head" cx="50" cy="44" r="12.5"/>' + chargeRing(8.2) + '<path class="t-flake" d="M50 40.4v7.2M46.9 42.2l6.2 3.6M46.9 45.8l6.2-3.6"/>',
  },
  fire: {
    name: 'Pháo hoả',
    len: 34,
    cap: 'cầu lửa bay vòng cung rồi nổ tung; tàn lửa rơi xuống nước bốc hơi.',
    barrel:
      '<path class="t-body" d="M41.5 44 43.5 15h13l2 29z"/><rect class="t-band" x="41.4" y="32.5" width="17.2" height="4.2" rx="1.6"/><rect class="t-band" x="42.5" y="22.5" width="15" height="3.8" rx="1.5"/>' +
      '<path class="t-body" d="M40.5 15.8 42 9h16l1.5 6.8z"/><ellipse class="t-glow" cx="50" cy="9.6" rx="7" ry="1.9"/>',
    head: '<circle class="t-head" cx="50" cy="44" r="13.5"/>' + rivets(11.2, 8) + chargeRing(7.4) + '<circle class="t-core" cx="50" cy="44" r="3"/>',
  },
}

export interface AmmoDef {
  name: string
  cap: string
  /** Hình ở thẻ chọn (viewBox 48×32), tô bằng màu năng lượng của súng đang dùng */
  art: string
}

export const AMMO: Record<AmmoId, AmmoDef> = {
  letter: {
    name: 'Chữ cái',
    cap: 'mỗi phím bắn ra chính chữ vừa gõ.',
    art: '<path class="a-trail" d="M7 29 19 18"/><rect class="a-fill" x="17" y="5" width="19" height="21" rx="5"/><text class="a-txt" x="26.5" y="20">a</text>',
  },
  orb: {
    name: 'Cầu năng lượng',
    cap: 'quả cầu sáng có đuôi lấp lánh, nổ tia nhỏ khi trúng.',
    art:
      '<circle class="a-fill" cx="8" cy="27" r="1" opacity=".4"/><circle class="a-fill" cx="13.5" cy="23.5" r="1.4" opacity=".6"/><circle class="a-fill" cx="19.5" cy="19.5" r="1.8" opacity=".8"/>' +
      '<circle class="a-halo" cx="30" cy="12.5" r="10.5"/><circle class="a-fill" cx="30" cy="12.5" r="6.2"/><circle class="a-core" cx="28.4" cy="10.9" r="2.4"/>',
  },
  rocket: {
    name: 'Tên lửa mini',
    cap: 'bay vòng cung, để lại vệt khói, nổ nhỏ khi trúng.',
    art:
      '<g transform="rotate(-36 24 16)"><circle class="a-smoke" cx="3.5" cy="16" r="3.6"/><circle class="a-smoke" cx="9.5" cy="16" r="2.6"/><path class="a-flame" d="M12.5 16 17.5 12.8v6.4z"/>' +
      '<path class="a-fin" d="M17.5 13 14.5 8.6h4.2l3.2 4.4zM17.5 19l-3 4.4h4.2l3.2-4.4z"/><path class="a-body" d="M17 12.8h14.5l6.5 3.2-6.5 3.2H17z"/><path class="a-glow" d="M31.5 13.4 37 16l-5.5 2.6z"/></g>',
  },
  laser: {
    name: 'Tia laser',
    cap: 'trúng ngay lập tức, để lại vết cháy sáng trên thẻ.',
    art:
      '<path class="a-beam-g" d="M6 28 40 6"/><path class="a-beam" d="M6 28 40 6"/><path class="a-beam-c" d="M6 28 40 6"/><circle class="a-halo" cx="40" cy="6" r="5.5"/><circle class="a-core" cx="40" cy="6" r="1.8"/>',
  },
  ice: {
    name: 'Mảnh băng',
    cap: 'mũi băng xoay tròn khi bay, vỡ thành bụi tuyết khi trúng.',
    art:
      '<g transform="rotate(-36 24 16)"><circle class="a-snow" cx="6" cy="13.5" r="1.3"/><circle class="a-snow" cx="10.5" cy="19.5" r="1"/><circle class="a-snow" cx="3" cy="18.5" r=".8"/>' +
      '<path class="a-ice" d="M13 16 22 11 41 16 22 21Z"/><path class="a-ice-hi" d="M22 13.4 34.5 16"/></g>',
  },
}

/** Hình súng thu nhỏ (thẻ chọn, ô Trang bị): cắt sát thân súng cho to, rõ */
export const THUMB_VB = '18 0 64 58'

/** Nội dung SVG của súng. thumb: nòng nghiêng nhẹ cho ảnh thẻ chọn; bản trên sân xoay theo mục tiêu. */
export function gunMarkup(id: GunId, thumb: boolean): string {
  const g = GUNS[id]
  return MOUNT + `<g class="t-barrel"${thumb ? ' transform="rotate(-16 50 44)"' : ''}>` + g.barrel + '</g>' + g.head
}

export const loadoutName = (gun: GunId, ammo: AmmoId) => `${GUNS[gun].name} · đạn ${AMMO[ammo].name.toLowerCase()}`

// ---------- lựa chọn đã nhớ (theo máy) ----------
const GUN_KEY = 'wr_gun'
const AMMO_KEY = 'wr_ammo'
const FX_KEY = 'wr_fx'
const SOUND_KEY = 'wr_sound'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, v: string): void {
  try {
    localStorage.setItem(key, v)
  } catch {
    /* localStorage bị chặn -> chỉ nhớ trong lượt này */
  }
}

export function loadGun(): GunId {
  const v = read(GUN_KEY)
  return GUN_IDS.find((g) => g === v) ?? 'rod'
}
export const saveGun = (g: GunId) => write(GUN_KEY, g)

export function loadAmmo(): AmmoId {
  const v = read(AMMO_KEY)
  return AMMO_IDS.find((a) => a === v) ?? 'letter'
}
export const saveAmmo = (a: AmmoId) => write(AMMO_KEY, a)

/** Hiệu ứng người chơi chọn; null = chưa chọn (theo "giảm chuyển động" của máy) */
export function loadFx(): FxPref | null {
  const v = read(FX_KEY)
  return v === 'full' || v === 'calm' ? v : null
}
export const saveFx = (f: FxPref) => write(FX_KEY, f)

export const loadSound = () => read(SOUND_KEY) !== '0'
export const saveSound = (on: boolean) => write(SOUND_KEY, on ? '1' : '0')

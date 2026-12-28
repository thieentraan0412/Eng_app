import { app, BrowserWindow, clipboard, globalShortcut, screen, ipcMain } from 'electron'
import path from 'node:path'

const DEBUG = false // bật log chẩn đoán ra stdout của main process
const log = (...a: unknown[]) => {
  if (DEBUG) console.log('[globalTranslate]', ...a)
}

// ============================================================
// Dịch nhanh toàn màn hình (global): tô/bôi đen chữ ở BẤT KỲ app nào
// trên desktop -> tự lấy đoạn chữ đang chọn -> hiện popup dịch nổi bên trên.
//
// Cách hoạt động (Windows không cho đọc trực tiếp vùng chọn của app khác):
//   1. Bắt cử chỉ chọn chữ toàn cục bằng hook chuột (uiohook-napi):
//      - Kéo–thả chuột trái (drag) => bôi 1 đoạn.
//      - Nhấp đúp/ba (double/triple click) => chọn từ/đoạn.
//   2. Mô phỏng Ctrl+C để copy vùng chọn vào clipboard (SendKeys).
//      Đặt "sentinel" trước để biết có copy được chữ hay không, rồi
//      TRẢ LẠI clipboard cũ -> thao tác này vô hình với người dùng.
//   3. Có chữ tiếng Anh => hiện BIỂU TƯỢNG nhỏ cạnh điểm nhả chuột (cửa sổ
//      riêng, không giành focus). Rê chuột/bấm vào biểu tượng thì renderer xin
//      mở THẺ dịch nhiều nguồn (desktop-translate:expand).
//   Thẻ đặt dưới vùng bôi, thiếu chỗ thì lật lên trên — không che chữ đang bôi.
//   Ghim: bấm ra ngoài không đóng, bôi chữ mới thì thẻ cập nhật tại chỗ. Kéo đầu
//   thẻ để dời chỗ (kéo là tự ghim).
// ============================================================

let hookStarted = false
let listenersAttached = false
let enabled = false
// Phạm vi: 'system' = bôi chữ ở mọi app trên máy; 'app' = chỉ trong EngMaster
// (các cửa sổ EngMaster tự báo chữ vừa bôi, nên không cần hook chuột toàn cục).
export type DesktopTranslateScope = 'system' | 'app'
let scope: DesktopTranslateScope = 'system'
let popupWin: BrowserWindow | null = null
let getMainWindow: () => BrowserWindow | null = () => null
let openQuickTranslate: (text: string) => void = () => {}
let rendererUrl: { devUrl?: string; fileBase?: string } = {}

// Vị trí/nhấn chuột trái gần nhất (để tính drag). downX/downY theo toạ độ của
// uiohook (chỉ dùng đo quãng kéo); downPoint là toạ độ DIP của Electron (dùng
// để đặt cửa sổ).
let downX = 0
let downY = 0
let downPoint = { x: 0, y: 0 }
let downInPopup = false // nhấn chuột bắt đầu trong popup (kéo thẻ / bôi chữ trong thẻ)
let lastTrigger = 0
let currentText = '' // đoạn chữ đang hiển thị (để renderer popup hỏi lại khi vừa mount)

// ---- Trạng thái popup ----
// hidden: không hiện · icon: biểu tượng nhỏ chờ rê chuột · card: thẻ dịch đầy đủ
export type PopupMode = 'hidden' | 'icon' | 'card'
let mode: PopupMode = 'hidden'
let pinned = false
let hovered = false // con trỏ đang ở trên biểu tượng/thẻ
let manualPos = false // người dùng đã kéo thẻ đi chỗ khác -> thôi tự đặt vị trí
// Vùng bôi theo DIP: x/y = điểm nhả chuột; top/bottom = mép trên/dưới vùng chữ
let anchor = { x: 0, y: 0, top: 0, bottom: 0 }
let iconAt = { x: 0, y: 0 } // góc trái-trên của nút biểu tượng (DIP)
let cardSide: 'below' | 'above' = 'below'
let cardMaxH = 0
let iconTimer: ReturnType<typeof setTimeout> | null = null
let ignoreKeysUntil = 0 // bỏ qua phím do chính ta gửi (Ctrl+C mô phỏng)

const SENTINEL = '\u0000ENGMASTER_SEL\u0000'
const DRAG_THRESHOLD = 6 // px: kéo xa hơn mức này mới coi là bôi chọn
const TRIGGER_DEBOUNCE = 450 // ms: chống kích hoạt dồn dập
const COPY_WAIT = 180 // ms: chờ app đích ghi clipboard sau Ctrl+C
const RELEASE_WAIT = 60 // ms: chờ app đích nhận xong key-up của phím tắt
const SETTLE_WAIT = 240 // ms: chờ thêm nếu có app đang ghi dở clipboard (COPY_WAIT + cái này < TRIGGER_DEBOUNCE)

// Kích thước (DIP). Cửa sổ rộng hơn nút/thẻ một lề để đổ bóng không bị cắt.
const ICON_SIZE = 32
const ICON_MARGIN = 6 // cửa sổ biểu tượng = 32 + 2×6 = 44
const ICON_HIDE_MS = 4000 // biểu tượng tự ẩn nếu không đụng tới
const CARD_W = 440
const CARD_MARGIN = 12
const CARD_MAX_H = 640
// Đầu thẻ + hàng từ loại + chân thẻ đã ~190px -> dưới 280 thì phần nghĩa gần như
// không còn chỗ. Hai phía đều chật thì thà đè nhẹ lên vùng bôi còn hơn.
const CARD_MIN_H = 280
const CARD_EXPECTED_H = 500 // chiều cao dự kiến để chọn phía đặt thẻ một lần
const CARD_GAP = 10 // khoảng cách thẻ - vùng bôi
const SCREEN_PAD = 8
const LINE_HALF = 12 // nửa chiều cao dòng chữ quanh điểm con trỏ

// uiohook nạp động (native) — nếu môi trường không hỗ trợ thì bỏ qua an toàn
type UiohookMouseEvent = { x: number; y: number; button?: unknown; clicks?: number }
type UiohookKeyEvent = { keycode: number }
interface Uiohook {
  on(ev: 'mousedown' | 'mouseup' | 'click' | 'wheel', cb: (e: UiohookMouseEvent) => void): void
  on(ev: 'keydown', cb: (e: UiohookKeyEvent) => void): void
  start(): void
  stop(): void
  keyTap(key: number, modifiers?: number[]): void
  keyToggle(key: number, toggle: 'down' | 'up'): void
}
let uiohook: Uiohook | null = null
let keyC = 46 // UiohookKey.C
let keyCtrl = 0x001d // UiohookKey.Ctrl
// Alt/Ctrl/Shift/Win trái lẫn phải — dùng để ép nhả phím bổ trợ, xem releaseModifiers()
const MODIFIER_NAMES = ['Ctrl', 'CtrlRight', 'Alt', 'AltRight', 'Shift', 'ShiftRight', 'Meta', 'MetaRight']
let modifierCodes: number[] = []

function loadUiohook(): Uiohook | null {
  if (uiohook) return uiohook
  try {
    // require động để tránh lỗi bundling và để app vẫn chạy nếu thiếu native
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('uiohook-napi') as {
      uIOhook: Uiohook
      UiohookKey: Record<string, number>
    }
    uiohook = mod.uIOhook
    if (mod.UiohookKey) {
      keyC = mod.UiohookKey.C ?? keyC
      keyCtrl = mod.UiohookKey.Ctrl ?? keyCtrl
      modifierCodes = MODIFIER_NAMES.map((n) => mod.UiohookKey[n]).filter(
        (code): code is number => typeof code === 'number',
      )
    }
    log('nạp uiohook-napi OK, keyC=', keyC, 'keyCtrl=', keyCtrl)
    return uiohook
  } catch (err) {
    console.error('[globalTranslate] Không nạp được uiohook-napi:', err)
    return null
  }
}

// Gửi Ctrl+C tới cửa sổ đang focus bằng native keyTap (nhanh, không nhấp nháy)
function sendCopy() {
  if (uiohook) uiohook.keyTap(keyC, [keyCtrl])
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Cửa sổ chính có đang nhận tương tác tại vị trí con trỏ không?
// (nếu có -> chính nó báo chữ vừa bôi qua 'desktop-translate:show-text', hook bỏ
// qua để khỏi hiện hai lần và khỏi phải mượn clipboard)
function cursorOverMainWindow(): boolean {
  const win = getMainWindow()
  // Cửa sổ chính có thể đã bị đóng/hủy trong khi popup vẫn giữ app sống ->
  // phải kiểm tra isDestroyed() trước, nếu không mọi lời gọi method sẽ ném
  // "Object has been destroyed" và làm chết cả cử chỉ dịch.
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible() || !win.isFocused())
    return false
  const p = screen.getCursorScreenPoint()
  const b = win.getBounds()
  return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
}

function pointInPopup(): boolean {
  if (!popupWin || popupWin.isDestroyed() || !popupWin.isVisible()) return false
  const p = screen.getCursorScreenPoint()
  const b = popupWin.getBounds()
  return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
}

const clipboardHasImage = () => clipboard.availableFormats().some((f) => f.startsWith('image/'))

// Lấy chữ đang bôi chọn qua clipboard (vô hình: đặt sentinel rồi trả clipboard cũ)
async function grabSelection(): Promise<string | null> {
  const prev = clipboard.readText()
  // Clipboard đang là ảnh (vừa chụp màn hình) thì readText() trả về '' — trả lại '' là
  // xoá mất ảnh người dùng sắp dán, nên phải giữ chính tấm ảnh.
  const prevImage = !prev && clipboardHasImage() ? clipboard.readImage() : null
  if (prevImage?.isEmpty()) return null // không đọc được ảnh để trả lại -> đừng đụng vào
  // Chưa có chữ nào thì khỏi cần sentinel: thấy chữ tức là Ctrl+C đã ăn. Nhờ vậy những
  // lần kéo chuột không bôi trúng chữ sẽ không động gì tới ảnh/file đang copy.
  if (prev) clipboard.writeText(SENTINEL)
  // Hook bắt cả phím Ctrl+C do chính ta mô phỏng; đừng để nó ẩn biểu tượng vừa hiện
  ignoreKeysUntil = Date.now() + COPY_WAIT + 400
  sendCopy()
  await wait(COPY_WAIT)
  // Trước đó có nội dung mà giờ trống trơn: app khác vừa xoá clipboard và đang ghi dở (nén
  // ảnh chụp mất cả trăm ms). Chờ nó xong, không thì lại đè lên ảnh nó sắp ghi.
  if (prev || prevImage) {
    for (let t = 0; t < SETTLE_WAIT && clipboard.availableFormats().length === 0; t += 20) await wait(20)
  }
  const cur = clipboard.readText()
  // Trả lại clipboard cũ để không làm phiền người dùng
  if (!cur && clipboardHasImage()) {
    // Đang là ảnh: hoặc ảnh cũ còn nguyên, hoặc ảnh mới do app khác vừa ghi vào giữa chừng
    // (kéo chọn vùng để chụp màn hình cũng là một cử chỉ kéo) -> cả hai đều không được đè.
  } else if (prevImage) {
    clipboard.write({ image: prevImage })
  } else if (prev || cur) {
    clipboard.writeText(prev)
  }
  log('grabSelection: cur=', JSON.stringify(cur).slice(0, 60))
  if (cur && cur !== SENTINEL) return cur.trim()
  return null // copy không ra chữ (kéo file, di chuyển cửa sổ, vùng chọn rỗng…)
}

// Cửa sổ Dịch nhanh mượn lại đúng cách này: Electron không đọc được vùng chọn
// của ứng dụng khác (trình duyệt, Word, PDF), đường duy nhất là mô phỏng Ctrl+C
// rồi trả clipboard về như cũ. Gọi TRƯỚC khi cửa sổ dịch giành focus, nếu không
// Ctrl+C sẽ gõ vào chính nó và chẳng copy được gì.
// Phím tắt toàn cục bắn ra lúc người dùng CÒN đang giữ Alt/Ctrl. Cứ thế gửi
// Ctrl+C thì app đích nhận Ctrl+Alt+C và chẳng copy được gì — phải ép nhả các
// phím bổ trợ trước. Nhả cả trái lẫn phải vì không biết người dùng bấm bên nào.
function releaseModifiers() {
  if (!uiohook) return
  for (const code of modifierCodes) {
    try {
      uiohook.keyToggle(code, 'up')
    } catch {
      // Bản uiohook cũ không có keyToggle — bỏ qua, Ctrl+C vẫn có cơ hội ăn
    }
  }
}

export async function readForegroundSelection(): Promise<string> {
  if (!loadUiohook()) return ''
  releaseModifiers()
  // Chờ app đích xử lý xong đám key-up rồi mới gõ Ctrl+C, không thì hai luồng
  // phím chen nhau và tổ hợp lại hỏng.
  await wait(RELEASE_WAIT)
  return (await grabSelection()) ?? ''
}

// Có "đáng dịch" không: chứa chữ cái Latinh, không quá dài. Bôi chữ giờ chỉ hiện
// biểu tượng (không tự bật thẻ) nên nhận cả đoạn dài như cửa sổ Dịch nhanh.
function looksTranslatable(text: string): boolean {
  return text.length > 0 && text.length <= 1000 && /[A-Za-z]/.test(text)
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)))
const workAreaAt = (p: { x: number; y: number }) =>
  screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea

function ensurePopup(): BrowserWindow {
  if (popupWin && !popupWin.isDestroyed()) return popupWin

  popupWin = new BrowserWindow({
    width: ICON_SIZE + 2 * ICON_MARGIN,
    height: ICON_SIZE + 2 * ICON_MARGIN,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    // Không dùng vùng kéo của hệ điều hành (-webkit-app-region): vùng đó làm thẻ
    // báo "rời chuột" -> cửa sổ chuyển sang click-xuyên-qua và không kéo được nữa.
    // Kéo do renderer báo nhịp, main dời cửa sổ theo con trỏ (desktop-translate:drag).
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  popupWin.setAlwaysOnTop(true, 'screen-saver')

  const url = rendererUrl.devUrl ? `${rendererUrl.devUrl}?view=translate` : rendererUrl.fileBase
  log('tạo popup window, url=', url)
  if (rendererUrl.devUrl) {
    popupWin.loadURL(`${rendererUrl.devUrl}?view=translate`)
  } else if (rendererUrl.fileBase) {
    popupWin.loadFile(rendererUrl.fileBase, { search: 'view=translate' })
  }

  // Mặc định để CLICK XUYÊN QUA: vùng trong suốt của popup không chặn thao tác
  // với cửa sổ bên dưới. Chỉ khi con trỏ vào đúng biểu tượng/thẻ mới bật nhận
  // chuột (renderer báo qua IPC 'desktop-translate:hover'). forward:true để vẫn
  // nhận được sự kiện di chuột nhằm phát hiện hover.
  popupWin.setIgnoreMouseEvents(true, { forward: true })

  // Chẩn đoán: bắt lỗi tải + log console của renderer popup
  popupWin.webContents.on('did-fail-load', (_e, code, desc) =>
    log('popup did-fail-load', code, desc),
  )
  popupWin.webContents.on('console-message', (_e, _lvl, msg) => log('popup console:', msg))

  popupWin.on('closed', () => {
    popupWin = null
    mode = 'hidden'
    releaseSaveKeys()
    pinned = false
  })
  return popupWin
}

// Trạng thái gửi cho renderer popup (cũng là kết quả của desktop-translate:get)
function popupState() {
  return { text: currentText, mode, pinned, maxHeight: cardMaxH }
}

function sendState() {
  const win = popupWin
  if (!win || win.isDestroyed()) return
  const send = () => {
    if (!win.isDestroyed()) win.webContents.send('desktop-translate:text', popupState())
  }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

function clearIconTimer() {
  if (iconTimer) clearTimeout(iconTimer)
  iconTimer = null
}

// Biểu tượng tự ẩn nếu không ai đụng tới; đang rê chuột trên nó thì không đếm
function armIconTimer() {
  clearIconTimer()
  iconTimer = setTimeout(() => {
    if (mode === 'icon' && !hovered) hidePopup()
  }, ICON_HIDE_MS)
}

// Bước 1: chỉ hiện biểu tượng nhỏ cạnh điểm nhả chuột (anchor phải đặt trước)
function showIcon(text: string) {
  const win = ensurePopup()
  currentText = text // để renderer hỏi lại khi vừa mount (tránh rớt tin lần đầu)
  mode = 'icon'
  releaseSaveKeys()
  pinned = false
  manualPos = false
  hovered = false
  const area = workAreaAt({ x: anchor.x, y: anchor.bottom })
  // Lệch xuống-phải một chút để không che con trỏ và chữ vừa bôi
  iconAt = {
    x: clamp(anchor.x + 8, area.x + 2, area.x + area.width - ICON_SIZE - 2),
    y: clamp(anchor.y + 10, area.y + 2, area.y + area.height - ICON_SIZE - 2),
  }
  const size = ICON_SIZE + 2 * ICON_MARGIN
  win.setBounds({
    x: Math.round(iconAt.x - ICON_MARGIN),
    y: Math.round(iconAt.y - ICON_MARGIN),
    width: size,
    height: size,
  })
  sendState()
  // Mỗi lần hiện lại: đặt về click-xuyên-qua (phòng khi lần trước đang hover)
  win.setIgnoreMouseEvents(true, { forward: true })
  // showInactive: hiện lên nhưng KHÔNG cướp focus khỏi app người dùng đang đọc
  win.showInactive()
  win.setAlwaysOnTop(true, 'screen-saver')
  armIconTimer()
  log('hiện biểu tượng tại', JSON.stringify(iconAt))
}

// Alt+1/2/3 = lưu vào bộ thứ 1/2/3 của hàng "Lưu nhanh". Thẻ hiện mà không giành
// focus nên phải dùng phím tắt toàn cục; chỉ giữ phím TRONG LÚC thẻ mở để không
// chiếm Alt+số của ứng dụng khác.
const SAVE_KEYS = ['Alt+1', 'Alt+2', 'Alt+3']
let heldSaveKeys: string[] = []

function holdSaveKeys() {
  releaseSaveKeys()
  heldSaveKeys = SAVE_KEYS.filter((key, i) => {
    try {
      // Đã là phím tắt khác của EngMaster / bị ứng dụng khác chiếm -> bỏ qua phím này
      if (globalShortcut.isRegistered(key)) return false
      return globalShortcut.register(key, () => {
        if (mode === 'card' && popupWin && !popupWin.isDestroyed())
          popupWin.webContents.send('desktop-translate:save-key', i)
      })
    } catch {
      return false
    }
  })
}

function releaseSaveKeys() {
  for (const key of heldSaveKeys) globalShortcut.unregister(key)
  heldSaveKeys = []
}

let cardLeft = 0

// Bước 2: biểu tượng -> thẻ. Chọn phía đặt thẻ MỘT LẦN theo chiều cao dự kiến
// (không theo chiều cao lúc còn đang tải), rồi giới hạn chiều cao thẻ trong phần
// trống của phía đó: thẻ giãn ra vẫn không bao giờ đè lên chữ đang bôi.
function expandCard(): { maxHeight: number; saveKeys: string[] } | null {
  const win = popupWin
  if (!win || win.isDestroyed() || mode !== 'icon') return null
  clearIconTimer()
  mode = 'card'
  holdSaveKeys()
  manualPos = false
  const area = workAreaAt({ x: anchor.x, y: anchor.bottom })
  const below = area.y + area.height - SCREEN_PAD - (anchor.bottom + CARD_GAP)
  const above = anchor.top - CARD_GAP - (area.y + SCREEN_PAD)
  const cap = Math.min(CARD_MAX_H, area.height - 2 * SCREEN_PAD)
  cardSide = below >= Math.min(CARD_EXPECTED_H, cap) ? 'below' : above > below ? 'above' : 'below'
  cardMaxH = clamp(cardSide === 'below' ? below : above, Math.min(CARD_MIN_H, cap), cap)
  // Mép trái thẻ gần thẳng hàng với biểu tượng, kẹp trong màn hình
  cardLeft = Math.round(
    clamp(
      iconAt.x - 16,
      area.x + SCREEN_PAD,
      area.x + area.width - SCREEN_PAD - CARD_W,
    ) - CARD_MARGIN,
  )
  placeCard(Math.min(cardMaxH, 260)) // chiều cao tạm — renderer đo xong sẽ báo lại
  return { maxHeight: cardMaxH, saveKeys: [...heldSaveKeys] }
}

// Đặt cửa sổ thẻ theo chiều cao thật renderer đo được. Phía dưới: mép trên đứng
// yên; phía trên: mép dưới đứng yên (thẻ giãn lên). Đã kéo tay: giữ nguyên chỗ.
function placeCard(cardH: number) {
  const win = popupWin
  if (!win || win.isDestroyed() || mode !== 'card') return
  const h = Math.max(40, Math.round(cardH))
  const height = h + 2 * CARD_MARGIN
  if (manualPos) {
    const b = win.getBounds()
    win.setBounds({ x: b.x, y: b.y, width: CARD_W + 2 * CARD_MARGIN, height })
    return
  }
  const area = workAreaAt({ x: anchor.x, y: anchor.bottom })
  const top = cardSide === 'below' ? anchor.bottom + CARD_GAP : anchor.top - CARD_GAP - h
  const y = clamp(top, area.y + SCREEN_PAD, area.y + area.height - SCREEN_PAD - h)
  win.setBounds({
    x: cardLeft,
    y: Math.round(y) - CARD_MARGIN,
    width: CARD_W + 2 * CARD_MARGIN,
    height,
  })
}

// Trả về true nếu popup đang hiện và vừa được ẩn
function hidePopup(): boolean {
  clearIconTimer()
  const wasVisible = !!popupWin && !popupWin.isDestroyed() && popupWin.isVisible()
  const wasActive = mode !== 'hidden'
  mode = 'hidden'
  releaseSaveKeys()
  pinned = false
  manualPos = false
  hovered = false
  if (wasVisible) popupWin!.hide()
  if (wasActive) sendState() // renderer dừng đọc, bỏ thẻ cũ
  return wasVisible
}

// Nhấn ra ngoài / Esc: đóng biểu tượng và thẻ chưa ghim, thẻ đã ghim thì giữ lại
function dismissPopup() {
  if (mode === 'icon' || (mode === 'card' && !pinned)) hidePopup()
}

// Có chữ mới để dịch. Thẻ đang ghim: cập nhật tại chỗ, không qua biểu tượng và
// không dời thẻ. Còn lại: hiện biểu tượng cạnh vùng bôi.
function presentText(text: string, nextAnchor: typeof anchor) {
  if (mode === 'card' && pinned && popupWin && !popupWin.isDestroyed() && popupWin.isVisible()) {
    currentText = text
    sendState()
    log('thẻ đang ghim -> cập nhật tại chỗ:', text)
    return
  }
  anchor = nextAnchor
  showIcon(text)
}

async function handleSelectionGesture(src: 'drag' | 'multiclick') {
  if (!enabled) return
  const now = Date.now()
  if (now - lastTrigger < TRIGGER_DEBOUNCE) return
  lastTrigger = now

  // Bọc toàn bộ trong try/catch: hook chạy nền, một lỗi (vd cửa sổ đã hủy) không
  // được phép làm chết cả tiến trình bằng unhandled rejection.
  try {
    if (cursorOverMainWindow()) {
      log('bỏ qua: con trỏ trong cửa sổ chính')
      return
    }

    log('cử chỉ chọn (', src, ') -> thử lấy vùng chọn')
    const up = screen.getCursorScreenPoint()
    const text = await grabSelection()
    if (!text || !looksTranslatable(text)) {
      log('không có chữ để dịch')
      return
    }
    // Vùng bôi: kéo thì trải từ điểm nhấn tới điểm nhả; nhấp đúp/ba thì quanh con trỏ
    const top = src === 'drag' ? Math.min(downPoint.y, up.y) : up.y
    const bottom = src === 'drag' ? Math.max(downPoint.y, up.y) : up.y
    presentText(text, { x: up.x, y: up.y, top: top - LINE_HALF, bottom: bottom + LINE_HALF })
  } catch (err) {
    console.error('[globalTranslate] lỗi khi xử lý cử chỉ chọn:', err)
  }
}

function startHook() {
  if (hookStarted) return
  const hook = loadUiohook()
  if (!hook) return

  // stop() không gỡ listener -> chỉ gắn một lần, nếu không mỗi lần bật lại
  // (tắt/bật công tắc, đổi phạm vi) sẽ nhân đôi bộ xử lý chuột.
  if (!listenersAttached) {
    attachListeners(hook)
    listenersAttached = true
  }

  try {
    hook.start()
    hookStarted = true
    log('hook đã start')
  } catch (err) {
    console.error('[globalTranslate] start hook lỗi:', err)
  }
}

function attachListeners(hook: Uiohook) {
  hook.on('mousedown', (e) => {
    if (e.button === 1) {
      downX = e.x
      downY = e.y
      downPoint = screen.getCursorScreenPoint()
    }
    // Nhấn trong popup (bấm nút, kéo thẻ, bôi chữ trong thẻ) -> không phải cử chỉ
    // bôi chữ ở app khác, và cũng không đóng popup.
    downInPopup = pointInPopup()
    if (downInPopup) return
    dismissPopup()
  })

  hook.on('mouseup', (e) => {
    if (e.button !== 1 || downInPopup) return
    const dist = Math.hypot(e.x - downX, e.y - downY)
    log('mouseup dist=', Math.round(dist), 'clicks=', e.clicks)
    if (dist >= DRAG_THRESHOLD) void handleSelectionGesture('drag') // kéo bôi chọn
  })

  hook.on('click', (e) => {
    if (downInPopup) return
    // Nhấp đúp/ba: chọn từ / cả đoạn
    if ((e.clicks ?? 1) >= 2) void handleSelectionGesture('multiclick')
  })

  hook.on('keydown', (e) => {
    // Phím Ctrl+C do chính ta mô phỏng để lấy vùng chọn -> bỏ qua
    if (Date.now() < ignoreKeysUntil) return
    if (e.keycode === 1) {
      // Esc ở app khác: thẻ đang ghim thì giữ (chỉ đóng bằng nút Đóng / Esc trong thẻ)
      // Thẻ đang giữ focus: để renderer tự xử lý (Esc có thể chỉ đóng danh sách bộ từ)
      if (mode === 'card' && (pinned || popupWin?.isFocused())) return
      hidePopup()
      return
    }
    // Gõ phím tiếp ở app khác -> người dùng không định dịch, ẩn biểu tượng
    if (mode === 'icon') hidePopup()
  })

  // Cuộn trang -> chữ vừa bôi đã trôi đi, biểu tượng đứng lại vô nghĩa
  hook.on('wheel', () => {
    if (mode === 'icon') hidePopup()
  })
}

function stopHook() {
  if (!hookStarted || !uiohook) return
  try {
    uiohook.stop()
  } catch (err) {
    console.error('[globalTranslate] stop hook lỗi:', err)
  }
  hookStarted = false
  hidePopup()
}

// ---------- API cho main.ts ----------
export function initGlobalTranslate(opts: {
  getMainWindow: () => BrowserWindow | null
  devUrl?: string
  fileBase?: string
  // Mở cửa sổ Dịch nhanh (Alt+X) với sẵn chữ — nút "Mở trong Dịch nhanh" của thẻ
  openQuickTranslate?: (text: string) => void
}) {
  getMainWindow = opts.getMainWindow
  rendererUrl = { devUrl: opts.devUrl, fileBase: opts.fileBase }
  if (opts.openQuickTranslate) openQuickTranslate = opts.openQuickTranslate

  // Quay lại cửa sổ chính -> ẩn popup ngay (tránh popup còn đè lên, chặn thao
  // tác). Thẻ đang ghim thì giữ: ghim nghĩa là muốn nó ở lại.
  const mw = getMainWindow()
  mw?.on('focus', () => {
    if (!(mode === 'card' && pinned)) hidePopup()
  })

  // Hook tắt (phạm vi "chỉ trong EngMaster") thì không ai báo cú nhấn ra ngoài. Theo
  // dõi thẳng cửa sổ chính để biểu tượng/thẻ đóng theo đúng quy tắc của hook.
  mw?.webContents.on('input-event', (_e, input) => {
    if (hookStarted) return
    if (input.type === 'mouseDown') dismissPopup()
    else if (input.type === 'mouseWheel' && mode === 'icon') hidePopup()
  })
  mw?.webContents.on('before-input-event', (_e, input) => {
    if (hookStarted || input.type !== 'keyDown') return
    if (input.key === 'Escape') dismissPopup()
    else if (mode === 'icon') hidePopup()
  })
  // Chuyển sang app khác: thẻ chưa ghim đừng nằm đè lên app đó. Chờ một nhịp vì bấm
  // vào chính thẻ cũng làm cửa sổ chính mất focus.
  app.on('browser-window-blur', () => {
    if (hookStarted || mode === 'hidden') return
    setTimeout(() => {
      if (!hookStarted && !BrowserWindow.getFocusedWindow()) dismissPopup()
    }, 100)
  })

  // Renderer bật/tắt tính năng (đồng bộ từ trang Cài đặt)
  ipcMain.handle('desktop-translate:set', (_e, on: boolean) => setDesktopTranslateEnabled(on))
  ipcMain.handle('desktop-translate:scope', (_e, s: unknown) => setDesktopTranslateScope(s))

  // Popup gửi "Lưu vào bộ từ" -> chuyển cho cửa sổ chính (đã đăng nhập) xử lý.
  // Thẻ vẫn mở để hiện "Đã lưu"; người dùng tự đóng hoặc bấm ra ngoài.
  ipcMain.handle('desktop-translate:save', (_e, payload) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      // payload = { entry, deckId } -> chuyển nguyên vẹn cho cửa sổ chính lưu vào đúng bộ từ
      win.webContents.send('vocab:quick-save', payload)
      if (win.isMinimized()) win.restore()
    }
    return true
  })

  // Đóng popup; trả về true nếu popup đang mở và vừa được đóng. force = lệnh từ
  // chính thẻ (nút Đóng, Esc trong thẻ). Không force (thẻ Nhắc chép câu nhấn ra
  // ngoài / Esc) thì thẻ đang ghim được giữ lại -> trả false.
  ipcMain.handle('desktop-translate:close', (_e, force?: unknown) => {
    if (force !== true && mode === 'card' && pinned) return false
    return hidePopup()
  })

  // Cửa sổ của EngMaster (cửa sổ chính, thẻ "Nhắc chép câu") báo chữ vừa bôi -> hiện
  // biểu tượng dịch ngay tại con trỏ, giống hệt khi bôi ở app khác.
  // Hook đang chạy thì chính nó đã bắt cú bôi này — nhận thêm ở đây là hiện hai lần;
  // trừ cửa sổ chính là chỗ hook bỏ qua.
  // area: mép trên/dưới vùng bôi theo toạ độ trong trang (chỉ cửa sổ chính gửi).
  ipcMain.handle('desktop-translate:show-text', (e, text: unknown, area?: unknown) => {
    if (!enabled || typeof text !== 'string') return false
    const main = getMainWindow()
    const fromMain = !!main && !main.isDestroyed() && e.sender === main.webContents
    if (hookStarted && !(fromMain && cursorOverMainWindow())) return false
    const t = text.trim()
    if (!looksTranslatable(t)) return false
    const p = screen.getCursorScreenPoint()
    let top = p.y - LINE_HALF
    let bottom = p.y + LINE_HALF
    const { top: areaTop, bottom: areaBottom } = (area ?? {}) as { top?: unknown; bottom?: unknown }
    if (fromMain && Number.isFinite(areaTop) && Number.isFinite(areaBottom)) {
      // Toạ độ trong trang -> màn hình; phần đã cuộn khuất khỏi cửa sổ thì không tính
      const b = main.getContentBounds()
      const zoom = main.webContents.getZoomFactor()
      const toScreen = (y: number) => clamp(b.y + y * zoom, b.y, b.y + b.height)
      top = Math.min(p.y, toScreen(areaTop as number))
      bottom = Math.max(p.y, toScreen(areaBottom as number))
    }
    log('hiện biểu tượng (bôi chữ trong cửa sổ EngMaster):', t)
    presentText(t, { x: p.x, y: p.y, top, bottom })
    return true
  })

  // Renderer popup vừa mount -> hỏi lại trạng thái hiện tại (chống rớt tin lần đầu)
  ipcMain.handle('desktop-translate:get', () => popupState())

  // Con trỏ vào/ra biểu tượng/thẻ -> bật/tắt nhận chuột cho popup (vùng ngoài
  // luôn xuyên qua). Đang rê trên biểu tượng thì dừng đếm giờ tự ẩn.
  ipcMain.handle('desktop-translate:hover', (_e, interactive: boolean) => {
    hovered = !!interactive
    if (popupWin && !popupWin.isDestroyed()) {
      popupWin.setIgnoreMouseEvents(!interactive, { forward: true })
    }
    if (mode === 'icon') {
      if (hovered) clearIconTimer()
      else armIconTimer()
    }
    return true
  })

  // Biểu tượng được rê đủ lâu / được bấm -> mở thẻ. Trả về chiều cao tối đa của thẻ.
  ipcMain.handle('desktop-translate:expand', () => expandCard())

  // Renderer đo được chiều cao thật của thẻ -> đặt lại cửa sổ cho vừa
  ipcMain.handle('desktop-translate:resize', (_e, h: unknown) => {
    if (typeof h === 'number' && Number.isFinite(h)) placeCard(Math.min(h, cardMaxH || h))
    return true
  })

  ipcMain.handle('desktop-translate:pin', (_e, on: unknown) => {
    pinned = mode === 'card' && on === true
    return pinned
  })

  // Kéo thẻ bằng phần đầu thẻ: renderer báo start / move / end, main dời cửa sổ
  // theo vị trí con trỏ thật (DIP). Kéo quá 4px thì thôi tự đặt vị trí và tự ghim —
  // kéo đi tức là muốn giữ thẻ lại.
  let dragFrom: { mx: number; my: number; wx: number; wy: number } | null = null
  ipcMain.on('desktop-translate:drag', (_e, phase: unknown) => {
    const win = popupWin
    if (!win || win.isDestroyed() || mode !== 'card') return
    const cur = screen.getCursorScreenPoint()
    if (phase === 'start') {
      const b = win.getBounds()
      dragFrom = { mx: cur.x, my: cur.y, wx: b.x, wy: b.y }
      return
    }
    if (!dragFrom) return
    if (phase === 'move') {
      const dx = cur.x - dragFrom.mx
      const dy = cur.y - dragFrom.my
      if (!manualPos && Math.hypot(dx, dy) < 4) return
      if (!manualPos) {
        manualPos = true
        if (!pinned) {
          pinned = true
          win.webContents.send('desktop-translate:pinned', true)
        }
      }
      const b = win.getBounds()
      win.setBounds({ x: dragFrom.wx + dx, y: dragFrom.wy + dy, width: b.width, height: b.height })
      return
    }
    // end: thẻ ở chỗ mới -> chiều cao tối đa = phần màn hình còn lại dưới mép trên thẻ
    dragFrom = null
    if (!manualPos) return
    const b = win.getBounds()
    const area = screen.getDisplayMatching(b).workArea
    cardMaxH = clamp(area.y + area.height - SCREEN_PAD - (b.y + CARD_MARGIN), CARD_MIN_H, CARD_MAX_H)
    win.webContents.send('desktop-translate:layout', { maxHeight: cardMaxH })
  })

  // Sao chép bằng clipboard của main: cửa sổ popup hiện kiểu không giành focus nên
  // navigator.clipboard trong renderer có thể bị từ chối.
  ipcMain.handle('desktop-translate:copy', (_e, text: unknown) => {
    if (typeof text !== 'string' || !text) return false
    clipboard.writeText(text)
    return true
  })

  // "Mở trong Dịch nhanh": đóng thẻ, mở cửa sổ Alt+X với sẵn chữ đang dịch
  ipcMain.handle('desktop-translate:open-full', (_e, text: unknown) => {
    const t = typeof text === 'string' ? text.trim().slice(0, 1000) : ''
    hidePopup()
    if (t) openQuickTranslate(t)
    return true
  })
}

// Hook chuột toàn cục chỉ chạy khi đang BẬT và phạm vi là toàn bộ máy.
function syncHook() {
  if (enabled && scope === 'system') startHook()
  else stopHook()
}

// Bật/tắt tính năng — dùng chung cho IPC từ Cài đặt và phím tắt toàn cục (main.ts).
// `enabled` là công tắc của người dùng, không phụ thuộc phạm vi: ở phạm vi 'app'
// phím tắt vẫn bật/tắt được popup bôi chữ trong EngMaster.
export function setDesktopTranslateEnabled(on: boolean): boolean {
  enabled = !!on
  log('setDesktopTranslateEnabled ->', enabled)
  syncHook()
  return enabled
}

export function setDesktopTranslateScope(s: unknown): DesktopTranslateScope {
  scope = s === 'app' ? 'app' : 'system'
  log('setDesktopTranslateScope ->', scope)
  syncHook()
  return scope
}

export function isDesktopTranslateEnabled(): boolean {
  return enabled
}

export function disposeGlobalTranslate() {
  stopHook()
  if (popupWin && !popupWin.isDestroyed()) popupWin.destroy()
  popupWin = null
}

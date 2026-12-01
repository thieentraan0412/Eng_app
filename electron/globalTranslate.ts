import { BrowserWindow, clipboard, screen, ipcMain } from 'electron'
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
//   3. Có chữ tiếng Anh => hiện popup (BrowserWindow riêng) ngay cạnh chuột.
// ============================================================

let hookStarted = false
let listenersAttached = false
let enabled = false
// Phạm vi: 'system' = bôi chữ ở mọi app trên máy; 'app' = chỉ trong EngMaster
// (popup bôi chữ của chính renderer lo, nên không cần hook chuột toàn cục).
export type DesktopTranslateScope = 'system' | 'app'
let scope: DesktopTranslateScope = 'system'
let popupWin: BrowserWindow | null = null
let getMainWindow: () => BrowserWindow | null = () => null
let rendererUrl: { devUrl?: string; fileBase?: string } = {}

// Vị trí/nhấn chuột trái gần nhất (để tính drag)
let downX = 0
let downY = 0
let lastTrigger = 0
let currentText = '' // đoạn chữ đang hiển thị (để renderer popup hỏi lại khi vừa mount)

const SENTINEL = '\u0000ENGMASTER_SEL\u0000'
const DRAG_THRESHOLD = 6 // px: kéo xa hơn mức này mới coi là bôi chọn
const TRIGGER_DEBOUNCE = 450 // ms: chống kích hoạt dồn dập
const COPY_WAIT = 180 // ms: chờ app đích ghi clipboard sau Ctrl+C
const RELEASE_WAIT = 60 // ms: chờ app đích nhận xong key-up của phím tắt

// uiohook nạp động (native) — nếu môi trường không hỗ trợ thì bỏ qua an toàn
type UiohookMouseEvent = { x: number; y: number; button?: unknown; clicks?: number }
type UiohookKeyEvent = { keycode: number }
interface Uiohook {
  on(ev: 'mousedown' | 'mouseup' | 'click', cb: (e: UiohookMouseEvent) => void): void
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
// (nếu có -> để popup TRONG app xử lý, không bật popup toàn cục để tránh trùng)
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

// Lấy chữ đang bôi chọn qua clipboard (vô hình: đặt sentinel rồi trả clipboard cũ)
async function grabSelection(): Promise<string | null> {
  const prev = clipboard.readText()
  clipboard.writeText(SENTINEL)
  sendCopy()
  await wait(COPY_WAIT)
  const cur = clipboard.readText()
  // Trả lại clipboard cũ để không làm phiền người dùng
  clipboard.writeText(prev)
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

// Có "đáng dịch" không: chứa chữ cái Latinh, không quá dài
function looksTranslatable(text: string): boolean {
  return text.length > 0 && text.length <= 200 && /[A-Za-z]/.test(text)
}

function ensurePopup(): BrowserWindow {
  if (popupWin && !popupWin.isDestroyed()) return popupWin

  popupWin = new BrowserWindow({
    width: 360,
    height: 300,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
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
  // với cửa sổ bên dưới. Chỉ khi con trỏ vào đúng thẻ dịch mới bật nhận chuột
  // (renderer báo qua IPC 'desktop-translate:hover'). forward:true để vẫn nhận
  // được sự kiện di chuột nhằm phát hiện hover.
  popupWin.setIgnoreMouseEvents(true, { forward: true })

  // Chẩn đoán: bắt lỗi tải + log console của renderer popup
  popupWin.webContents.on('did-fail-load', (_e, code, desc) =>
    log('popup did-fail-load', code, desc),
  )
  popupWin.webContents.on('console-message', (_e, _lvl, msg) => log('popup console:', msg))

  popupWin.on('closed', () => {
    popupWin = null
  })
  return popupWin
}

function showPopupAt(x: number, y: number, text: string) {
  const win = ensurePopup()
  const disp = screen.getDisplayNearestPoint({ x, y })
  const area = disp.workArea
  // Đủ chỗ cho: chip từ loại + ô nghĩa nhiều dòng + chọn bộ từ + nút lưu
  const w = 360
  const h = 300
  // Đặt ngay dưới con trỏ, kẹp trong màn hình
  let px = Math.round(x - w / 2)
  let py = Math.round(y + 18)
  px = Math.max(area.x + 4, Math.min(px, area.x + area.width - w - 4))
  py = Math.max(area.y + 4, Math.min(py, area.y + area.height - h - 4))
  win.setBounds({ x: px, y: py, width: w, height: h })

  currentText = text // để renderer hỏi lại khi vừa mount (tránh rớt tin lần đầu)
  const send = () => win.webContents.send('desktop-translate:text', text)
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', send)
  } else {
    send()
  }
  // Mỗi lần hiện lại: đặt về click-xuyên-qua (phòng khi lần trước đang hover)
  win.setIgnoreMouseEvents(true, { forward: true })
  // showInactive: hiện lên nhưng KHÔNG cướp focus khỏi app người dùng đang đọc
  win.showInactive()
  win.setAlwaysOnTop(true, 'screen-saver')
  log('sau show: visible=', win.isVisible(), 'bounds=', JSON.stringify(win.getBounds()))
}

// Trả về true nếu popup đang hiện và vừa được ẩn
function hidePopup(): boolean {
  if (!popupWin || popupWin.isDestroyed() || !popupWin.isVisible()) return false
  popupWin.hide()
  return true
}

async function handleSelectionGesture(src: string) {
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
    const p = screen.getCursorScreenPoint()
    const text = await grabSelection()
    if (text && looksTranslatable(text)) {
      log('hiện popup:', text)
      showPopupAt(p.x, p.y, text)
    } else {
      log('không có chữ để dịch')
    }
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
    }
    // Nhấn ra ngoài popup -> đóng popup (không đóng nếu nhấn vào chính popup)
    if (!pointInPopup()) hidePopup()
  })

  hook.on('mouseup', (e) => {
    if (e.button !== 1) return
    const dist = Math.hypot(e.x - downX, e.y - downY)
    log('mouseup dist=', Math.round(dist), 'clicks=', e.clicks)
    if (dist >= DRAG_THRESHOLD) void handleSelectionGesture('drag') // kéo bôi chọn
  })

  hook.on('click', (e) => {
    // Nhấp đúp/ba: chọn từ / cả đoạn
    if ((e.clicks ?? 1) >= 2) void handleSelectionGesture('multiclick')
  })

  hook.on('keydown', (e) => {
    if (e.keycode === 1) hidePopup() // Esc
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
}) {
  getMainWindow = opts.getMainWindow
  rendererUrl = { devUrl: opts.devUrl, fileBase: opts.fileBase }

  // Quay lại cửa sổ chính -> ẩn popup ngay (tránh popup còn đè lên, chặn thao tác)
  const mw = getMainWindow()
  mw?.on('focus', () => hidePopup())

  // Renderer bật/tắt tính năng (đồng bộ từ trang Cài đặt)
  ipcMain.handle('desktop-translate:set', (_e, on: boolean) => setDesktopTranslateEnabled(on))
  ipcMain.handle('desktop-translate:scope', (_e, s: unknown) => setDesktopTranslateScope(s))

  // Popup gửi "Lưu vào bộ từ" -> chuyển cho cửa sổ chính (đã đăng nhập) xử lý
  ipcMain.handle('desktop-translate:save', (_e, payload) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      // payload = { entry, deckId } -> chuyển nguyên vẹn cho cửa sổ chính lưu vào đúng bộ từ
      win.webContents.send('vocab:quick-save', payload)
      if (win.isMinimized()) win.restore()
    }
    hidePopup()
    return true
  })

  // Trả về popup CÓ đang mở không (thẻ Nhắc chép câu dùng để biết Esc nên đóng
  // popup hay đóng thẻ)
  ipcMain.handle('desktop-translate:close', () => hidePopup())

  // Cửa sổ riêng của EngMaster (thẻ "Nhắc chép câu") báo chữ vừa bôi -> hiện popup
  // dịch ngay tại con trỏ. Cửa sổ đó không có popup bôi chữ như cửa sổ chính, nên
  // ở phạm vi "chỉ trong EngMaster" (hook chuột tắt) trước đây bôi chữ không dịch.
  // Hook đang chạy thì chính nó đã bắt cú bôi này — nhận thêm ở đây là hiện hai lần.
  ipcMain.handle('desktop-translate:show-text', (_e, text: unknown) => {
    if (!enabled || hookStarted || typeof text !== 'string') return false
    const t = text.trim()
    if (!looksTranslatable(t)) return false
    const p = screen.getCursorScreenPoint()
    log('hiện popup (bôi chữ trong cửa sổ EngMaster):', t)
    showPopupAt(p.x, p.y, t)
    return true
  })

  // Renderer popup vừa mount -> hỏi lại đoạn chữ hiện tại (chống rớt tin lần đầu)
  ipcMain.handle('desktop-translate:get', () => currentText)

  // Con trỏ vào/ra thẻ dịch -> bật/tắt nhận chuột cho popup (vùng ngoài luôn xuyên qua)
  ipcMain.handle('desktop-translate:hover', (_e, interactive: boolean) => {
    if (popupWin && !popupWin.isDestroyed()) {
      popupWin.setIgnoreMouseEvents(!interactive, { forward: true })
    }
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

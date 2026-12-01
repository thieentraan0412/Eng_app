import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

interface Cred {
  email: string
  password: string
}

interface SaveEntry {
  word: string
  meaning: string
  phonetic?: string
  pos?: string // từ loại người dùng đã chọn (n, v, adj…)
  deckId?: string // bộ từ người dùng chọn để lưu vào
}

// "Nhắc chép câu": preload chỉ chuyển tiếp — kiểu đầy đủ ở src/vite-env.d.ts
type SentenceReminderContent = Record<string, unknown>
type SentenceReminderProgress = Record<string, unknown>

type UpdateStatus =
  | { state: 'checking' | 'none' }
  | { state: 'available' | 'ready'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'error'; message: string }

// Cầu nối an toàn giữa Renderer (React) và Main.
// Renderer chỉ gọi được đúng các hàm expose ở đây (contextIsolation bật).
contextBridge.exposeInMainWorld('api', {
  // Kiểm tra trạng thái kết nối
  netStatus: (): Promise<{ online: boolean }> => ipcRenderer.invoke('net:status'),

  // Ghi nhớ đăng nhập (mã hóa bằng safeStorage)
  saveCred: (data: Cred): Promise<boolean> => ipcRenderer.invoke('cred:save', data),
  loadCred: (): Promise<Cred | null> => ipcRenderer.invoke('cred:load'),
  clearCred: (): Promise<boolean> => ipcRenderer.invoke('cred:clear'),

  // ----- Cập nhật ứng dụng -----
  checkUpdate: (): Promise<unknown> => ipcRenderer.invoke('update:check'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),
  appVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  getUpdateStatus: (): Promise<UpdateStatus | null> => ipcRenderer.invoke('update:get-status'),
  onUpdateStatus: (cb: (status: UpdateStatus) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, status: UpdateStatus) => cb(status)
    ipcRenderer.on('update:status', handler)
    return () => ipcRenderer.removeListener('update:status', handler)
  },

  // ----- Cửa sổ: luôn nổi trên cùng + thu gọn kiểu hình-trong-hình -----
  setAlwaysOnTop: (on: boolean): Promise<boolean> => ipcRenderer.invoke('window:always-on-top', on),
  setAlwaysOnTopHotkey: (accel: string): Promise<boolean> =>
    ipcRenderer.invoke('window:always-on-top-hotkey:set', accel),
  onAlwaysOnTopState: (cb: (on: boolean) => void): (() => void) => {
    const h = (_event: IpcRendererEvent, on: boolean) => cb(on)
    ipcRenderer.on('window:always-on-top-state', h)
    return () => ipcRenderer.removeListener('window:always-on-top-state', h)
  },
  setMiniWindow: (on: boolean): Promise<boolean> => ipcRenderer.invoke('window:mini', on),
  getWindowState: (): Promise<{ alwaysOnTop: boolean; mini: boolean }> =>
    ipcRenderer.invoke('window:get-state'),
  onWindowState: (cb: (state: { alwaysOnTop: boolean; mini: boolean }) => void): (() => void) => {
    const h = (_event: IpcRendererEvent, state: { alwaysOnTop: boolean; mini: boolean }) =>
      cb(state)
    ipcRenderer.on('window:state', h)
    return () => ipcRenderer.removeListener('window:state', h)
  },

  // ----- Thanh cửa sổ tự vẽ + toàn màn hình -----
  minimizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximize:toggle'),
  getMaximizedWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximized:get'),
  closeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:close'),
  onMaximizedState: (cb: (on: boolean) => void): (() => void) => {
    const h = (_event: IpcRendererEvent, on: boolean) => cb(on)
    ipcRenderer.on('window:maximized-state', h)
    return () => ipcRenderer.removeListener('window:maximized-state', h)
  },
  onWindowChromeToggle: (cb: () => void): (() => void) => {
    const h = () => cb()
    ipcRenderer.on('window:chrome-toggle', h)
    return () => ipcRenderer.removeListener('window:chrome-toggle', h)
  },
  getFullScreen: (): Promise<boolean> => ipcRenderer.invoke('window:fullscreen:get'),
  toggleFullScreen: (next?: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:fullscreen:toggle', next),
  onFullScreenState: (cb: (on: boolean) => void): (() => void) => {
    const h = (_event: IpcRendererEvent, on: boolean) => cb(on)
    ipcRenderer.on('window:fullscreen-state', h)
    return () => ipcRenderer.removeListener('window:fullscreen-state', h)
  },
  // ----- Dịch nhanh toàn màn hình -----
  // (Cửa sổ chính) Bật/tắt tính năng tô-chữ-để-dịch trên toàn desktop
  setDesktopTranslate: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('desktop-translate:set', enabled),
  // (Cửa sổ chính) Phạm vi bôi chữ để dịch: toàn bộ máy hoặc chỉ trong EngMaster
  setDesktopTranslateScope: (scope: 'system' | 'app'): Promise<'system' | 'app'> =>
    ipcRenderer.invoke('desktop-translate:scope', scope),
  // (Cửa sổ chính) Nghe yêu cầu "Lưu vào bộ từ" đến từ popup toàn cục (kèm bộ từ đã chọn)
  onQuickSave: (cb: (payload: { entry: SaveEntry; deckId?: string }) => void): (() => void) => {
    const h = (_e: IpcRendererEvent, payload: { entry: SaveEntry; deckId?: string }) => cb(payload)
    ipcRenderer.on('vocab:quick-save', h)
    return () => ipcRenderer.removeListener('vocab:quick-save', h)
  },
  // (Cửa sổ chính) Đặt phím tắt toàn cục bật/tắt dịch nhanh (accel rỗng = gỡ bỏ)
  setTranslateHotkey: (accel: string): Promise<boolean> => ipcRenderer.invoke('hotkey:set', accel),
  // (Cửa sổ chính) Nghe trạng thái dịch nhanh đổi do phím tắt (để lưu cài đặt + toast)
  onDesktopTranslateState: (cb: (enabled: boolean) => void): (() => void) => {
    const h = (_e: IpcRendererEvent, on: boolean) => cb(on)
    ipcRenderer.on('desktop-translate:state', h)
    return () => ipcRenderer.removeListener('desktop-translate:state', h)
  },

  // (Cửa sổ popup) Nhận đoạn chữ cần dịch từ main
  // ----- Dịch nhanh bằng bàn phím -----
  setQuickTranslateHotkey: (accel: string): Promise<boolean> =>
    ipcRenderer.invoke('quick-translate:hotkey:set', accel),
  openQuickTranslateWindow: (): Promise<boolean> => ipcRenderer.invoke('quick-translate:open'),
  closeQuickTranslateWindow: (): Promise<boolean> => ipcRenderer.invoke('quick-translate:close'),
  onQuickTranslateFocus: (cb: (seed: string) => void): (() => void) => {
    const h = (_e: IpcRendererEvent, seed: string) => cb(seed ?? '')
    ipcRenderer.on('quick-translate:focus', h)
    return () => ipcRenderer.removeListener('quick-translate:focus', h)
  },
  // (Cửa sổ chính) Báo chữ đang bôi đen để cửa sổ dịch đổ sẵn vào ô nhập
  setQuickTranslateSelection: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('quick-translate:selection', text),
  // (Cửa sổ dịch) Lấy chữ bôi đen còn chờ, dùng cho lần mở đầu tiên
  getQuickTranslateSeed: (): Promise<string> => ipcRenderer.invoke('quick-translate:seed'),

  onDesktopTranslateText: (cb: (text: string) => void): (() => void) => {
    const h = (_e: IpcRendererEvent, text: string) => cb(text)
    ipcRenderer.on('desktop-translate:text', h)
    return () => ipcRenderer.removeListener('desktop-translate:text', h)
  },
  // (Cửa sổ popup) Hỏi đoạn chữ hiện tại ngay khi vừa mount
  requestDesktopText: (): Promise<string> => ipcRenderer.invoke('desktop-translate:get'),
  // (Cửa sổ popup) Con trỏ vào/ra thẻ -> bật/tắt nhận chuột (vùng trong suốt xuyên qua)
  setDesktopHover: (interactive: boolean): Promise<boolean> =>
    ipcRenderer.invoke('desktop-translate:hover', interactive),
  // (Cửa sổ popup) Lưu từ (kèm bộ từ đã chọn) / đóng popup
  saveDesktopTranslate: (entry: SaveEntry, deckId?: string): Promise<boolean> =>
    ipcRenderer.invoke('desktop-translate:save', { entry, deckId }),
  // Đóng popup; trả về true nếu popup đang mở
  closeDesktopTranslate: (): Promise<boolean> => ipcRenderer.invoke('desktop-translate:close'),
  // (Thẻ Nhắc chép câu) Báo chữ vừa bôi -> main hiện popup dịch tại con trỏ khi hook
  // chuột toàn cục không chạy (phạm vi "chỉ trong EngMaster"). true = đã hiện popup.
  showDesktopTranslateText: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('desktop-translate:show-text', text),

  // ----- Nhắc chép câu: thẻ luyện câu nổi trên mọi ứng dụng -----
  // (Cửa sổ chính) Bật/tắt + thời lượng chờ/hiện mỗi lượt
  setSentenceReminder: (opts: {
    enabled: boolean
    intervalMs?: number
    displayMs?: number
  }): Promise<boolean> => ipcRenderer.invoke('sentence-reminder:set', opts),
  // (Cửa sổ chính) Main báo tới lượt -> chọn câu kế tiếp rồi trả lời bằng showSentenceReminder
  onSentenceReminderDue: (cb: (seq: number) => void): (() => void) => {
    const h = (_e: IpcRendererEvent, seq: number) => cb(seq)
    ipcRenderer.on('sentence-reminder:due', h)
    return () => ipcRenderer.removeListener('sentence-reminder:due', h)
  },
  showSentenceReminder: (
    seq: number,
    content: SentenceReminderContent | null,
  ): Promise<boolean> => ipcRenderer.invoke('sentence-reminder:show', seq, content),
  // (Cửa sổ chính) Bài làm trong cửa sổ câu -> lưu lên cloud (cửa sổ chính đã đăng nhập)
  onSentenceReminderProgress: (
    cb: (sentenceId: string, record: SentenceReminderProgress) => void,
  ): (() => void) => {
    const h = (_e: IpcRendererEvent, sentenceId: string, record: SentenceReminderProgress) =>
      cb(sentenceId, record)
    ipcRenderer.on('sentence-reminder:progress', h)
    return () => ipcRenderer.removeListener('sentence-reminder:progress', h)
  },
  // (Cửa sổ câu) Nhận câu cần hiện (null = xoá màn hình) / hỏi lại khi vừa mount / đóng sớm
  onSentenceReminderContent: (
    cb: (content: SentenceReminderContent | null) => void,
  ): (() => void) => {
    const h = (_e: IpcRendererEvent, content: SentenceReminderContent | null) => cb(content)
    ipcRenderer.on('sentence-reminder:content', h)
    return () => ipcRenderer.removeListener('sentence-reminder:content', h)
  },
  getSentenceReminderContent: (): Promise<SentenceReminderContent | null> =>
    ipcRenderer.invoke('sentence-reminder:get'),
  dismissSentenceReminder: (): Promise<boolean> => ipcRenderer.invoke('sentence-reminder:dismiss'),
  // (Cửa sổ câu) Bắt đầu làm -> thôi tự ẩn; báo chiều cao thẻ; gửi bài làm để lưu
  holdSentenceReminder: (): Promise<boolean> => ipcRenderer.invoke('sentence-reminder:hold'),
  resizeSentenceReminder: (height: number): Promise<boolean> =>
    ipcRenderer.invoke('sentence-reminder:resize', height),
  saveSentenceReminderProgress: (
    sentenceId: string,
    record: SentenceReminderProgress,
  ): Promise<boolean> => ipcRenderer.invoke('sentence-reminder:progress', sentenceId, record),
})

// Danh sách các trang trong app + nhãn tiếng Việt cho sidebar
import type { IconName } from '../components/Icon'

export type PageKey =
  | 'dashboard'
  | 'vocabulary'
  | 'flashcard'
  | 'exercise'
  | 'wordrain'
  | 'grammar'
  | 'reading'
  | 'writing'
  | 'sentence'
  | 'mindmap'
  | 'task1'
  | 'task2'
  | 'documents'
  | 'chat'
  | 'usage'
  | 'settings'

export interface NavItem {
  key: PageKey
  label: string
  icon: IconName
  /** Chỉ số hiện bên phải mục: tổng thẻ (cards) hoặc thẻ đến hạn (due) */
  count?: 'cards' | 'due'
  /** Chỉ hiện với tài khoản có trong bảng chat_access */
  needsChatAccess?: boolean
}

// Nhóm theo mockup EngMaster_Redesign: nhóm đầu không có nhãn
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: '',
    items: [{ key: 'dashboard', label: 'Trang chủ', icon: 'home' }],
  },
  {
    label: 'Luyện tập',
    items: [
      { key: 'vocabulary', label: 'Từ vựng', icon: 'layers', count: 'cards' },
      { key: 'flashcard', label: 'Ôn tập', icon: 'repeat', count: 'due' },
      { key: 'exercise', label: 'Bài tập', icon: 'tasks' },
      { key: 'wordrain', label: 'Mưa từ', icon: 'rain' },
      { key: 'grammar', label: 'Ngữ pháp', icon: 'grammar' },
    ],
  },
  {
    label: 'Kỹ năng',
    items: [
      { key: 'reading', label: 'Đọc', icon: 'book' },
      { key: 'writing', label: 'Viết', icon: 'pen' },
      { key: 'task1', label: 'Luyện Task 1', icon: 'bars' },
      { key: 'task2', label: 'Luyện Task 2', icon: 'target' },
      { key: 'sentence', label: 'Chép câu', icon: 'keyboard' },
      { key: 'mindmap', label: 'Tư duy', icon: 'mindmap' },
      { key: 'documents', label: 'Tài liệu', icon: 'file', needsChatAccess: true },
      { key: 'chat', label: 'Trợ lý', icon: 'chat', needsChatAccess: true },
    ],
  },
  {
    label: 'Khác',
    items: [
      { key: 'usage', label: 'Thống kê', icon: 'chart' },
      { key: 'settings', label: 'Cài đặt', icon: 'settings' },
    ],
  },
]

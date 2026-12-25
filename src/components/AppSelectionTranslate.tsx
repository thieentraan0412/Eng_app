import { useEffect } from 'react'
import { hasVietnameseMarks } from '../services/translation'
import { readSelectedText } from '../services/selection'

const DRAG_THRESHOLD = 6 // px, cùng mức với hook chuột toàn cục (electron/globalTranslate.ts)

// (App desktop) Bôi chữ trong cửa sổ chính -> nhờ main hiện đúng biểu tượng + thẻ
// nhiều nguồn như khi bôi ở trình duyệt hay app khác. Hook chuột toàn cục cố ý bỏ
// qua cửa sổ này: ở đây đọc được thẳng vùng chọn, khỏi phải mượn clipboard. Việc
// đóng biểu tượng / thẻ cũng do main lo. Bản web không có main nên dùng TranslatePopup.
export default function AppSelectionTranslate() {
  useEffect(() => {
    let down = { x: 0, y: 0 }
    const onMouseDown = (e: MouseEvent) => {
      down = { x: e.clientX, y: e.clientY }
    }
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return
      // Chỉ kéo bôi hoặc nhấp đúp/ba. Bấm đơn lên vùng đang bôi vẫn đọc ra chữ cũ
      // (trình duyệt bỏ chọn sau mouseup) nên không tính.
      const dragged = Math.hypot(e.clientX - down.x, e.clientY - down.y) >= DRAG_THRESHOLD
      if (!dragged && e.detail < 2) return
      // Bài đọc có khung tra từ riêng (kèm câu ngữ cảnh, tô màu)
      if ((e.target as Element | null)?.closest?.('.reading-text')) return
      const field = document.activeElement
      if (field instanceof HTMLInputElement && field.type === 'password') return
      // Dư 1 ký tự so với giới hạn để main nhận ra đoạn quá dài và bỏ qua, thay vì dịch cụt
      const text = readSelectedText(1001)
      // Giao diện app toàn tiếng Việt: bôi trúng nhãn / nghĩa tiếng Việt thì không bật
      if (!/[A-Za-z]/.test(text) || hasVietnameseMarks(text)) return
      // Mép trên/dưới vùng bôi, để thẻ không che chữ. Chữ trong ô nhập không có
      // khung vùng chọn -> lấy theo quãng kéo chuột.
      const sel = window.getSelection()
      const rect = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null
      const area = rect?.height
        ? { top: rect.top, bottom: rect.bottom }
        : { top: Math.min(down.y, e.clientY) - 12, bottom: Math.max(down.y, e.clientY) + 12 }
      void window.api.showDesktopTranslateText(text, area)
    }
    // capture: có chỗ trong app chặn sự kiện chuột lan lên document
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('mouseup', onMouseUp, true)
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    }
  }, [])
  return null
}

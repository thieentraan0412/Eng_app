// ============================================================
// AiQuotaCard — thẻ "Hạn mức AI còn lại" ở trang Thống kê: Trợ lý còn hỏi được bao nhiêu.
// Chỉ để xem, không chặn gì. Cách tính nằm ở services/aiQuota.ts.
// ============================================================
import { aiQuota, type Quota } from '../services/aiQuota'
import type { AiCall } from '../services/cloud/chatCloud'
import Icon from './Icon'

/** "15:00", "03:10 ngày mai", "22:41 hôm qua", "09:30 ngày 20/12" */
function clock(ts: number, now: number): string {
  const d = new Date(ts)
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days === 0) return time
  if (days === 1) return `${time} ngày mai`
  if (days === -1) return `${time} hôm qua`
  return `${time} ngày ${d.getDate()}/${d.getMonth() + 1}`
}

/** round: số chỉ gần đúng thì làm tròn xuống theo bước này */
function Meter({ name, quota, round = 1, note }: { name: string; quota: Quota; round?: number; note: string }) {
  const left = Math.floor(quota.left / round) * round
  const share = left / quota.limit
  const out = left === 0 || quota.blockedUntil !== null
  const tone = out ? 'red' : share <= 0.2 ? 'amber' : ''
  return (
    <div>
      <div className="us-ai-name">
        {name}
        {tone && <span className={`us-badge ${tone}`}>{out ? 'Tạm hết' : 'Sắp hết'}</span>}
      </div>
      <div className="us-big">
        {left.toLocaleString('vi-VN')} <small>/ {quota.limit.toLocaleString('vi-VN')}</small>
      </div>
      <span className={`us-bar lg ${tone}`}>
        <i style={{ width: `${share * 100}%` }} />
      </span>
      <p className="us-note">{note}</p>
    </div>
  )
}

/** calls = 'setup': database chưa có bảng ai_usage */
export default function AiQuotaCard({ calls }: { calls: AiCall[] | 'setup' }) {
  const now = Date.now()
  const ready = calls !== 'setup' && calls.length > 0
  const { groq, tokens, gemini } = aiQuota(ready ? calls : [], now)
  const back = (q: Quota, otherwise: string) =>
    q.blockedUntil ? `Dùng lại được lúc ${clock(q.blockedUntil, now)}` : q.fullAt <= now ? 'Đang đủ' : otherwise

  return (
    <section className="us-card">
      <div className="us-card-head">
        <h2>
          <Icon name="chat" /> Hạn mức AI còn lại
        </h2>
        {ready && <span className="us-hint">lần gọi cuối: {clock(Date.parse(calls[0].created_at), now)}</span>}
      </div>
      {ready ? (
        <>
          <div className="us-card-body us-ai">
            <Meter
              name="Lượt Groq"
              quota={groq}
              note={back(groq, `Hồi 1 lượt mỗi ${Math.max(1, Math.round(1440 / groq.limit))} phút, đủ lại lúc ${clock(groq.fullAt, now)}`)}
            />
            <Meter
              name="Token Groq"
              quota={tokens}
              round={100}
              note={back(tokens, `Hồi dần, đủ lại lúc ${clock(tokens.fullAt, now)}`)}
            />
            <Meter name="Lượt Gemini" quota={gemini} note={back(gemini, `Đặt lại lúc ${clock(gemini.fullAt, now)}`)} />
          </div>
          <div className="us-foot-note">
            Mỗi lần Trợ lý trả lời hoặc chấm bài thường tốn 1 lượt. Groq hết lượt hoặc hết token thì tự chuyển sang
            Gemini. Token và lượt Gemini do app tự đếm nên chỉ gần đúng.
          </div>
        </>
      ) : (
        <div className="us-card-body">
          <p className="us-ai-setup">
            {calls === 'setup' ? (
              <>
                Chưa bật. Chạy lại <code>supabase/chatbot.sql</code> trong SQL Editor, rồi dán lại{' '}
                <code>supabase/chat-dashboard.js</code> vào hàm <code>chat</code> trên Supabase.
              </>
            ) : (
              <>
                Chưa ghi nhận lượt gọi AI nào. Nhắn Trợ lý một tin để bắt đầu đếm; đã nhắn mà vẫn trống thì dán lại{' '}
                <code>supabase/chat-dashboard.js</code> vào hàm <code>chat</code> trên Supabase.
              </>
            )}
          </p>
        </div>
      )}
    </section>
  )
}

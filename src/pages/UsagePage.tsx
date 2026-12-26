import { useEffect, useState } from 'react'
import { CloudApi, type DbStats } from '../services/cloud/CloudApiClient'
import { hasChatAccess, listAiCalls, type AiCall } from '../services/cloud/chatCloud'
import { errText, isMissingSchema } from '../services/cloud/cloudError'
import AiQuotaCard from '../components/AiQuotaCard'
import Icon from '../components/Icon'
import '../styles/usage.css'

// Hạn mức gói Supabase Free
const DB_FREE_BYTES = 500 * 1024 * 1024 // 500 MB

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export default function UsagePage() {
  const [db, setDb] = useState<DbStats | null>(null)
  // null: tài khoản không có Trợ lý; 'setup': chưa chạy bản chatbot.sql có bảng ai_usage
  const [aiCalls, setAiCalls] = useState<AiCall[] | 'setup' | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = async () => {
    setLoading(true)
    setError(null)
    hasChatAccess()
      .then((ok) => (ok ? listAiCalls() : null))
      .then(setAiCalls)
      .catch((e) => setAiCalls(isMissingSchema(e, 'ai_usage') ? 'setup' : null))
    try {
      setDb(await CloudApi.getDbStats())
    } catch (e) {
      setError(errText(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  const dbPct = db ? Math.min(100, (db.db_size_bytes / DB_FREE_BYTES) * 100) : 0
  const totalRows = db ? Object.values(db.tables).reduce((a, b) => a + b, 0) : 0

  return (
    <div className="page usage-page">
      <div className="us-head">
        <div>
          <h1>Thống kê</h1>
          <p>Hạn mức AI và dung lượng lưu trữ.</p>
        </div>
        <button className="us-btn" onClick={refresh} disabled={loading}>
          <Icon name="refresh" /> {loading ? 'Đang tải…' : 'Làm mới'}
        </button>
      </div>

      {error && <div className="us-error">Không tải được thống kê: {error}</div>}

      {aiCalls && <AiQuotaCard calls={aiCalls} />}

      <section className="us-card">
        <div className="us-card-head">
          <h2>
            <Icon name="database" /> Dung lượng Database
          </h2>
        </div>
        <div className="us-card-body">
          <div className="us-big-row">
            <span className="us-big">
              {db ? fmtBytes(db.db_size_bytes) : '—'} <small>đã dùng</small>
            </span>
            <span className="us-hint">/ 500 MB</span>
          </div>
          <span className="us-bar lg">
            <i style={{ width: `${dbPct}%` }} />
          </span>
          <p className="us-note">
            Đã dùng {dbPct.toFixed(1)}% hạn mức miễn phí ·{' '}
            {totalRows.toLocaleString('vi-VN')} bản ghi
          </p>
        </div>
      </section>
    </div>
  )
}

// Kiểm phần tính lượt AI còn lại của trang Thống kê (không cần mạng).
// Chạy:  node --test scripts/chatbot-eval/quota.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aiQuota } from '../../src/services/aiQuota.ts'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const NOW = Date.parse('2026-12-25T10:05:00+07:00')
const call = (ago, more = {}) => ({
  created_at: new Date(NOW - ago).toISOString(), provider: 'groq', model: 'openai/gpt-oss-120b',
  error: null, tokens: null, day_limit: null, day_left: null, retry_at: null, ...more,
})
const groq = (ago, left, more = {}) => call(ago, { day_limit: 100, day_left: left, ...more })
const gemini = (ago, more = {}) => call(ago, { provider: 'gemini', model: 'gemini-3.5-flash-lite', ...more })
const at = (iso) => Date.parse(iso)

test('Groq: lấy đúng số vừa báo, rồi hồi đều 1 lượt mỗi 14,4 phút', () => {
  const q = (ago, left) => aiQuota([groq(ago, left)], NOW).groq
  assert.deepEqual(q(0, 63), { left: 63, limit: 100, fullAt: NOW + 37 * 14.4 * MIN, blockedUntil: null })
  assert.equal(q(14 * MIN, 63).left, 63)
  assert.equal(q(15 * MIN, 63).left, 64)
  assert.equal(q(6 * HOUR, 63).left, 88)
  assert.deepEqual([q(9 * HOUR, 63).left, q(9 * HOUR, 63).fullAt], [100, NOW]) // đã hồi đủ, không vượt hạn mức
  assert.equal(q(30 * DAY, 0).left, 100) // lâu không dùng
  assert.equal(q(-5 * MIN, 63).left, 63) // đồng hồ máy chạy chậm hơn máy chủ
})

test('Groq: lần gọi mới nhất không có số (mất mạng) thì dùng số gần nhất có; hạn mức đổi theo Groq báo', () => {
  assert.equal(aiQuota([call(0, { error: 'network' }), groq(0, 40), groq(HOUR, 90)], NOW).groq.left, 40)
  assert.deepEqual(aiQuota([groq(0, 900, { day_limit: 1000 })], NOW).groq.limit, 1000)
})

test('Groq không báo số nào: tự đếm từng lần gọi', () => {
  assert.equal(aiQuota([call(0), call(0), call(0)], NOW).groq.left, 97)
})

test('token: khớp cách Groq tính trong thông báo lỗi thật', () => {
  // "Limit 200000, Used 193487, Requested 7464. Please try again in 6m50.832s"
  const wait = 6 * MIN + 50_832
  const left = (after) => aiQuota([groq(after, 50, { tokens: 193_487 })], NOW).tokens.left
  assert.ok(left(wait - 1000) < 7464 && left(wait + 1000) >= 7464)
})

test('token: cộng dồn nhiều lượt và hồi dần, kể cả lượt chấm bị bỏ', () => {
  const calls = [groq(0, 60, { tokens: 3000 }), groq(HOUR, 61, { tokens: 5000, error: 'bad_json' }), groq(2 * HOUR, 62, { tokens: 20_000 })]
  // 20000 → 1 giờ hồi 8333 → 11667 + 5000 → 1 giờ hồi 8333 → 8333 + 3000 = 11333
  assert.equal(aiQuota(calls, NOW).tokens.left, 200_000 - 11_334)
  assert.equal(aiQuota([groq(DAY, 5, { tokens: 199_000 })], NOW).tokens.left, 200_000)
})

test('bị từ chối: phân biệt hết lượt với hết token, hết giờ chờ thì thôi', () => {
  const no = (left, wait) => groq(MIN, left, { error: 'http_429', retry_at: new Date(NOW + wait).toISOString() })
  let q = aiQuota([no(0, 13 * MIN), groq(HOUR, 1)], NOW)
  assert.deepEqual([q.groq.left, q.groq.blockedUntil, q.tokens.blockedUntil], [0, NOW + 13 * MIN, null])
  q = aiQuota([no(40, 7 * MIN)], NOW)
  assert.deepEqual([q.groq.left, q.groq.blockedUntil, q.tokens.blockedUntil], [40, null, NOW + 7 * MIN])
  q = aiQuota([no(40, -1)], NOW)
  assert.deepEqual([q.groq.blockedUntil, q.tokens.blockedUntil], [null, null])
  assert.equal(aiQuota([groq(0, 39), no(40, 7 * MIN)], NOW).tokens.blockedUntil, null) // sau đó gọi được rồi
})

test('Gemini: đếm từ nửa đêm giờ Thái Bình Dương (15:00 giờ Việt Nam mùa đông, 14:00 mùa hè)', () => {
  // 10:05 sáng 25/12 ở Việt Nam: mốc gần nhất là 15:00 ngày 24
  const calls = [gemini(0), gemini(MIN, { error: 'http_503' }), gemini(2 * MIN, { error: 'http_429' }), gemini(19 * HOUR), gemini(20 * HOUR)]
  const q = aiQuota(calls, NOW).gemini
  assert.deepEqual([q.left, q.limit, q.fullAt], [500 - 3, 500, at('2026-12-25T15:00:00+07:00')])
  assert.equal(aiQuota([], at('2026-07-01T14:00:00+07:00')).gemini.fullAt, at('2026-07-02T14:00:00+07:00'))
  assert.equal(aiQuota([], at('2026-07-01T13:59:59.500+07:00')).gemini.fullAt, at('2026-07-01T14:00:00+07:00'))
})

test('Gemini hết lượt ngày: còn 0 tới lúc đặt lại, nhớ hạn mức thật Google báo', () => {
  const out = gemini(MIN, { error: 'http_429', day_limit: 250, day_left: 0, retry_at: '2026-12-25T08:00:00Z' })
  const q = aiQuota([out, gemini(HOUR)], NOW).gemini
  assert.deepEqual([q.left, q.limit, q.blockedUntil], [0, 250, at('2026-12-25T15:00:00+07:00')])
  const later = aiQuota([out, gemini(HOUR)], at('2026-12-25T15:00:01+07:00')).gemini
  assert.deepEqual([later.left, later.limit, later.blockedUntil], [250, 250, null])
})

test('chưa gọi lần nào hoặc đổi model: không lỗi, không lẫn số của model cũ', () => {
  const q = aiQuota([], NOW)
  assert.deepEqual([q.groq.left, q.tokens.left, q.gemini.left], [100, 200_000, 500])
  const m = aiQuota([groq(0, 990, { model: 'moi', day_limit: 1000, tokens: 10 }), groq(MIN, 3, { tokens: 190_000 })], NOW)
  assert.deepEqual([m.groq.left, m.groq.limit, m.tokens.left], [990, 1000, 199_990])
})

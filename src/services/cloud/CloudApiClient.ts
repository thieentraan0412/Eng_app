import { supabase } from './supabaseClient'
import type { Session, User } from '@supabase/supabase-js'
import { nextSrs, type Rating } from '../srs'

// ============================================================
// CloudApiClient — điểm truy cập duy nhất tới dữ liệu Cloud.
// Mọi đọc/ghi dữ liệu người dùng đi qua đây (không có CSDL cục bộ).
// RLS ở Postgres tự lọc theo user đang đăng nhập.
// ============================================================

export interface Deck {
  id: string
  user_id: string
  name: string
  description: string | null
  created_at: string
  updated_at: string
}

export interface Card {
  id: string
  user_id: string
  deck_id: string
  word: string
  meaning: string | null
  phonetic: string | null
  example: string | null
  collocation: string | null
  pattern: string | null
  pos: string | null
  srs_interval: number
  srs_ease: number
  srs_due_date: string
  srs_reps: number
}

export interface NewCard {
  word: string
  meaning?: string
  phonetic?: string
  example?: string
  collocation?: string
  pattern?: string
  pos?: string
}

export interface Lesson {
  id: string
  user_id: string
  title: string
  content: string | null
  level: string | null
  created_at: string
}

export type QuestionType = 'mcq' | 'fill_blank'

export interface Question {
  id: string
  user_id: string
  lesson_id: string
  type: QuestionType
  prompt: string
  options: string[] | null
  correct_answer: string | null
  explanation: string | null
}

export interface NewQuestion {
  type: QuestionType
  prompt: string
  options?: string[]
  correct_answer: string
  explanation?: string
}

// Vùng bôi màu trong bài đọc — tính theo offset ký tự trong content
export interface ReadingHighlight {
  note?: string // ghi chú gắn với vùng bôi (lưu chung trong jsonb highlights)
  start: number
  end: number
  color: string
}

export interface Reading {
  id: string
  user_id: string
  title: string
  content: string | null
  level: string | null
  highlights: ReadingHighlight[] | null
  finished_at: string | null // thời điểm đánh dấu đã đọc xong; null = chưa xong
  created_at: string
}

export interface Writing {
  id: string
  user_id: string
  title: string | null
  content: string | null
  word_count: number
  topic: string | null
  created_at: string
  updated_at: string
}

// ---------- Luyện Task 2: mỗi bài một dòng, data là trạng thái của trang ----------
export interface Task2Essay {
  id: string
  user_id: string
  title: string | null
  data: unknown
  created_at: string
  updated_at: string
}

// ---------- Luyện Task 1: cùng cấu trúc với Luyện Task 2, bảng riêng task1_essays ----------
export type Task1Essay = Task2Essay

// ---------- Game gõ (Mưa từ): mỗi lượt chơi một dòng — supabase/typing_sessions.sql ----------
export interface TypingSession {
  id: string
  user_id: string
  game: string
  mode: string
  source_kind: string
  source_key: string
  source_label: string | null
  score: number
  words: number
  missed_count: number
  max_combo: number
  level: number
  wpm: number
  accuracy: number | null
  duration_ms: number
  data: unknown
  created_at: string
}
export type NewTypingSession = Omit<TypingSession, 'id' | 'user_id' | 'created_at'>
const TYPING_COLS =
  'id, user_id, game, mode, source_kind, source_key, source_label, score, words, missed_count, max_combo, level, wpm, accuracy, duration_ms, data, created_at'

// ---------- Chép câu: thư mục / câu / bài làm ----------
export interface CloudSentenceFolder {
  id: string
  user_id: string
  name: string
  position?: number | null // thiếu khi DB chưa chạy supabase/sentence_folder_position.sql
  created_at: string
  updated_at: string
}

export interface CloudSentence {
  id: string
  user_id: string
  folder_id: string
  vi: string
  en: string | null
  alt_answers: string[] | null
  hints: string[] | null
  level: string | null
  topic: string | null
  created_at: string
}

export interface NewCloudSentence {
  vi: string
  en?: string
  alt_answers?: string[]
  hints?: string[]
  level?: string
  topic?: string
}

export type SentenceStatus = 'correct' | 'close' | 'wrong'

export interface CloudSentenceProgress {
  id: string
  user_id: string
  sentence_id: string
  answer: string
  status: SentenceStatus | null
  score: number | null
  revealed: boolean
  updated_at: string
}

export interface ProgressInput {
  answer: string
  status?: SentenceStatus | null
  score?: number | null
  revealed?: boolean
}

export interface DbStats {
  db_size_bytes: number
  tables: Record<string, number>
}

// Một ngày trong bảng study_stats (thống kê học tập theo ngày)
export interface StudyStat {
  date: string
  cards_reviewed: number
  minutes_studied: number
  new_words: number
  quizzes_done: number
}

// Cộng dồn thống kê cho HÔM NAY (gọi bump_study_stats)
export interface StatsDelta {
  cards?: number
  minutes?: number
  newWords?: number
  quizzes?: number
}

// Tỷ lệ nhớ (retention) tính từ review_logs trong N ngày
export interface Retention {
  total: number // tổng lượt ôn
  kept: number // lượt KHÔNG bấm "Lại" (again)
  rate: number // kept / total (0..1); 0 khi chưa có lượt nào
  byRating: Record<Rating, number>
}

// Số thẻ đến hạn theo từng ngày (dự báo lịch ôn)
export interface DueBucket {
  date: string // YYYY-MM-DD; '' = đã quá hạn (gộp)
  label: string // nhãn hiển thị (Quá hạn / Hôm nay / T4…)
  count: number
}

// Thống kê 1 bộ từ cho trang Thống kê
export interface DeckStat {
  deck_id: string
  name: string
  total: number // tổng số thẻ
  learned: number // số thẻ đã ôn ≥ 1 lần (srs_reps > 0)
  due: number // số thẻ đến hạn hôm nay
}

function today(): string {
  return localDay()
}

// Ngày YYYY-MM-DD theo GIỜ ĐỊA PHƯƠNG cách hôm nay `offset` ngày
function localDay(offset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

// Chuẩn hóa 1 câu (app) -> hàng insert vào bảng sentences
function toSentenceRow(userId: string, folderId: string, s: NewCloudSentence) {
  return {
    user_id: userId,
    folder_id: folderId,
    vi: s.vi,
    en: s.en ?? null,
    alt_answers: s.alt_answers ?? null,
    hints: s.hints ?? null,
    level: s.level ?? null,
    topic: s.topic ?? null,
  }
}

// ---------- Ngữ pháp ----------
export interface CloudGrammarFormula {
  form: string
  structure: string
  example: string
}
export interface CloudGrammarUse {
  name: string
  sample: string
  note: string
}
export interface CloudGrammarTrap {
  wrong: string
  right: string
  why: string
}
export interface CloudGrammarCompare {
  with: string
  rows: { key: string; other: string; self: string }[]
}

export interface NewCloudGrammarTopic {
  /** slug chủ điểm dựng sẵn mà bản này thay thế · null = chủ điểm tự soạn */
  source_key: string | null
  name: string
  name_en: string | null
  level: string
  topic_group: string | null
  description: string | null
  icon: string
  tags: string[]
  signals: string[]
  formulas: CloudGrammarFormula[]
  uses: CloudGrammarUse[]
  traps: CloudGrammarTrap[]
  compare: CloudGrammarCompare | null
}

export interface CloudGrammarTopic extends NewCloudGrammarTopic {
  id: string
  user_id: string
  created_at: string
  updated_at: string
}

export type GrammarItemKind = 'cloze' | 'mcq' | 'correct' | 'transform'

export interface NewCloudGrammarItem {
  kind: GrammarItemKind
  prompt: string
  answers: string[]
  options: string[] | null
  tokens: string[] | null
  err_index: number | null
  cue: string | null
  explain: string | null
  error_tag: string | null
}

export interface CloudGrammarItem extends NewCloudGrammarItem {
  id: string
  user_id: string
  topic_id: string
  created_at: string
}

export interface NewCloudGrammarProgress {
  topic_key: string
  attempts: number
  correct: number
  mastery: number
  srs_interval: number
  srs_due_date: string
  last_studied: string | null
  /** người dùng tự đánh dấu "đã học" — cột thêm sau, DB cũ chưa có */
  learned?: boolean
}

export interface CloudGrammarProgress extends NewCloudGrammarProgress {
  id: string
  user_id: string
  updated_at: string
}

export interface NewCloudGrammarError {
  topic_key: string
  topic_name: string
  level: string | null
  error_tag: string
  item_ref: string | null
  wrong_text: string
  right_text: string
  hit_count: number
  stage: number
  status: 'active' | 'resolved'
  due_date: string
}

export interface CloudGrammarError extends NewCloudGrammarError {
  id: string
  user_id: string
  first_seen: string
  last_seen: string
}

// Supabase (PostgREST) chỉ trả tối đa 1000 dòng mỗi truy vấn. Các hàm ĐẾM
// lấy toàn bộ dòng của user rồi gộp ở client, nên khi kho vượt 1000 câu sẽ
// đếm thiếu (thẻ thư mục hiện "0 câu"). Helper này lật trang bằng .range()
// cho đến khi hết dữ liệu.
const PAGE_SIZE = 1000
async function fetchAllRows<T>(
  makeQuery: () => {
    range: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>
  },
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await makeQuery().range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE_SIZE) break
  }
  return out
}

export const CloudApi = {
  // ---------- Auth ----------
  async signUp(email: string, password: string) {
    const { data, error } = await supabase.auth.signUp({ email, password })
    if (error) throw error
    return data
  },

  async signIn(email: string, password: string): Promise<Session | null> {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    return data.session
  },

  async signOut(): Promise<void> {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  },

  async currentUser(): Promise<User | null> {
    const { data } = await supabase.auth.getUser()
    return data.user
  },

  // ---------- Decks (bộ từ) ----------
  async listDecks(): Promise<Deck[]> {
    const { data, error } = await supabase
      .from('decks')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as Deck[]
  },

  async createDeck(name: string, description = ''): Promise<Deck> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('decks')
      .insert({ user_id: user.id, name, description })
      .select()
      .single()
    if (error) throw error
    return data as Deck
  },

  async deleteDeck(deckId: string): Promise<void> {
    const { error } = await supabase
      .from('decks')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', deckId)
    if (error) throw error
  },

  // Đổi tên (tiêu đề) bộ từ
  async renameDeck(deckId: string, name: string): Promise<Deck> {
    const { data, error } = await supabase
      .from('decks')
      .update({ name, updated_at: new Date().toISOString() })
      .eq('id', deckId)
      .select()
      .single()
    if (error) throw error
    return data as Deck
  },

  // ---------- Cards (thẻ từ) ----------
  async listCards(deckId: string): Promise<Card[]> {
    const { data, error } = await supabase
      .from('cards')
      .select('*')
      .eq('deck_id', deckId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as Card[]
  },

  async createCard(deckId: string, card: NewCard): Promise<Card> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('cards')
      .insert({
        user_id: user.id,
        deck_id: deckId,
        word: card.word,
        meaning: card.meaning ?? null,
        phonetic: card.phonetic ?? null,
        example: card.example ?? null,
        collocation: card.collocation ?? null,
        pattern: card.pattern ?? null,
        pos: card.pos ?? null,
      })
      .select()
      .single()
    if (error) throw error
    return data as Card
  },

  // Sửa toàn bộ nội dung một thẻ (trang Từ vựng — nút Sửa)
  async updateCard(cardId: string, fields: NewCard): Promise<Card> {
    const { data, error } = await supabase
      .from('cards')
      .update({
        word: fields.word,
        meaning: fields.meaning ?? null,
        phonetic: fields.phonetic ?? null,
        example: fields.example ?? null,
        collocation: fields.collocation ?? null,
        pattern: fields.pattern ?? null,
        pos: fields.pos ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', cardId)
      .select()
      .single()
    if (error) throw error
    return data as Card
  },

  // Cập nhật câu ví dụ của một thẻ (dùng khi thêm ví dụ lúc ôn tập)
  async updateCardExample(cardId: string, example: string): Promise<Card> {
    const { data, error } = await supabase
      .from('cards')
      .update({ example })
      .eq('id', cardId)
      .select()
      .single()
    if (error) throw error
    return data as Card
  },

  async deleteCard(cardId: string): Promise<void> {
    const { error } = await supabase
      .from('cards')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', cardId)
    if (error) throw error
  },

  // Chuyển nhiều thẻ sang bộ khác: chỉ đổi bộ, giữ nguyên nội dung và lịch ôn.
  // Id nằm trên địa chỉ của yêu cầu -> chia đợt để địa chỉ không quá dài.
  async moveCards(cardIds: string[], toDeckId: string): Promise<void> {
    for (let i = 0; i < cardIds.length; i += 100) {
      const { error } = await supabase
        .from('cards')
        .update({ deck_id: toDeckId, updated_at: new Date().toISOString() })
        .in('id', cardIds.slice(i, i + 100))
      if (error) throw error
    }
  },

  async getDueCards(deckId: string): Promise<Card[]> {
    const { data, error } = await supabase
      .from('cards')
      .select('*')
      .eq('deck_id', deckId)
      .is('deleted_at', null)
      .lte('srs_due_date', today())
      .order('srs_due_date', { ascending: true })
    if (error) throw error
    return data as Card[]
  },

  // Ôn 1 thẻ: tính SRS mới, cập nhật card + ghi review_log
  async reviewCard(card: Card, rating: Rating): Promise<Card> {
    const next = nextSrs(card, rating)
    const { data, error } = await supabase
      .from('cards')
      .update(next)
      .eq('id', card.id)
      .select()
      .single()
    if (error) throw error

    await supabase.from('review_logs').insert({
      user_id: card.user_id,
      card_id: card.id,
      rating,
      interval_after: next.srs_interval,
    })

    return data as Card
  },

  // ---------- Lessons (bài ngữ pháp) ----------
  async listLessons(): Promise<Lesson[]> {
    const { data, error } = await supabase
      .from('lessons')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as Lesson[]
  },

  async createLesson(title: string, content = '', level = ''): Promise<Lesson> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('lessons')
      .insert({ user_id: user.id, title, content, level })
      .select()
      .single()
    if (error) throw error
    return data as Lesson
  },

  async deleteLesson(id: string): Promise<void> {
    const { error } = await supabase
      .from('lessons')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // ---------- Questions (câu hỏi bài tập) ----------
  async listQuestions(lessonId: string): Promise<Question[]> {
    const { data, error } = await supabase
      .from('questions')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('id', { ascending: true })
    if (error) throw error
    return data as Question[]
  },

  async createQuestion(lessonId: string, q: NewQuestion): Promise<Question> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('questions')
      .insert({
        user_id: user.id,
        lesson_id: lessonId,
        type: q.type,
        prompt: q.prompt,
        options: q.options ?? null,
        correct_answer: q.correct_answer,
        explanation: q.explanation ?? null,
      })
      .select()
      .single()
    if (error) throw error
    return data as Question
  },

  async deleteQuestion(id: string): Promise<void> {
    const { error } = await supabase.from('questions').delete().eq('id', id)
    if (error) throw error
  },

  // ---------- Readings (bài đọc) ----------
  async listReadings(): Promise<Reading[]> {
    const { data, error } = await supabase
      .from('readings')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as Reading[]
  },

  async createReading(title: string, content: string, level = ''): Promise<Reading> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('readings')
      .insert({ user_id: user.id, title, content, level })
      .select()
      .single()
    if (error) throw error
    return data as Reading
  },

  async deleteReading(id: string): Promise<void> {
    const { error } = await supabase
      .from('readings')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // Lưu các vùng bôi màu của bài đọc.
  // Dùng .select() để BIẾT CHẮC có dòng nào được ghi hay không: khi thiếu cột
  // `highlights` trong DB, hoặc RLS chặn (không phải bài của mình), Postgres
  // không báo lỗi mà chỉ trả về 0 dòng -> phải tự ném lỗi, nếu không vùng bôi
  // sẽ "biến mất" khi đăng nhập lại ở máy/web khác.
  async updateReadingHighlights(id: string, highlights: ReadingHighlight[]): Promise<void> {
    const { data, error } = await supabase
      .from('readings')
      .update({ highlights })
      .eq('id', id)
      .select('id')
    if (error) throw error
    if (!data?.length) {
      throw new Error(
        'Không ghi được vùng bôi lên cloud (không tìm thấy bài đọc hoặc không có quyền sửa).',
      )
    }
  },

  // Đánh dấu / bỏ đánh dấu "đã đọc xong". Trả về mốc thời gian đã ghi (null nếu bỏ).
  async setReadingFinished(id: string, finished: boolean): Promise<string | null> {
    const finishedAt = finished ? new Date().toISOString() : null
    const { data, error } = await supabase
      .from('readings')
      .update({ finished_at: finishedAt })
      .eq('id', id)
      .select('finished_at')
    if (error) throw error
    if (!data?.length) {
      throw new Error(
        'Không lưu được trạng thái đã đọc xong (không tìm thấy bài đọc hoặc không có quyền sửa).',
      )
    }
    return (data[0] as { finished_at: string | null }).finished_at
  },

  // ---------- Writings (bài viết) ----------
  async listWritings(): Promise<Writing[]> {
    const { data, error } = await supabase
      .from('writings')
      .select('*')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
    if (error) throw error
    return data as Writing[]
  },

  async createWriting(
    title: string,
    content: string,
    wordCount: number,
    topic = '',
  ): Promise<Writing> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('writings')
      .insert({ user_id: user.id, title, content, word_count: wordCount, topic: topic || null })
      .select()
      .single()
    if (error) throw error
    return data as Writing
  },

  async updateWriting(
    id: string,
    title: string,
    content: string,
    wordCount: number,
    topic = '',
  ): Promise<Writing> {
    const { data, error } = await supabase
      .from('writings')
      .update({
        title,
        content,
        word_count: wordCount,
        topic: topic || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error
    return data as Writing
  },

  async deleteWriting(id: string): Promise<void> {
    const { error } = await supabase
      .from('writings')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // ---------- Luyện Task 2 (đồng bộ mọi thiết bị) ----------
  // data là jsonb do trang Luyện Task 2 tự định nghĩa — API không cần hiểu cấu trúc
  async listTask2Essays(): Promise<Task2Essay[]> {
    const { data, error } = await supabase
      .from('task2_essays')
      .select('id, user_id, title, data, created_at, updated_at')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
    if (error) throw error
    return data as Task2Essay[]
  },

  async createTask2Essay(title: string, payload: unknown): Promise<Task2Essay> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('task2_essays')
      .insert({ user_id: user.id, title, data: payload })
      .select('id, user_id, title, data, created_at, updated_at')
      .single()
    if (error) throw error
    return data as Task2Essay
  },

  async updateTask2Essay(id: string, title: string, payload: unknown): Promise<Task2Essay> {
    const { data, error } = await supabase
      .from('task2_essays')
      .update({ title, data: payload, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, user_id, title, data, created_at, updated_at')
      .single()
    if (error) throw error
    return data as Task2Essay
  },

  async deleteTask2Essay(id: string): Promise<void> {
    const { error } = await supabase
      .from('task2_essays')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // ---------- Cài đặt theo tài khoản (bảng settings — mỗi tài khoản 1 dòng) ----------
  // "Tự động hiển thị câu chép": bộ đang dùng + câu hiện gần nhất, để bản cài,
  // bản dev, máy khác và web cùng thấy một chỗ. Cột chưa có (chưa chạy
  // supabase/sentence_reminder_place.sql) -> ném lỗi, phía gọi giữ bản trên máy.
  async getSentenceReminderPlace(): Promise<unknown> {
    const { data, error } = await supabase
      .from('settings')
      .select('sentence_reminder')
      .maybeSingle()
    if (error) throw error
    return (data as { sentence_reminder: unknown } | null)?.sentence_reminder ?? null
  },

  async saveSentenceReminderPlace(place: unknown): Promise<void> {
    // Lấy user từ phiên đang lưu (không gọi mạng) — hàm này chạy sau mỗi lượt hiện câu
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase
      .from('settings')
      .upsert({ user_id: user.id, sentence_reminder: place }, { onConflict: 'user_id' })
    if (error) throw error
  },

  // ---------- Luyện Task 1 (đồng bộ mọi thiết bị) ----------
  async listTask1Essays(): Promise<Task1Essay[]> {
    const { data, error } = await supabase
      .from('task1_essays')
      .select('id, user_id, title, data, created_at, updated_at')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
    if (error) throw error
    return data as Task1Essay[]
  },

  async createTask1Essay(title: string, payload: unknown): Promise<Task1Essay> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('task1_essays')
      .insert({ user_id: user.id, title, data: payload })
      .select('id, user_id, title, data, created_at, updated_at')
      .single()
    if (error) throw error
    return data as Task1Essay
  },

  async updateTask1Essay(id: string, title: string, payload: unknown): Promise<Task1Essay> {
    const { data, error } = await supabase
      .from('task1_essays')
      .update({ title, data: payload, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, user_id, title, data, created_at, updated_at')
      .single()
    if (error) throw error
    return data as Task1Essay
  },

  async deleteTask1Essay(id: string): Promise<void> {
    const { error } = await supabase
      .from('task1_essays')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // ---------- Game gõ (Mưa từ) ----------
  // Bảng chưa có (chưa chạy supabase/typing_sessions.sql) -> ném lỗi; trang tự
  // nhận ra bằng isMissingSchema và vẫn cho chơi, kỷ lục giữ trên máy.
  async saveTypingSession(s: NewTypingSession): Promise<void> {
    // Lấy user từ phiên đang lưu (không gọi mạng) — chạy ngay lúc kết thúc lượt chơi
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('typing_sessions').insert({ ...s, user_id: user.id })
    if (error) throw error
  },

  async listTypingSessions(limit = 10, game = 'rain'): Promise<TypingSession[]> {
    const { data, error } = await supabase
      .from('typing_sessions')
      .select(TYPING_COLS)
      .eq('game', game)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw error
    return data as TypingSession[]
  },

  // Kỷ lục của một (game, kiểu chơi, nguồn từ, tốc độ, số mạng, tăng tốc). Tốc độ, số mạng và
  // tăng tốc (data.ramp: số từ mỗi cấp, 0 = tắt) nằm trong cột data (jsonb). Lượt cũ chưa ghi
  // ramp là lượt tăng tốc mặc định (rampDefault). PostgREST tắt hàm gộp nên lấy dòng điểm cao nhất.
  async bestTypingScore(
    game: string,
    mode: string,
    sourceKey: string,
    speed: string,
    lives: number,
    ramp: number,
    rampDefault: number,
  ): Promise<number | null> {
    let q = supabase
      .from('typing_sessions')
      .select('score')
      .eq('game', game)
      .eq('mode', mode)
      .eq('source_key', sourceKey)
      .eq('data->>speed', speed)
      .eq('data->>lives', String(lives))
    q = ramp === rampDefault ? q.or(`data->>ramp.is.null,data->>ramp.eq.${ramp}`) : q.eq('data->>ramp', String(ramp))
    const { data, error } = await q
      .is('deleted_at', null)
      .order('score', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw error
    return (data as { score: number } | null)?.score ?? null
  },

  // ---------- Chép câu: thư mục ----------
  async listSentenceFolders(): Promise<CloudSentenceFolder[]> {
    const { data, error } = await supabase
      .from('sentence_folders')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
    if (error) throw error
    return data as CloudSentenceFolder[]
  },

  async createSentenceFolder(name: string): Promise<CloudSentenceFolder> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('sentence_folders')
      .insert({ user_id: user.id, name })
      .select()
      .single()
    if (error) throw error
    return data as CloudSentenceFolder
  },

  async renameSentenceFolder(id: string, name: string): Promise<CloudSentenceFolder> {
    const { data, error } = await supabase
      .from('sentence_folders')
      .update({ name, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error
    return data as CloudSentenceFolder
  },

  async deleteSentenceFolder(id: string): Promise<void> {
    const { error } = await supabase
      .from('sentence_folders')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // Lưu vị trí mới (kéo thả) — chỉ gửi các thư mục đổi chỗ
  async setSentenceFolderPositions(rows: { id: string; position: number }[]): Promise<void> {
    const results = await Promise.all(
      rows.map((r) =>
        supabase.from('sentence_folders').update({ position: r.position }).eq('id', r.id),
      ),
    )
    const failed = results.find((r) => r.error)
    if (failed?.error) throw failed.error
  },

  // ---------- Chép câu: câu ----------
  async listSentences(folderId: string): Promise<CloudSentence[]> {
    const { data, error } = await supabase
      .from('sentences')
      .select('*')
      .eq('folder_id', folderId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
    if (error) throw error
    return data as CloudSentence[]
  },

  // Mọi câu của tài khoản (qua nhiều trang nếu > 1000) — cho "Nhắc chép câu" khi
  // chọn "Tất cả thư mục". Câu của thư mục đã xoá mềm vẫn còn: phía gọi tự lọc.
  async listAllSentences(): Promise<CloudSentence[]> {
    return fetchAllRows<CloudSentence>(() =>
      supabase
        .from('sentences')
        .select('*')
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }),
    )
  },

  async createSentence(folderId: string, s: NewCloudSentence): Promise<CloudSentence> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('sentences')
      .insert(toSentenceRow(user.id, folderId, s))
      .select()
      .single()
    if (error) throw error
    return data as CloudSentence
  },

  // Thêm nhiều câu 1 lần (dùng khi nhập Excel) -> trả về số câu đã thêm
  async createSentences(folderId: string, rows: NewCloudSentence[]): Promise<number> {
    if (rows.length === 0) return 0
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const payload = rows.map((s) => toSentenceRow(user.id, folderId, s))
    const { data, error } = await supabase.from('sentences').insert(payload).select('id')
    if (error) throw error
    return data?.length ?? 0
  },

  async updateSentence(id: string, s: NewCloudSentence): Promise<CloudSentence> {
    const { data, error } = await supabase
      .from('sentences')
      .update({
        vi: s.vi,
        en: s.en ?? null,
        alt_answers: s.alt_answers ?? null,
        hints: s.hints ?? null,
        level: s.level ?? null,
        topic: s.topic ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error
    return data as CloudSentence
  },

  async deleteSentence(id: string): Promise<void> {
    const { error } = await supabase
      .from('sentences')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // Đếm số câu theo từng thư mục (cho lưới thẻ ngoài trang chính)
  async countSentencesByFolder(): Promise<Record<string, number>> {
    const rows = await fetchAllRows<{ folder_id: string }>(() =>
      supabase.from('sentences').select('folder_id').is('deleted_at', null),
    )
    const counts: Record<string, number> = {}
    for (const row of rows) {
      counts[row.folder_id] = (counts[row.folder_id] ?? 0) + 1
    }
    return counts
  },

  // Đếm số câu ĐÃ LÀM (đã chấm điểm) theo từng thư mục — cho lưới thẻ trang chính
  async countProgressByFolder(): Promise<Record<string, number>> {
    const rows = await fetchAllRows<{ sentences: { folder_id: string } }>(() =>
      supabase
        .from('sentence_progress')
        .select('sentence_id, sentences!inner(folder_id)')
        .not('status', 'is', null)
        .is('sentences.deleted_at', null),
    )
    const counts: Record<string, number> = {}
    for (const row of rows) {
      const fid = row.sentences?.folder_id
      if (fid) counts[fid] = (counts[fid] ?? 0) + 1
    }
    return counts
  },

  // Đếm số câu chấm ĐÚNG theo từng thư mục — nhãn "n đúng" trên thẻ thư mục
  async countCorrectByFolder(): Promise<Record<string, number>> {
    const rows = await fetchAllRows<{ sentences: { folder_id: string } }>(() =>
      supabase
        .from('sentence_progress')
        .select('sentence_id, sentences!inner(folder_id)')
        .eq('status', 'correct')
        .is('sentences.deleted_at', null),
    )
    const counts: Record<string, number> = {}
    for (const row of rows) {
      const fid = row.sentences?.folder_id
      if (fid) counts[fid] = (counts[fid] ?? 0) + 1
    }
    return counts
  },

  // ---------- Chép câu: bài đã làm (tab Luyện tập) ----------
  async listProgress(sentenceIds: string[]): Promise<CloudSentenceProgress[]> {
    if (sentenceIds.length === 0) return []
    const { data, error } = await supabase
      .from('sentence_progress')
      .select('*')
      .in('sentence_id', sentenceIds)
    if (error) throw error
    return data as CloudSentenceProgress[]
  },

  // Bài đã làm của 1 thư mục (bỏ trống = mọi thư mục) — "Nhắc chép câu" dùng để
  // bỏ qua câu đã đúng. Lọc qua bảng sentences nên không phải gửi cả nghìn id.
  async listProgressByFolder(folderId?: string): Promise<CloudSentenceProgress[]> {
    return fetchAllRows<CloudSentenceProgress>(() => {
      let q = supabase
        .from('sentence_progress')
        .select('*, sentences!inner(folder_id)')
        .is('sentences.deleted_at', null)
      if (folderId) q = q.eq('sentences.folder_id', folderId)
      return q.order('id', { ascending: true })
    })
  },

  // Lưu/ghi đè bài làm 1 câu (upsert theo user + sentence_id)
  async saveProgress(sentenceId: string, p: ProgressInput): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('sentence_progress').upsert(
      {
        user_id: user.id,
        sentence_id: sentenceId,
        answer: p.answer,
        status: p.status ?? null,
        score: p.score ?? null,
        revealed: p.revealed ?? false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,sentence_id' },
    )
    if (error) throw error
  },

  async clearProgress(sentenceIds: string[]): Promise<void> {
    if (sentenceIds.length === 0) return
    const { error } = await supabase
      .from('sentence_progress')
      .delete()
      .in('sentence_id', sentenceIds)
    if (error) throw error
  },

  // ---------- Bài tập: tiến độ trắc nghiệm theo bộ từ (đồng bộ mọi thiết bị) ----------
  // data là jsonb do trang Bài tập tự định nghĩa ({q, a, t}) — API không cần hiểu cấu trúc
  async listExerciseProgress(): Promise<{ deck_id: string; data: unknown }[]> {
    const { data, error } = await supabase.from('exercise_progress').select('deck_id, data')
    if (error) throw error
    return data as { deck_id: string; data: unknown }[]
  },

  async saveExerciseProgress(deckId: string, payload: unknown): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('exercise_progress').upsert(
      {
        user_id: user.id,
        deck_id: deckId,
        data: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,deck_id' },
    )
    if (error) throw error
  },

  async clearExerciseProgress(deckId: string): Promise<void> {
    const { error } = await supabase.from('exercise_progress').delete().eq('deck_id', deckId)
    if (error) throw error
  },

  // ---------- Ôn tập: phiên flashcard đang dở theo bộ từ (đồng bộ mọi thiết bị) ----------
  async listReviewProgress(): Promise<{ deck_id: string; data: unknown }[]> {
    const { data, error } = await supabase.from('review_progress').select('deck_id, data')
    if (error) throw error
    return data as { deck_id: string; data: unknown }[]
  },

  async getReviewProgress(deckId: string): Promise<unknown | null> {
    const { data, error } = await supabase
      .from('review_progress')
      .select('data')
      .eq('deck_id', deckId)
      .maybeSingle()
    if (error) throw error
    return data?.data ?? null
  },

  async saveReviewProgress(deckId: string, payload: unknown): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('review_progress').upsert(
      {
        user_id: user.id,
        deck_id: deckId,
        data: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,deck_id' },
    )
    if (error) throw error
  },

  async clearReviewProgress(deckId: string): Promise<void> {
    const { error } = await supabase.from('review_progress').delete().eq('deck_id', deckId)
    if (error) throw error
  },

  // ---------- Thống kê dung lượng DB (trang Thống kê) ----------
  async getDbStats(): Promise<DbStats> {
    const { data, error } = await supabase.rpc('get_db_stats')
    if (error) throw error
    const d = (data ?? {}) as Partial<DbStats>
    return { db_size_bytes: d.db_size_bytes ?? 0, tables: d.tables ?? {} }
  },

  // ---------- Thống kê nhanh cho Dashboard ----------
  async summary(): Promise<{ decks: number; cards: number; due: number }> {
    const [{ count: decks }, { count: cards }, { count: due }] = await Promise.all([
      supabase.from('decks').select('*', { count: 'exact', head: true }).is('deleted_at', null),
      supabase.from('cards').select('*', { count: 'exact', head: true }).is('deleted_at', null),
      supabase
        .from('cards')
        .select('*', { count: 'exact', head: true })
        .is('deleted_at', null)
        .lte('srs_due_date', today()),
    ])
    return { decks: decks ?? 0, cards: cards ?? 0, due: due ?? 0 }
  },

  // Số thẻ đã ôn theo từng ngày trong `days` ngày gần nhất (cho biểu đồ + streak)
  async reviewsByDay(days = 14): Promise<{ date: string; count: number }[]> {
    const from = new Date()
    from.setDate(from.getDate() - (days - 1))
    const fromDate = from.toISOString().slice(0, 10)

    const { data, error } = await supabase
      .from('review_logs')
      .select('reviewed_at')
      .gte('reviewed_at', fromDate)
    if (error) throw error

    // Gom nhóm theo ngày
    const counts = new Map<string, number>()
    for (const row of data as { reviewed_at: string }[]) {
      const d = row.reviewed_at.slice(0, 10)
      counts.set(d, (counts.get(d) ?? 0) + 1)
    }

    // Trả về đủ mọi ngày (kể cả ngày 0 thẻ) để vẽ biểu đồ liền mạch
    const result: { date: string; count: number }[] = []
    for (let i = 0; i < days; i++) {
      const d = new Date(from)
      d.setDate(from.getDate() + i)
      const key = d.toISOString().slice(0, 10)
      result.push({ date: key, count: counts.get(key) ?? 0 })
    }
    return result
  },

  // ---------- Thống kê học tập theo ngày (study_stats) ----------
  // Cộng dồn cho HÔM NAY qua RPC bump_study_stats (nguyên tử, không đọc-sửa-ghi).
  async bumpStats(delta: StatsDelta): Promise<void> {
    const d_cards = Math.max(0, Math.round(delta.cards ?? 0))
    const d_minutes = Math.max(0, Math.round(delta.minutes ?? 0))
    const d_new_words = Math.max(0, Math.round(delta.newWords ?? 0))
    const d_quizzes = Math.max(0, Math.round(delta.quizzes ?? 0))
    if (!d_cards && !d_minutes && !d_new_words && !d_quizzes) return
    const { error } = await supabase.rpc('bump_study_stats', {
      d_cards,
      d_minutes,
      d_new_words,
      d_quizzes,
    })
    if (error) throw error
  },

  // Đọc study_stats N ngày gần nhất, trả về ĐỦ mọi ngày (ngày trống = 0).
  async studyStatsByDay(days = 30): Promise<StudyStat[]> {
    const fromDate = localDay(-(days - 1))
    const { data, error } = await supabase
      .from('study_stats')
      .select('date, cards_reviewed, minutes_studied, new_words, quizzes_done')
      .gte('date', fromDate)
      .order('date', { ascending: true })
    if (error) throw error

    const byDate = new Map<string, StudyStat>()
    for (const r of (data ?? []) as StudyStat[]) byDate.set(r.date, r)

    const result: StudyStat[] = []
    for (let i = days - 1; i >= 0; i--) {
      const key = localDay(-i)
      result.push(
        byDate.get(key) ?? {
          date: key,
          cards_reviewed: 0,
          minutes_studied: 0,
          new_words: 0,
          quizzes_done: 0,
        },
      )
    }
    return result
  },

  // Tỷ lệ nhớ (retention) từ review_logs trong `days` ngày gần nhất:
  // % lượt ôn KHÔNG bấm "Lại" (again) — càng cao càng nhớ tốt.
  async retention(days = 30): Promise<Retention> {
    const fromDate = localDay(-(days - 1))
    const { data, error } = await supabase
      .from('review_logs')
      .select('rating')
      .gte('reviewed_at', fromDate)
    if (error) throw error

    const byRating: Record<Rating, number> = { again: 0, hard: 0, good: 0, easy: 0 }
    for (const r of (data ?? []) as { rating: Rating }[]) {
      if (r.rating in byRating) byRating[r.rating]++
    }
    const total = byRating.again + byRating.hard + byRating.good + byRating.easy
    const kept = total - byRating.again
    return { total, kept, rate: total ? kept / total : 0, byRating }
  },

  // Dự báo số thẻ đến hạn từng ngày trong `days` ngày tới (+ gộp phần quá hạn).
  async dueForecast(days = 7): Promise<DueBucket[]> {
    const todayStr = today()
    const untilStr = localDay(days - 1)
    const { data, error } = await supabase
      .from('cards')
      .select('srs_due_date')
      .is('deleted_at', null)
      .lte('srs_due_date', untilStr)
    if (error) throw error

    const counts = new Map<string, number>()
    let overdue = 0
    for (const r of (data ?? []) as { srs_due_date: string }[]) {
      if (r.srs_due_date < todayStr) overdue++
      else counts.set(r.srs_due_date, (counts.get(r.srs_due_date) ?? 0) + 1)
    }

    const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
    const buckets: DueBucket[] = [{ date: '', label: 'Quá hạn', count: overdue }]
    for (let i = 0; i < days; i++) {
      const key = localDay(i)
      const d = new Date()
      d.setDate(d.getDate() + i)
      const label = i === 0 ? 'Hôm nay' : i === 1 ? 'Mai' : WD[d.getDay()]
      buckets.push({ date: key, label, count: counts.get(key) ?? 0 })
    }
    return buckets
  },

  // Thống kê theo từng bộ từ: tổng thẻ / đã ôn ≥1 lần / đến hạn hôm nay.
  async statsByDeck(): Promise<DeckStat[]> {
    const todayStr = today()
    const [decks, cardsRes] = await Promise.all([
      this.listDecks(),
      supabase
        .from('cards')
        .select('deck_id, srs_reps, srs_due_date')
        .is('deleted_at', null),
    ])
    if (cardsRes.error) throw cardsRes.error
    const cards = (cardsRes.data ?? []) as {
      deck_id: string
      srs_reps: number
      srs_due_date: string
    }[]

    const agg = new Map<string, { total: number; learned: number; due: number }>()
    for (const c of cards) {
      const a = agg.get(c.deck_id) ?? { total: 0, learned: 0, due: 0 }
      a.total++
      if (c.srs_reps > 0) a.learned++
      if (c.srs_due_date <= todayStr) a.due++
      agg.set(c.deck_id, a)
    }

    return decks.map((d) => {
      const a = agg.get(d.id) ?? { total: 0, learned: 0, due: 0 }
      return { deck_id: d.id, name: d.name, total: a.total, learned: a.learned, due: a.due }
    })
  },

  // ============================================================
  // NGỮ PHÁP — chủ điểm tự soạn, câu luyện, tiến độ và sổ lỗi
  // (16 chủ điểm chuẩn nằm trong src/data/grammar.ts, không lưu DB)
  // ============================================================
  async listGrammarTopics(): Promise<CloudGrammarTopic[]> {
    const { data, error } = await supabase
      .from('grammar_topics')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []) as CloudGrammarTopic[]
  },

  async createGrammarTopic(t: NewCloudGrammarTopic): Promise<CloudGrammarTopic> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('grammar_topics')
      .insert({ ...t, user_id: user.id })
      .select()
      .single()
    if (error) throw error
    return data as CloudGrammarTopic
  },

  async updateGrammarTopic(id: string, t: NewCloudGrammarTopic): Promise<void> {
    const { error } = await supabase
      .from('grammar_topics')
      .update({ ...t, updated_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  async deleteGrammarTopic(id: string): Promise<void> {
    const { error } = await supabase
      .from('grammar_topics')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  // ---------- Ẩn / hiện lại chủ điểm dựng sẵn ----------
  // Chủ điểm dựng sẵn nằm trong code nên không xóa được: ẩn = ghi một dòng.
  async listHiddenGrammarTopics(): Promise<string[]> {
    const { data, error } = await supabase.from('grammar_hidden_topics').select('topic_key')
    if (error) throw error
    return (data ?? []).map((r) => (r as { topic_key: string }).topic_key)
  },

  async hideGrammarTopic(topicKey: string): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase
      .from('grammar_hidden_topics')
      .upsert({ topic_key: topicKey, user_id: user.id }, { onConflict: 'user_id,topic_key' })
    if (error) throw error
  },

  async unhideGrammarTopic(topicKey: string): Promise<void> {
    const { error } = await supabase
      .from('grammar_hidden_topics')
      .delete()
      .eq('topic_key', topicKey)
    if (error) throw error
  },

  async listGrammarItems(): Promise<CloudGrammarItem[]> {
    const { data, error } = await supabase
      .from('grammar_items')
      .select('*')
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []) as CloudGrammarItem[]
  },

  async createGrammarItems(topicId: string, rows: NewCloudGrammarItem[]): Promise<number> {
    if (rows.length === 0) return 0
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data, error } = await supabase
      .from('grammar_items')
      .insert(rows.map((r) => ({ ...r, topic_id: topicId, user_id: user.id })))
      .select('id')
    if (error) throw error
    return data?.length ?? 0
  },

  async replaceGrammarItems(topicId: string, rows: NewCloudGrammarItem[]): Promise<number> {
    const { error } = await supabase.from('grammar_items').delete().eq('topic_id', topicId)
    if (error) throw error
    return this.createGrammarItems(topicId, rows)
  },

  async listGrammarProgress(): Promise<CloudGrammarProgress[]> {
    const { data, error } = await supabase.from('grammar_progress').select('*')
    if (error) throw error
    return (data ?? []) as CloudGrammarProgress[]
  },

  async saveGrammarProgress(p: NewCloudGrammarProgress): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('grammar_progress').upsert(
      { ...p, user_id: user.id, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_key' },
    )
    if (error) throw error
  },

  // Bật/tắt dấu "đã học" mà KHÔNG đụng tới điểm số và lịch ôn: upsert chỉ liệt kê
  // learned nên khi dòng đã có, các cột khác giữ nguyên; khi chưa có thì dòng mới
  // lấy giá trị mặc định của bảng (0 câu, chưa luyện).
  async setGrammarLearned(topicKey: string, learned: boolean): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { error } = await supabase.from('grammar_progress').upsert(
      { topic_key: topicKey, learned, user_id: user.id, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_key' },
    )
    if (error) throw error
  },

  async listGrammarErrors(): Promise<CloudGrammarError[]> {
    const { data, error } = await supabase
      .from('grammar_errors')
      .select('*')
      .order('last_seen', { ascending: false })
    if (error) throw error
    return (data ?? []) as CloudGrammarError[]
  },

  // Ghi 1 lỗi vừa mắc: đã có thì tăng hit_count và quay về chặng đầu (tái phạm)
  async recordGrammarError(e: NewCloudGrammarError): Promise<void> {
    const user = await this.currentUser()
    if (!user) throw new Error('Chưa đăng nhập')
    const { data: found, error: findErr } = await supabase
      .from('grammar_errors')
      .select('id, hit_count')
      .eq('topic_key', e.topic_key)
      .eq('wrong_text', e.wrong_text)
      .eq('right_text', e.right_text)
      .maybeSingle()
    if (findErr) throw findErr

    const now = new Date().toISOString()
    if (found) {
      const { error } = await supabase
        .from('grammar_errors')
        .update({
          hit_count: (found as { hit_count: number }).hit_count + 1,
          stage: 0,
          status: 'active',
          due_date: e.due_date,
          last_seen: now,
        })
        .eq('id', (found as { id: string }).id)
      if (error) throw error
      return
    }
    const { error } = await supabase
      .from('grammar_errors')
      .insert({ ...e, user_id: user.id, first_seen: now, last_seen: now })
    if (error) throw error
  },

  // Ôn đúng 1 lỗi -> lên chặng kế; hết chặng thì chuyển "đã khắc phục"
  async advanceGrammarError(
    id: string,
    patch: { stage: number; status: 'active' | 'resolved'; due_date: string },
  ): Promise<void> {
    const { error } = await supabase
      .from('grammar_errors')
      .update({ ...patch, last_seen: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  async deleteGrammarError(id: string): Promise<void> {
    const { error } = await supabase.from('grammar_errors').delete().eq('id', id)
    if (error) throw error
  },
}

// Tính streak: số ngày học liên tục tính đến hôm nay (hoặc hôm qua nếu hôm nay chưa học)
export function computeStreak(byDay: { date: string; count: number }[]): number {
  let streak = 0
  for (let i = byDay.length - 1; i >= 0; i--) {
    if (byDay[i].count > 0) streak++
    else if (i === byDay.length - 1) continue // hôm nay chưa học -> vẫn tính tiếp từ hôm qua
    else break
  }
  return streak
}

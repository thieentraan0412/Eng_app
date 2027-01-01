-- ============================================================
-- EngMaster — Schema Postgres + Row Level Security (Supabase)
-- Chạy file này trong Supabase Dashboard → SQL Editor → New query
-- ============================================================
-- Nguyên tắc: MỌI bảng dữ liệu người dùng có cột user_id (= auth.uid()).
-- RLS bảo đảm mỗi tài khoản chỉ đọc/ghi được dữ liệu của chính mình.
-- Bảng users do Supabase Auth quản lý sẵn (auth.users) — không tạo lại.
-- ============================================================

-- ---------- 1. DECKS (bộ từ vựng) ----------
create table if not exists public.decks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- ---------- 2. CARDS (thẻ từ + SRS) ----------
create table if not exists public.cards (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  deck_id      uuid not null references public.decks (id) on delete cascade,
  word         text not null,
  meaning      text,
  phonetic     text,
  example      text,
  collocation  text,                             -- cụm từ hay đi kèm (vd: "make a decision")
  pattern      text,                             -- mẫu câu/ngữ pháp (vd: "interested in + N")
  synonyms     text,                             -- từ đồng nghĩa, mỗi dòng một từ (vd: "glad: vui")
  pos          text,                             -- từ loại: n / v / adj / adv…
  audio_url    text,
  srs_interval integer not null default 0,       -- số ngày tới lần ôn kế
  srs_ease     real    not null default 2.5,     -- hệ số dễ (ease factor)
  srs_due_date date    not null default current_date,
  srs_reps     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

-- Bổ sung cột cho CSDL đã tạo trước đó (an toàn khi chạy lại)
alter table public.cards add column if not exists collocation text;
alter table public.cards add column if not exists pattern     text;
alter table public.cards add column if not exists pos         text;
alter table public.cards add column if not exists synonyms    text;

-- ---------- 3. REVIEW_LOGS (lịch sử ôn) ----------
create table if not exists public.review_logs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  card_id        uuid not null references public.cards (id) on delete cascade,
  reviewed_at    timestamptz not null default now(),
  rating         text not null check (rating in ('again','hard','good','easy')),
  interval_after integer
);

-- ---------- 4. LESSONS (bài ngữ pháp) ----------
create table if not exists public.lessons (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text not null,
  content    text,
  level      text,                                -- A1..C2
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ---------- 5. QUESTIONS (câu hỏi bài tập) ----------
create table if not exists public.questions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  lesson_id      uuid not null references public.lessons (id) on delete cascade,
  type           text not null check (type in ('mcq','fill_blank','reorder')),
  prompt         text not null,
  options        jsonb,
  correct_answer text,
  explanation    text
);

-- ---------- 6. READINGS (bài đọc) ----------
create table if not exists public.readings (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text not null,
  content    text,
  level      text,
  highlights jsonb, -- các vùng bôi màu: [{start, end, color}]
  finished_at timestamptz, -- thời điểm đánh dấu "đã đọc xong" (null = chưa đọc xong)
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Migration (an toàn khi chạy lại): thêm cột cho DB đã tạo trước đó
alter table public.readings add column if not exists highlights jsonb;
alter table public.readings add column if not exists finished_at timestamptz;

-- ---------- 7. WRITINGS (bài viết) ----------
create table if not exists public.writings (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text,
  content    text,
  word_count integer not null default 0,
  topic      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ---------- 8. STUDY_STATS (thống kê theo ngày) ----------
create table if not exists public.study_stats (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  date            date not null default current_date,
  cards_reviewed  integer not null default 0,
  minutes_studied integer not null default 0,
  new_words       integer not null default 0,
  quizzes_done    integer not null default 0,
  unique (user_id, date)
);

-- ---------- 9. SETTINGS (cấu hình cá nhân) ----------
create table if not exists public.settings (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  theme                text not null default 'system',
  suggestion_enabled   boolean not null default true,
  translation_provider text not null default 'offline',
  -- Chép câu › Tự động hiển thị câu chép: bộ đang dùng + câu hiện gần nhất
  -- {"folderId", "lastId", "at"}. DB đã có sẵn thì chạy supabase/sentence_reminder_place.sql.
  sentence_reminder    jsonb,
  -- Trợ lý › Quản lý: chủ đề và pattern đã thêm, sửa, ẩn. DB đã có sẵn thì chạy supabase/practice_library.sql.
  practice_library     jsonb
);

-- ---------- 10. SENTENCE_FOLDERS (thư mục "Chép câu") ----------
create table if not exists public.sentence_folders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null,
  position   integer,                             -- vị trí trong lưới (kéo thả); null = xếp sau cùng
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Migration (an toàn khi chạy lại): thêm cột cho DB đã tạo trước đó
alter table public.sentence_folders add column if not exists position integer;

-- ---------- 11. SENTENCES (câu luyện dịch Việt → Anh) ----------
create table if not exists public.sentences (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  folder_id   uuid not null references public.sentence_folders (id) on delete cascade,
  vi          text not null,                       -- câu tiếng Việt (đề bài)
  en          text,                                -- đáp án tham chiếu chính
  alt_answers jsonb,                               -- các cách dịch đúng khác: ["...", "..."]
  hints       jsonb,                               -- gợi ý: ["thì hiện tại hoàn thành", ...]
  level       text,                                -- A1..C1
  topic       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- ---------- 12. SENTENCE_PROGRESS (bài đã làm ở tab Luyện tập) ----------
-- Mỗi câu 1 dòng/1 user: câu đã gõ + kết quả chấm + đã xem đáp án chưa.
create table if not exists public.sentence_progress (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  sentence_id uuid not null references public.sentences (id) on delete cascade,
  answer      text not null default '',            -- câu tiếng Anh người dùng đã gõ
  status      text check (status in ('correct','close','wrong')), -- null = chưa chấm
  score       real,                                -- 0..1 (null = chưa chấm)
  revealed    boolean not null default false,      -- đã bấm "Xem đáp án"
  updated_at  timestamptz not null default now(),
  unique (user_id, sentence_id)
);

-- ---------- 13. EXERCISE_PROGRESS (tiến độ trang Bài tập theo bộ từ) ----------
-- Mỗi bộ từ 1 dòng/1 user: đề trắc nghiệm đã sinh + đáp án đã chọn (jsonb),
-- để app ↔ web ↔ điện thoại vào lại đều tiếp tục đúng câu đang dở.
create table if not exists public.exercise_progress (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  deck_id    uuid not null references public.decks (id) on delete cascade,
  data       jsonb not null,                      -- {q: [{c, o}], a: {...}, t}
  updated_at timestamptz not null default now(),
  unique (user_id, deck_id)
);

-- ---------- 14. REVIEW_PROGRESS (phiên ôn tập flashcard đang dở theo bộ từ) ----------
-- Mỗi bộ từ 1 dòng/1 user: thứ tự thẻ trong phiên + thẻ đang học (jsonb),
-- để app ↔ web ↔ điện thoại vào lại đều hiện đúng thẻ gần nhất đang ôn.
create table if not exists public.review_progress (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  deck_id    uuid not null references public.decks (id) on delete cascade,
  data       jsonb not null,                      -- {q: [id...], cur, i, d, p, t}
  updated_at timestamptz not null default now(),
  unique (user_id, deck_id)
);

-- ---------- 15. GRAMMAR_TOPICS (chủ điểm ngữ pháp người dùng tự soạn) ----------
-- 16 chủ điểm chuẩn nằm sẵn trong code (src/data/grammar.ts). Bảng này chỉ giữ
-- chủ điểm do người dùng thêm: soạn tay, chép từ mẫu, hoặc nạp từ sổ tính Excel.
-- Phần lý thuyết lưu jsonb vì cấu trúc mỗi khối khác nhau và chỉ đọc nguyên khối.
-- source_key khác null = bản chỉnh sửa riêng của một chủ điểm dựng sẵn: bản này
-- thay chỗ bản gốc trong thư viện và dùng chung tiến độ (topic_key = slug gốc).
create table if not exists public.grammar_topics (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  source_key  text,                                -- slug chủ điểm dựng sẵn bản này thay thế
  name        text not null,
  name_en     text,
  level       text not null default 'B1' check (level in ('A1','A2','B1','B2','C1','C2')),
  topic_group text,                                -- 'Thì động từ' | 'Danh từ & mạo từ' …
  description text,
  icon        text not null default 'clock',
  tags        jsonb not null default '[]'::jsonb,  -- nhóm lỗi người Việt liên quan
  signals     jsonb not null default '[]'::jsonb,  -- từ tín hiệu
  formulas    jsonb not null default '[]'::jsonb,  -- [{form, structure, example}]
  uses        jsonb not null default '[]'::jsonb,  -- [{name, sample, note}]
  traps       jsonb not null default '[]'::jsonb,  -- [{wrong, right, why}]
  compare     jsonb,                               -- {with, rows:[{key, other, self}]}
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- ---------- 16. GRAMMAR_ITEMS (câu luyện của chủ điểm tự soạn) ----------
create table if not exists public.grammar_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  topic_id   uuid not null references public.grammar_topics (id) on delete cascade,
  kind       text not null check (kind in ('cloze','mcq','correct','transform')),
  prompt     text not null,                        -- câu có ___ / câu gốc
  answers    jsonb not null default '[]'::jsonb,   -- các đáp án chấp nhận được
  options    jsonb,                                -- chỉ cho mcq
  tokens     jsonb,                                -- chỉ cho correct (mảng từ)
  err_index  integer,                              -- chỉ cho correct (vị trí từ sai)
  cue        text,                                 -- gợi ý "(live)" của dạng điền
  explain    text,                                 -- phần "Vì sao"
  error_tag  text,                                 -- 1 trong 7 nhóm lỗi người Việt
  created_at timestamptz not null default now()
);

-- ---------- 17. GRAMMAR_PROGRESS (mức nắm vững + lịch ôn từng chủ điểm) ----------
-- topic_key = slug của chủ điểm dựng sẵn, hoặc id (uuid dạng text) của chủ điểm tự soạn.
create table if not exists public.grammar_progress (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  topic_key    text not null,
  attempts     integer not null default 0,         -- tổng số câu đã trả lời
  correct      integer not null default 0,         -- số câu đúng
  mastery      integer not null default 0,         -- 0..100, suy ra từ lịch sử
  srs_interval integer not null default 0,         -- số ngày tới lần ôn kế
  srs_due_date date    not null default current_date,
  last_studied timestamptz,
  learned      boolean not null default false,     -- người dùng tự đánh dấu "đã học"
  updated_at   timestamptz not null default now(),
  unique (user_id, topic_key)
);

-- ---------- 18. GRAMMAR_ERRORS (sổ lỗi cá nhân, có lịch ôn riêng) ----------
-- Vòng đời: mắc lỗi → 1 ngày → 3 → 7 → 21 ngày rồi chuyển 'resolved'.
-- Tái phạm bất kỳ chặng nào thì quay về chặng 0 và hit_count tăng.
create table if not exists public.grammar_errors (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  topic_key    text not null,
  topic_name   text not null default '',
  level        text,
  error_tag    text not null default '',           -- nhãn nhóm lỗi người Việt
  item_ref     text,                               -- id câu luyện đã sinh ra lỗi
  wrong_text   text not null default '',           -- câu/câu trả lời sai
  right_text   text not null default '',           -- dạng đúng
  hit_count    integer not null default 1,
  stage        integer not null default 0,         -- 0..3 (chặng ôn)
  status       text not null default 'active' check (status in ('active','resolved')),
  due_date     date not null default current_date,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  unique (user_id, topic_key, wrong_text, right_text)
);

-- ---------- 19. GRAMMAR_HIDDEN_TOPICS (chủ điểm dựng sẵn bị ẩn) ----------
-- Chủ điểm dựng sẵn nằm trong code nên không xóa được: "xóa" = ghi một dòng ở
-- đây, bỏ dòng đi là chủ điểm hiện lại cùng tiến độ cũ.
create table if not exists public.grammar_hidden_topics (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  topic_key  text not null,                        -- slug chủ điểm dựng sẵn
  created_at timestamptz not null default now(),
  unique (user_id, topic_key)
);

-- ---------- 20. TASK2_ESSAYS (các bài ở trang "Luyện Task 2") ----------
-- Mỗi bài 1 dòng; toàn bộ bài làm (đề, dạng đề, ý, 13 câu outline) để trong jsonb
-- vì trang chỉ đọc/ghi nguyên khối. DB đã có sẵn thì chạy supabase/task2_essays.sql.
create table if not exists public.task2_essays (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ============================================================
-- CHỈ MỤC (index) cho truy vấn thường dùng
-- ============================================================
create index if not exists idx_task2_user       on public.task2_essays (user_id);
create index if not exists idx_gtopics_user     on public.grammar_topics (user_id);
create index if not exists idx_ghidden_user     on public.grammar_hidden_topics (user_id);
create index if not exists idx_gitems_topic     on public.grammar_items (topic_id);
create index if not exists idx_gprogress_user   on public.grammar_progress (user_id);
create index if not exists idx_gerrors_user_due on public.grammar_errors (user_id, due_date);
create index if not exists idx_exprogress_user   on public.exercise_progress (user_id);
create index if not exists idx_exprogress_deck   on public.exercise_progress (deck_id);
create index if not exists idx_rvprogress_user   on public.review_progress (user_id);
create index if not exists idx_rvprogress_deck   on public.review_progress (deck_id);
create index if not exists idx_sfolders_user     on public.sentence_folders (user_id);
create index if not exists idx_sentences_folder   on public.sentences (folder_id);
create index if not exists idx_sprogress_user     on public.sentence_progress (user_id);
create index if not exists idx_sprogress_sentence on public.sentence_progress (sentence_id);
create index if not exists idx_decks_user       on public.decks (user_id);
create index if not exists idx_cards_deck        on public.cards (deck_id);
create index if not exists idx_cards_due         on public.cards (user_id, srs_due_date);
create index if not exists idx_review_user       on public.review_logs (user_id);
create index if not exists idx_questions_lesson  on public.questions (lesson_id);
create index if not exists idx_stats_user_date   on public.study_stats (user_id, date);

-- ============================================================
-- ROW LEVEL SECURITY
-- Bật RLS + policy "chủ sở hữu" cho từng bảng.
-- ============================================================
do $$
declare
  t text;
  tables text[] := array[
    'decks','cards','review_logs','lessons','questions',
    'readings','writings','study_stats','settings',
    'sentence_folders','sentences','sentence_progress',
    'exercise_progress','review_progress',
    'grammar_topics','grammar_items','grammar_progress','grammar_errors',
    'grammar_hidden_topics','task2_essays'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security;', t);

    -- Xóa policy cũ nếu chạy lại
    execute format('drop policy if exists %I on public.%I;', t || '_owner_select', t);
    execute format('drop policy if exists %I on public.%I;', t || '_owner_insert', t);
    execute format('drop policy if exists %I on public.%I;', t || '_owner_update', t);
    execute format('drop policy if exists %I on public.%I;', t || '_owner_delete', t);

    -- SELECT: chỉ đọc bản ghi của mình
    execute format(
      'create policy %I on public.%I for select using (auth.uid() = user_id);',
      t || '_owner_select', t);

    -- INSERT: chỉ tạo bản ghi gắn user_id của mình
    execute format(
      'create policy %I on public.%I for insert with check (auth.uid() = user_id);',
      t || '_owner_insert', t);

    -- UPDATE: chỉ sửa bản ghi của mình
    execute format(
      'create policy %I on public.%I for update using (auth.uid() = user_id) with check (auth.uid() = user_id);',
      t || '_owner_update', t);

    -- DELETE: chỉ xóa bản ghi của mình
    execute format(
      'create policy %I on public.%I for delete using (auth.uid() = user_id);',
      t || '_owner_delete', t);
  end loop;
end $$;

-- ============================================================
-- (Tùy chọn) Tự tạo dòng settings khi có user mới đăng ký
-- ============================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.settings (user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- THỐNG KÊ DUNG LƯỢNG — cho trang "Thống kê" trong app.
-- Trả về dung lượng toàn database (đối chiếu hạn mức Free 500MB) + số bản ghi
-- từng bảng. security definer để đọc được pg_database_size; chỉ cho user đã
-- đăng nhập gọi.
-- ============================================================
create or replace function public.get_db_stats()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'db_size_bytes', pg_database_size(current_database()),
    'tables', (
      select jsonb_object_agg(name, cnt) from (
        select 'decks'             as name, count(*) as cnt from public.decks             where deleted_at is null
        union all select 'cards',             count(*) from public.cards             where deleted_at is null
        union all select 'sentences',         count(*) from public.sentences         where deleted_at is null
        union all select 'sentence_folders',  count(*) from public.sentence_folders  where deleted_at is null
        union all select 'sentence_progress', count(*) from public.sentence_progress
        union all select 'exercise_progress', count(*) from public.exercise_progress
        union all select 'readings',          count(*) from public.readings          where deleted_at is null
        union all select 'writings',          count(*) from public.writings          where deleted_at is null
        union all select 'lessons',           count(*) from public.lessons           where deleted_at is null
        union all select 'questions',         count(*) from public.questions
        union all select 'review_logs',       count(*) from public.review_logs
        union all select 'grammar_topics',    count(*) from public.grammar_topics    where deleted_at is null
        union all select 'grammar_items',     count(*) from public.grammar_items
        union all select 'grammar_errors',    count(*) from public.grammar_errors
      ) s
    )
  );
$$;

revoke all on function public.get_db_stats() from public, anon;
grant execute on function public.get_db_stats() to authenticated;

-- ============================================================
-- GHI THỐNG KÊ HỌC TẬP theo ngày (study_stats) — cộng dồn nguyên tử.
-- Client gọi hàm này để +thẻ đã ôn / +phút học / +từ mới / +quiz cho HÔM NAY;
-- upsert theo (user_id, current_date) nên gọi nhiều lần trong ngày vẫn cộng dồn
-- đúng, không cần đọc-sửa-ghi (tránh race giữa nhiều thao tác).
-- ============================================================
create or replace function public.bump_study_stats(
  d_cards     integer default 0,
  d_minutes   integer default 0,
  d_new_words integer default 0,
  d_quizzes   integer default 0
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.study_stats
    (user_id, date, cards_reviewed, minutes_studied, new_words, quizzes_done)
  values
    (auth.uid(), current_date,
     greatest(d_cards, 0), greatest(d_minutes, 0),
     greatest(d_new_words, 0), greatest(d_quizzes, 0))
  on conflict (user_id, date) do update set
    cards_reviewed  = public.study_stats.cards_reviewed  + excluded.cards_reviewed,
    minutes_studied = public.study_stats.minutes_studied + excluded.minutes_studied,
    new_words       = public.study_stats.new_words       + excluded.new_words,
    quizzes_done    = public.study_stats.quizzes_done    + excluded.quizzes_done;
end $$;

revoke all on function public.bump_study_stats(integer, integer, integer, integer) from public, anon;
grant execute on function public.bump_study_stats(integer, integer, integer, integer) to authenticated;

-- ============================================================
-- CHATBOT "TRỢ LÝ" — giống supabase/chatbot.sql (sửa thì sửa cả hai nơi).
-- App không được tự ghi tin nhắn hay quyền dùng: chỉ Edge Function
-- "chat" (service_role) ghi. Cách thêm tài khoản được phép dùng: cuối chatbot.sql.
-- ============================================================
-- ---------- CHAT_ACCESS (tài khoản được phép dùng) ----------
-- App cho đăng ký tự do nên phải có danh sách này. Xóa dòng = khóa chatbot của tài khoản đó.
create table if not exists public.chat_access (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------- CHAT_THREADS (cuộc trò chuyện) ----------
create table if not exists public.chat_threads (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text not null default 'Cuộc trò chuyện mới' check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),   -- lúc có tin mới nhất, để xếp danh sách
  unique (id, user_id)                             -- cho khóa ngoại ghép của chat_messages
);

-- ---------- CHAT_MESSAGES (tin nhắn) ----------
create table if not exists public.chat_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  data       jsonb not null default '{}'::jsonb,   -- {vocab:[{word,pos,meaning,example}]}
  -- clock_timestamp: hai tin ghi trong cùng một transaction vẫn đúng thứ tự
  created_at timestamptz not null default clock_timestamp(),
  -- Khóa ngoại ghép: tin nhắn luôn cùng chủ với cuộc trò chuyện. Xóa cuộc trò chuyện là xóa luôn tin.
  foreign key (thread_id, user_id) references public.chat_threads (id, user_id) on delete cascade
);

-- ---------- AI_USAGE (mỗi lần gọi AI một dòng, để trang Thống kê tính lượt còn lại) ----------
-- Chỉ để xem, không dùng để giới hạn. Không chứa nội dung chat. Không ghi theo tài khoản vì
-- hạn mức của Groq và Gemini tính chung cho cả dự án.
create table if not exists public.ai_usage (
  id         bigint generated always as identity primary key,
  provider   text not null,             -- groq | gemini
  model      text not null,
  error      text,                      -- null = gọi thành công
  tokens     integer,                   -- token tính vào hạn mức; null = AI không báo
  day_limit  integer,                   -- lượt/ngày do AI báo (Gemini chỉ báo khi đã hết)
  day_left   integer,                   -- lượt còn lại ngay sau lần gọi này
  retry_at   timestamptz,               -- bị từ chối vì hết hạn mức: lúc gọi lại được
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists idx_chat_threads_user on public.chat_threads (user_id, updated_at desc);
create index if not exists idx_chat_messages_thread on public.chat_messages (thread_id, created_at);
create index if not exists idx_ai_usage_time on public.ai_usage (created_at desc);

-- ---------- QUYỀN ----------
alter table public.chat_access   enable row level security;
alter table public.chat_threads  enable row level security;
alter table public.chat_messages enable row level security;
alter table public.ai_usage      enable row level security;

revoke all on public.chat_access, public.chat_threads, public.chat_messages, public.ai_usage
  from public, anon, authenticated;
grant select on public.chat_access to authenticated;
grant select, delete on public.chat_threads to authenticated;
grant update (title) on public.chat_threads to authenticated;   -- chỉ đổi được tên
grant select, delete on public.chat_messages to authenticated;
grant select on public.ai_usage to authenticated;
grant all on public.chat_access, public.chat_threads, public.chat_messages, public.ai_usage
  to service_role;

drop policy if exists chat_access_owner_select on public.chat_access;
drop policy if exists chat_threads_owner_select on public.chat_threads;
drop policy if exists chat_threads_owner_update on public.chat_threads;
drop policy if exists chat_threads_owner_delete on public.chat_threads;
drop policy if exists chat_messages_owner_select on public.chat_messages;
drop policy if exists chat_messages_owner_delete on public.chat_messages;
drop policy if exists ai_usage_member_select on public.ai_usage;
create policy chat_access_owner_select on public.chat_access for select using (auth.uid() = user_id);
create policy chat_threads_owner_select on public.chat_threads for select using (auth.uid() = user_id);
create policy chat_threads_owner_update on public.chat_threads for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy chat_threads_owner_delete on public.chat_threads for delete using (auth.uid() = user_id);
create policy chat_messages_owner_select on public.chat_messages for select using (auth.uid() = user_id);
create policy chat_messages_owner_delete on public.chat_messages for delete using (auth.uid() = user_id);
-- Tài khoản được dùng trợ lý thì xem được lượt AI còn lại
create policy ai_usage_member_select on public.ai_usage for select
  using (exists (select 1 from public.chat_access a where a.user_id = auth.uid()));

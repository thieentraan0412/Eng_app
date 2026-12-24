-- Chatbot "Trợ lý": cuộc trò chuyện, tin nhắn và tài khoản được phép dùng.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại nhiều lần, không đụng tới bảng khác.
-- Chạy xong thì thêm tài khoản được phép dùng theo câu lệnh ở cuối file.
--
-- Khác các bảng còn lại: app KHÔNG được tự ghi tin nhắn hay quyền dùng.
-- Chỉ Edge Function "chat" (service_role) ghi tin nhắn; quyền dùng chỉ thêm bằng SQL.

-- ---------- DỌN BẢN CŨ ----------
-- Bản đầu của file này có giới hạn số tin mỗi ngày, nay đã bỏ.
drop function if exists public.consume_chat_quota(uuid);
drop table if exists public.chat_usage;
alter table if exists public.chat_access drop column if exists daily_limit;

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

create index if not exists idx_chat_threads_user on public.chat_threads (user_id, updated_at desc);
create index if not exists idx_chat_messages_thread on public.chat_messages (thread_id, created_at);

-- ---------- QUYỀN ----------
alter table public.chat_access   enable row level security;
alter table public.chat_threads  enable row level security;
alter table public.chat_messages enable row level security;

revoke all on public.chat_access, public.chat_threads, public.chat_messages
  from public, anon, authenticated;
grant select on public.chat_access to authenticated;
grant select, delete on public.chat_threads to authenticated;
grant update (title) on public.chat_threads to authenticated;   -- chỉ đổi được tên
grant select, delete on public.chat_messages to authenticated;
grant all on public.chat_access, public.chat_threads, public.chat_messages
  to service_role;

drop policy if exists chat_access_owner_select on public.chat_access;
drop policy if exists chat_threads_owner_select on public.chat_threads;
drop policy if exists chat_threads_owner_update on public.chat_threads;
drop policy if exists chat_threads_owner_delete on public.chat_threads;
drop policy if exists chat_messages_owner_select on public.chat_messages;
drop policy if exists chat_messages_owner_delete on public.chat_messages;
create policy chat_access_owner_select on public.chat_access for select using (auth.uid() = user_id);
create policy chat_threads_owner_select on public.chat_threads for select using (auth.uid() = user_id);
create policy chat_threads_owner_update on public.chat_threads for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy chat_threads_owner_delete on public.chat_threads for delete using (auth.uid() = user_id);
create policy chat_messages_owner_select on public.chat_messages for select using (auth.uid() = user_id);
create policy chat_messages_owner_delete on public.chat_messages for delete using (auth.uid() = user_id);

-- Nạp lại schema cache của PostgREST để client thấy bảng mới ngay
notify pgrst, 'reload schema';

-- Kiểm tra: phải thấy 3 dòng, cột rls đều là true
select relname as bang, relrowsecurity as rls from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('chat_access', 'chat_threads', 'chat_messages')
order by relname;

-- ---------- THÊM TÀI KHOẢN ĐƯỢC PHÉP DÙNG ----------
-- Mở một query mới, thay email đăng nhập EngMaster của bạn rồi chạy (phải trả về 1 dòng):
--
--   insert into public.chat_access (user_id)
--   select id from auth.users where email = 'email-cua-ban@example.com'
--   on conflict (user_id) do nothing
--   returning user_id;

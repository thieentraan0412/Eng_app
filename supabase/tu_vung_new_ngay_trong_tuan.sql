-- Trang "Từ vựng": thêm vào bộ từ "New" 7 ngày trong tuần (Monday → Sunday).
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại: từ nào đã có trong bộ thì bỏ qua.
-- Trang Từ vựng xếp thẻ mới nhất lên trên. Thẻ được đặt giờ tạo ngay SAU thẻ "December"
-- (của supabase/tu_vung_new_chu_cai_thang.sql) để bộ hiện theo thứ tự A → Z, January → December,
-- Monday → Sunday — chạy file nào trước cũng được. Bộ chưa có "December" thì các thứ lên đầu bộ
-- (dưới các thẻ vừa thêm trong 1 phút trước đó, nếu có).
--
-- Mỗi thẻ: nghĩa tiếng Việt, collocation (every / next / buổi trong ngày),
--          pattern on + thứ / on + thứ-s (= mỗi tuần), ví dụ đời thường.

do $$
declare
  -- Email đăng nhập app. Để trống = tự lấy tài khoản có bộ từ tên "New".
  v_email     text := '';
  v_deck_name text := 'New';
  v_user      uuid;
  v_deck      uuid;
  v_count     int;
  v_added     int;
  v_anchor    timestamptz;
begin
  if v_email <> '' then
    select id into v_user from auth.users where lower(email) = lower(v_email);
    if v_user is null then
      raise exception 'Không có tài khoản nào với email %', v_email;
    end if;
    select count(*), min(id::text)::uuid into v_count, v_deck
    from public.decks
    where user_id = v_user and lower(trim(name)) = lower(v_deck_name) and deleted_at is null;
  else
    select count(*), min(id::text)::uuid, min(user_id::text)::uuid into v_count, v_deck, v_user
    from public.decks
    where lower(trim(name)) = lower(v_deck_name) and deleted_at is null;
  end if;

  if v_count = 0 then
    raise exception 'Không tìm thấy bộ từ "%". Hãy tạo bộ này ở trang Từ vựng rồi chạy lại.', v_deck_name;
  elsif v_count > 1 then
    raise exception 'Tìm thấy % bộ từ tên "%". Hãy điền v_email ở đầu script, hoặc đổi tên bộ bị trùng.', v_count, v_deck_name;
  end if;

  -- Mốc giờ: thẻ "December" trong bộ (nếu có) để các thứ nằm ngay dưới các tháng.
  -- Chưa có: lùi 1 phút — file chữ cái/tháng đặt 38 thẻ trong 38 giây trước lúc chạy, nên chạy
  -- nó ngay sau file này các thẻ vẫn nằm trọn phía trên, không xen vào giữa các thứ.
  select min(c.created_at) into v_anchor
  from public.cards c
  where c.deck_id = v_deck and c.deleted_at is null and trim(c.word) = 'December';
  if v_anchor is null then
    v_anchor := clock_timestamp() - interval '1 minute';
  end if;

  -- k = thứ tự hiển thị trong nhóm (1 = Monday ở trên). Thẻ k có giờ tạo = mốc − k giây.
  insert into public.cards
    (user_id, deck_id, word, pos, phonetic, meaning, collocation, pattern, example, created_at, updated_at)
  select v_user, v_deck, s.word, 'n', s.phonetic, s.meaning, s.colloc, s.pattern, s.example,
         v_anchor - s.k * interval '1 second', v_anchor - s.k * interval '1 second'
  from (values
    (1, 'Monday',    '/ˈmʌndeɪ/',                    'thứ Hai',
        E'every Monday\nnext Monday\nMonday morning',          E'on + thứ: on Monday\non Mondays = mỗi thứ Hai',
        E'I have an English class on Monday.\nMany people feel tired on Monday mornings.'),
    (2, 'Tuesday',   '/ˈtjuːzdeɪ/ (Mỹ /ˈtuːzdeɪ/)',  'thứ Ba',
        E'every Tuesday\nnext Tuesday\nTuesday afternoon',     E'on + thứ: on Tuesday\non Tuesdays = mỗi thứ Ba',
        E'We have a meeting every Tuesday.\nThe museum is closed on Tuesdays.'),
    (3, 'Wednesday', '/ˈwenzdeɪ/',                   'thứ Tư',
        E'every Wednesday\nnext Wednesday\nWednesday evening', E'on + thứ: on Wednesday\non Wednesdays = mỗi thứ Tư',
        E'Wednesday is in the middle of the week.\nI go swimming on Wednesdays.'),
    (4, 'Thursday',  '/ˈθɜːzdeɪ/ (Mỹ /ˈθɝːzdeɪ/)',   'thứ Năm',
        E'every Thursday\nnext Thursday\nThursday night',      E'on + thứ: on Thursday\non Thursdays = mỗi thứ Năm',
        E'See you on Thursday.\nThe test is next Thursday.'),
    (5, 'Friday',    '/ˈfraɪdeɪ/',                   'thứ Sáu',
        E'every Friday\nnext Friday\nFriday evening',          E'on + thứ: on Friday\non Fridays = mỗi thứ Sáu',
        E'Friday is my favourite day of the week.\nWe often eat out on Friday evenings.'),
    (6, 'Saturday',  '/ˈsætədeɪ/ (Mỹ /ˈsætərdeɪ/)',  'thứ Bảy',
        E'every Saturday\nnext Saturday\nSaturday morning',    E'on + thứ: on Saturday\non Saturdays = mỗi thứ Bảy',
        E'I sleep late on Saturdays.\nLet''s go to the cinema this Saturday.'),
    (7, 'Sunday',    '/ˈsʌndeɪ/',                    'Chủ nhật',
        E'every Sunday\nnext Sunday\nSunday afternoon',        E'on + thứ: on Sunday\non Sundays = mỗi Chủ nhật',
        E'We visit our grandparents every Sunday.\nThe park is busy on Sunday afternoons.')
  ) as s (k, word, phonetic, meaning, colloc, pattern, example)
  where not exists (
    select 1 from public.cards c
    where c.deck_id = v_deck and c.deleted_at is null and trim(c.word) = s.word
  );

  get diagnostics v_added = row_count;
  raise notice 'Đã thêm % thẻ vào bộ "%" (% thẻ đã có sẵn nên bỏ qua).', v_added, v_deck_name, 7 - v_added;
end $$;

-- Kiểm tra: phải thấy ngay_trong_tuan = 7
select d.name,
       count(*) filter (where c.word in ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday')) as ngay_trong_tuan
from public.decks d
join public.cards c on c.deck_id = d.id and c.deleted_at is null
where lower(trim(d.name)) = 'new' and d.deleted_at is null
group by d.id, d.name;

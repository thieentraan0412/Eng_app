-- Trang "Từ vựng": thêm vào bộ "Số đếm 1–100" 4 số lớn: 1,000 · 10,000 · 100,000 · 1,000,000.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại: số nào đã có trong bộ thì bỏ qua
-- (so theo chữ số trong từ, VD "1000" / "1,000", hoặc cách viết chữ, VD "one thousand" / "a thousand").
--
-- Thứ tự: 4 thẻ được xếp ngay sau thẻ 100 theo chiều của bộ
--   bộ xếp 1 → 100 từ trên xuống: thẻ mới nằm dưới 100 (100, 1,000, 10,000, 100,000, 1,000,000)
--   bộ xếp 100 → 1 từ trên xuống: thẻ mới nằm trên 100 (1,000,000, …, 1,000, 100)
-- Bộ chưa có thẻ 100 thì thẻ mới xuống cuối bộ.
--
-- Mỗi thẻ: phiên âm, nghĩa tiếng Việt (kèm cách viết số tiếng Anh: dấu phẩy tách hàng nghìn),
--          collocation, pattern (không thêm -s sau số; thousands of / millions of), ví dụ đời thường.

do $$
declare
  -- Email đăng nhập app. Để trống = tự lấy tài khoản có bộ từ tên "Số đếm …".
  v_email     text := '';
  -- Tên bộ từ. Để trống = tự tìm bộ có tên bắt đầu bằng "Số đếm" (không phân biệt hoa thường).
  v_deck_name text := '';
  v_user      uuid;
  v_deck      uuid;
  v_name      text;
  v_names     text;
  v_count     int;
  v_added     int;
  v_t1        timestamptz;
  v_t100      timestamptz;
  v_tmin      timestamptz;
  v_anchor    timestamptz;
  v_dir       int;   -- +1: thẻ mới mới hơn thẻ 100 (nằm trên); −1: cũ hơn (nằm dưới)
begin
  if v_email <> '' then
    select id into v_user from auth.users where lower(email) = lower(v_email);
    if v_user is null then
      raise exception 'Không có tài khoản nào với email %', v_email;
    end if;
  end if;

  select count(*), min(id::text)::uuid, min(user_id::text)::uuid, min(name), string_agg(name, ' | ')
    into v_count, v_deck, v_user, v_name, v_names
  from public.decks
  where deleted_at is null
    and (v_user is null or user_id = v_user)
    and case when v_deck_name <> '' then lower(trim(name)) = lower(trim(v_deck_name))
             else lower(translate(normalize(trim(name), NFC), 'ĐỐẾ', 'đốế')) like normalize('số đếm%', NFC)
                  or lower(trim(name)) like 'so dem%' end;

  if v_count = 0 then
    raise exception 'Không tìm thấy bộ "Số đếm 1–100". Hãy điền đúng tên bộ vào v_deck_name ở đầu script rồi chạy lại.';
  elsif v_count > 1 then
    raise exception 'Tìm thấy % bộ khớp tên: %. Hãy điền v_deck_name (và/hoặc v_email) ở đầu script.', v_count, v_names;
  end if;

  -- Tìm giờ tạo của thẻ 1 và thẻ 100 để biết bộ đang xếp theo chiều nào.
  -- Số của thẻ: chữ số trong word ("100"), hoặc word là "one" / "one hundred", hoặc chữ số trong meaning.
  with c as (
    select created_at,
           regexp_replace(word, '[^0-9]', '', 'g')                                      as w_dig,
           trim(regexp_replace(lower(word), '[^a-z]+', ' ', 'g'))                       as w_txt,
           regexp_replace(substring(meaning from '[0-9][0-9.,]*'), '[.,]', '', 'g')     as m_dig
    from public.cards
    where deck_id = v_deck and deleted_at is null
  ),
  k as (
    select created_at,
           case when w_dig <> '' then w_dig
                when w_txt = 'one' then '1'
                when w_txt in ('one hundred', 'a hundred', 'hundred') then '100'
                else m_dig end as num
    from c
  )
  select max(created_at) filter (where num = '1'),
         max(created_at) filter (where num = '100'),
         min(created_at)
    into v_t1, v_t100, v_tmin
  from k;

  if v_t100 is null then
    v_anchor := coalesce(v_tmin, clock_timestamp());
    v_dir    := -1;
    raise notice 'Bộ chưa có thẻ 100: 4 thẻ mới được xếp xuống cuối bộ.';
  else
    v_anchor := v_t100;
    -- Trang Từ vựng xếp thẻ mới nhất lên trên. Thẻ 100 mới hơn thẻ 1 = bộ đang xếp 100 → 1.
    v_dir    := case when v_t1 is not null and v_t1 < v_t100 then 1 else -1 end;
  end if;

  -- k = thứ tự tính từ thẻ 100 (1 = 1,000 sát thẻ 100). Thẻ k có giờ tạo = mốc ± k mili-giây.
  insert into public.cards
    (user_id, deck_id, word, pos, phonetic, meaning, collocation, pattern, example, created_at, updated_at)
  select v_user, v_deck, s.word, 'num', s.phonetic, s.meaning, s.colloc, s.pattern, s.example,
         v_anchor + v_dir * s.k * interval '1 millisecond',
         v_anchor + v_dir * s.k * interval '1 millisecond'
  from (values
    (1, '1000', array['one thousand', 'a thousand', 'thousand'],
        'one thousand', '/wʌn ˈθaʊznd/',
        'một nghìn / một ngàn (1,000)',
        E'a thousand / one thousand\nthousands of people\nfive thousand dollars',
        E'số + thousand (KHÔNG thêm -s): two thousand, five thousand\nthousands of + N số nhiều = hàng nghìn\nViết số: tiếng Anh tách hàng nghìn bằng dấu phẩy 1,000 (tiếng Việt dùng dấu chấm 1.000)',
        E'The ticket costs one thousand dollars.\nThousands of people came to the concert.'),
    (2, '10000', array['ten thousand'],
        'ten thousand', '/ten ˈθaʊznd/',
        'mười nghìn / một vạn (10,000)',
        E'ten thousand steps\nten thousand people\ntens of thousands of',
        E'ten thousand = 10 × 1,000 (tiếng Anh không có từ riêng cho "vạn")\ntens of thousands of + N = hàng chục nghìn',
        E'Try to walk ten thousand steps a day.\nTens of thousands of fans watched the match.'),
    (3, '100000', array['one hundred thousand', 'a hundred thousand', 'hundred thousand'],
        'one hundred thousand', '/wʌn ˈhʌndrəd ˈθaʊznd/',
        'một trăm nghìn (100,000)',
        E'a hundred thousand\none hundred thousand dong\nhundreds of thousands of',
        E'one hundred thousand = 100 × 1,000\nhundreds of thousands of + N = hàng trăm nghìn',
        E'This shirt costs one hundred thousand dong.\nHundreds of thousands of trees were planted last year.'),
    (4, '1000000', array['one million', 'a million', 'million'],
        'one million', '/wʌn ˈmɪljən/',
        'một triệu (1,000,000)',
        E'a million dollars\nmillions of people\nhalf a million',
        E'số + million (KHÔNG thêm -s): two million, ten million\nmillions of + N số nhiều = hàng triệu',
        E'The film was watched by one million people.\nMillions of people use this app every day.')
  ) as s (k, num, variants, word, phonetic, meaning, colloc, pattern, example)
  where not exists (
    select 1 from public.cards c
    where c.deck_id = v_deck and c.deleted_at is null
      and (regexp_replace(c.word, '[^0-9]', '', 'g') = s.num
           or trim(regexp_replace(lower(c.word), '[^a-z]+', ' ', 'g')) = any (s.variants))
  );

  get diagnostics v_added = row_count;
  raise notice 'Đã thêm % thẻ vào bộ "%" (% số đã có sẵn nên bỏ qua).', v_added, v_name, 4 - v_added;
end $$;

-- Kiểm tra: thấy 1,000 · 10,000 · 100,000 · 1,000,000 nằm cạnh thẻ 100, theo thứ tự hiển thị trong app.
select c.word, c.meaning
from public.decks d
join public.cards c on c.deck_id = d.id and c.deleted_at is null
where d.deleted_at is null
  and (lower(translate(normalize(trim(d.name), NFC), 'ĐỐẾ', 'đốế')) like normalize('số đếm%', NFC)
       or lower(trim(d.name)) like 'so dem%')
order by c.created_at desc;

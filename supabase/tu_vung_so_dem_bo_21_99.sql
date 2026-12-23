-- Trang "Từ vựng": bộ "Số đếm 1–100" chỉ giữ 1 → 20 và các số tròn chục 30, 40, …, 100.
-- Xóa 72 thẻ còn lại: 21–29, 31–39, …, 91–99.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại: lần sau không còn thẻ nào để xóa.
--
-- Số của mỗi thẻ được đọc theo thứ tự:
--   1. chữ số trong cột word (VD "21", "21 - twenty-one")
--   2. số viết bằng chữ trong word (VD "twenty-one", "Twenty One", "one hundred")
--   3. chữ số trong cột meaning (VD word "twenty-one", meaning "21 — hai mươi mốt")
-- Thẻ không đọc ra số thì GIỮ NGUYÊN, và được liệt kê ở thông báo (tab Messages / Notices).
--
-- Xóa giống nút xóa trong app: chỉ đặt deleted_at, dữ liệu vẫn còn trong bảng.
-- Hoàn tác (chạy NGAY sau khi xóa, trước khi xóa tay thêm thẻ nào trong bộ này):
--   update public.cards set deleted_at = null
--   where deck_id = '<id bộ — có trong thông báo>'
--     and deleted_at = (select max(deleted_at) from public.cards where deck_id = '<id bộ>');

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
  v_total     int;
  v_deleted   int;
  v_list      text;
  v_unknown   text;
  v_now       timestamptz := clock_timestamp();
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

  with nums (w, v) as (values
    ('one', 1), ('two', 2), ('three', 3), ('four', 4), ('five', 5),
    ('six', 6), ('seven', 7), ('eight', 8), ('nine', 9), ('ten', 10),
    ('eleven', 11), ('twelve', 12), ('thirteen', 13), ('fourteen', 14), ('fifteen', 15),
    ('sixteen', 16), ('seventeen', 17), ('eighteen', 18), ('nineteen', 19),
    ('twenty', 20), ('thirty', 30), ('forty', 40), ('fourty', 40), ('fifty', 50),
    ('sixty', 60), ('seventy', 70), ('eighty', 80), ('ninety', 90)
  ),
  c as (
    select id, word,
           substring(word from '[0-9]{1,6}')    as w_dig,
           substring(meaning from '[0-9]{1,6}') as m_dig,
           -- "Twenty-One" → {twenty, one}: bỏ mọi ký tự không phải a–z
           regexp_split_to_array(trim(regexp_replace(lower(word), '[^a-z]+', ' ', 'g')), ' ') as toks
    from public.cards
    where deck_id = v_deck and deleted_at is null
  ),
  p as (
    select c.id, c.word,
           coalesce(
             c.w_dig::int,
             case
               when array_to_string(c.toks, ' ') in ('hundred', 'one hundred', 'a hundred') then 100
               when array_length(c.toks, 1) = 1 then
                 (select n.v from nums n where n.w = c.toks[1])
               when array_length(c.toks, 1) = 2 then
                 (select t.v + u.v from nums t, nums u
                  where t.w = c.toks[1] and u.w = c.toks[2]
                    and t.v >= 20 and u.v between 1 and 9)
             end,
             c.m_dig::int
           ) as n
    from c
  ),
  del as (
    update public.cards x
       set deleted_at = v_now
      from p
     where x.id = p.id
       and p.n between 21 and 99 and p.n % 10 <> 0
    returning x.id
  )
  select (select count(*) from p),
         (select count(*) from del),
         (select string_agg(p.word, ', ' order by p.n) from p where p.id in (select id from del)),
         (select string_agg(p.word, ', ') from p where p.n is null)
    into v_total, v_deleted, v_list, v_unknown;

  raise notice 'Bộ "%" (id %): có % thẻ, đã xóa %, còn lại %.',
    v_name, v_deck, v_total, v_deleted, v_total - v_deleted;
  if v_deleted > 0 then
    raise notice 'Đã xóa: %', v_list;
  end if;
  if v_unknown is not null then
    raise notice 'Không đọc ra số nên giữ nguyên: %', v_unknown;
  end if;
end $$;

-- Kiểm tra: bộ chỉ còn 1 → 20 và 30, 40, …, 100 (28 thẻ nếu bộ đủ 1–100), theo thứ tự hiển thị trong app.
select c.word, c.meaning
from public.decks d
join public.cards c on c.deck_id = d.id and c.deleted_at is null
where d.deleted_at is null
  and (lower(translate(normalize(trim(d.name), NFC), 'ĐỐẾ', 'đốế')) like normalize('số đếm%', NFC)
       or lower(trim(d.name)) like 'so dem%')
order by c.created_at desc;

-- Trang "Từ vựng": thêm vào bộ từ "New" 26 chữ cái tiếng Anh (A–Z) và 12 tháng trong năm.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại: từ nào đã có trong bộ thì bỏ qua.
-- Trang Từ vựng xếp thẻ mới nhất lên trên, nên các thẻ được đặt giờ tạo để hiện đúng thứ tự
-- A → Z rồi January → December ở đầu bộ.
--
-- Chữ cái: nghĩa = số thứ tự + cách đọc tên chữ (IPA giọng Anh, ≈ cách đọc gần đúng),
--          ví dụ = "A is for apple." + đánh vần một từ quen thuộc.
-- Tháng:   nghĩa tiếng Việt, collocation đầu/giữa/cuối tháng, pattern in + tháng / on + ngày,
--          ví dụ gắn với ngày lễ quen thuộc.

do $$
declare
  -- Email đăng nhập app. Để trống = tự lấy tài khoản có bộ từ tên "New".
  v_email     text := '';
  v_deck_name text := 'New';
  v_user      uuid;
  v_deck      uuid;
  v_count     int;
  v_added     int;
  v_start     timestamptz := clock_timestamp();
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

  -- k = thứ tự hiển thị (1 = trên cùng). Thẻ k có giờ tạo = lúc chạy − k giây.
  insert into public.cards
    (user_id, deck_id, word, pos, phonetic, meaning, collocation, pattern, example, created_at, updated_at)
  select v_user, v_deck, s.word, s.pos, s.phonetic, s.meaning, s.colloc, s.pattern, s.example,
         v_start - s.k * interval '1 second', v_start - s.k * interval '1 second'
  from (values
    -- ---------- Bảng chữ cái ----------
    ( 1, 'A', 'letter', '/eɪ/',               'chữ cái thứ 1 · đọc /eɪ/ (≈ ây)',                  ',', ',', E'A is for apple.\nApple is spelled A-P-P-L-E.'),
    ( 2, 'B', 'letter', '/biː/',              'chữ cái thứ 2 · đọc /biː/ (≈ bi)',                 ',', ',', E'B is for book.\nBook is spelled B-O-O-K.'),
    ( 3, 'C', 'letter', '/siː/',              'chữ cái thứ 3 · đọc /siː/ (≈ xi)',                 ',', ',', E'C is for cat.\nCat is spelled C-A-T.'),
    ( 4, 'D', 'letter', '/diː/',              'chữ cái thứ 4 · đọc /diː/ (≈ đi)',                 ',', ',', E'D is for dog.\nDog is spelled D-O-G.'),
    ( 5, 'E', 'letter', '/iː/',               'chữ cái thứ 5 · đọc /iː/ (≈ i)',                   ',', ',', E'E is for egg.\nEgg is spelled E-G-G.'),
    ( 6, 'F', 'letter', '/ef/',               'chữ cái thứ 6 · đọc /ef/ (≈ ép)',                  ',', ',', E'F is for fish.\nFish is spelled F-I-S-H.'),
    ( 7, 'G', 'letter', '/dʒiː/',             'chữ cái thứ 7 · đọc /dʒiː/ (≈ dzi)',               ',', ',', E'G is for girl.\nGirl is spelled G-I-R-L.'),
    ( 8, 'H', 'letter', '/eɪtʃ/',             'chữ cái thứ 8 · đọc /eɪtʃ/ (≈ ây-chờ)',            ',', ',', E'H is for house.\nHouse is spelled H-O-U-S-E.'),
    ( 9, 'I', 'letter', '/aɪ/',               'chữ cái thứ 9 · đọc /aɪ/ (≈ ai)',                  ',', ',', E'I is for ice cream.\nIce cream is spelled I-C-E C-R-E-A-M.'),
    (10, 'J', 'letter', '/dʒeɪ/',             'chữ cái thứ 10 · đọc /dʒeɪ/ (≈ dzây)',             ',', ',', E'J is for juice.\nJuice is spelled J-U-I-C-E.'),
    (11, 'K', 'letter', '/keɪ/',              'chữ cái thứ 11 · đọc /keɪ/ (≈ cây)',               ',', ',', E'K is for kite.\nKite is spelled K-I-T-E.'),
    (12, 'L', 'letter', '/el/',               'chữ cái thứ 12 · đọc /el/ (≈ eo)',                 ',', ',', E'L is for lion.\nLion is spelled L-I-O-N.'),
    (13, 'M', 'letter', '/em/',               'chữ cái thứ 13 · đọc /em/ (≈ em)',                 ',', ',', E'M is for milk.\nMilk is spelled M-I-L-K.'),
    (14, 'N', 'letter', '/en/',               'chữ cái thứ 14 · đọc /en/ (≈ en)',                 ',', ',', E'N is for nose.\nNose is spelled N-O-S-E.'),
    (15, 'O', 'letter', '/əʊ/ (Mỹ /oʊ/)',     'chữ cái thứ 15 · đọc /əʊ/ (≈ âu)',                 ',', ',', E'O is for orange.\nOrange is spelled O-R-A-N-G-E.'),
    (16, 'P', 'letter', '/piː/',              'chữ cái thứ 16 · đọc /piː/ (≈ pi)',                ',', ',', E'P is for pen.\nPen is spelled P-E-N.'),
    (17, 'Q', 'letter', '/kjuː/',             'chữ cái thứ 17 · đọc /kjuː/ (≈ kiu)',              ',', ',', E'Q is for queen.\nQueen is spelled Q-U-E-E-N.'),
    (18, 'R', 'letter', '/ɑː/ (Mỹ /ɑːr/)',    'chữ cái thứ 18 · đọc /ɑː/ (≈ a)',                  ',', ',', E'R is for rabbit.\nRabbit is spelled R-A-B-B-I-T.'),
    (19, 'S', 'letter', '/es/',               'chữ cái thứ 19 · đọc /es/ (≈ ét)',                 ',', ',', E'S is for sun.\nSun is spelled S-U-N.'),
    (20, 'T', 'letter', '/tiː/',              'chữ cái thứ 20 · đọc /tiː/ (≈ ti)',                ',', ',', E'T is for tree.\nTree is spelled T-R-E-E.'),
    (21, 'U', 'letter', '/juː/',              'chữ cái thứ 21 · đọc /juː/ (≈ iu)',                ',', ',', E'U is for umbrella.\nUmbrella is spelled U-M-B-R-E-L-L-A.'),
    (22, 'V', 'letter', '/viː/',              'chữ cái thứ 22 · đọc /viː/ (≈ vi)',                ',', ',', E'V is for violin.\nViolin is spelled V-I-O-L-I-N.'),
    (23, 'W', 'letter', '/ˈdʌbljuː/',         'chữ cái thứ 23 · đọc /ˈdʌbljuː/ (≈ đắp-bồ-liu)',   ',', ',', E'W is for water.\nWater is spelled W-A-T-E-R.'),
    (24, 'X', 'letter', '/eks/',              'chữ cái thứ 24 · đọc /eks/ (≈ éc-xờ)',             ',', ',', E'X is for x-ray.\nBox is spelled B-O-X.'),
    (25, 'Y', 'letter', '/waɪ/',              'chữ cái thứ 25 · đọc /waɪ/ (≈ quai)',              ',', ',', E'Y is for yellow.\nYellow is spelled Y-E-L-L-O-W.'),
    (26, 'Z', 'letter', '/zed/ (Mỹ /ziː/)',   'chữ cái thứ 26 · đọc /zed/ (≈ dét)',               ',', ',', E'Z is for zebra.\nZebra is spelled Z-E-B-R-A.'),

    -- ---------- Các tháng trong năm ----------
    (27, 'January',   'n', '/ˈdʒænjuəri/',                     'tháng Một (tháng 1)',
         E'early January\nmid-January\nlate January',     E'in + tháng: in January\non + ngày tháng: on 1 January',
         E'My birthday is in January.\nNew Year''s Day is on 1 January.'),
    (28, 'February',  'n', '/ˈfebruəri/',                      'tháng Hai (tháng 2)',
         E'early February\nmid-February\nlate February',  E'in + tháng: in February\non + ngày tháng: on 14 February',
         E'There are 28 days in February.\nValentine''s Day is on 14 February.'),
    (29, 'March',     'n', '/mɑːtʃ/ (Mỹ /mɑːrtʃ/)',            'tháng Ba (tháng 3)',
         E'early March\nmid-March\nlate March',              E'in + tháng: in March\non + ngày tháng: on 8 March',
         E'Spring begins in March.\nInternational Women''s Day is on 8 March.'),
    (30, 'April',     'n', '/ˈeɪprəl/',                        'tháng Tư (tháng 4)',
         E'early April\nmid-April\nlate April',              E'in + tháng: in April\non + ngày tháng: on 30 April',
         E'It often rains in April.\nReunification Day in Vietnam is on 30 April.'),
    (31, 'May',       'n', '/meɪ/',                            'tháng Năm (tháng 5)',
         E'early May\nmid-May\nlate May',                    E'in + tháng: in May\non + ngày tháng: on 1 May',
         E'The exams start in May.\nLabour Day is on 1 May.'),
    (32, 'June',      'n', '/dʒuːn/',                          'tháng Sáu (tháng 6)',
         E'early June\nmid-June\nlate June',                 E'in + tháng: in June\non + ngày tháng: on 1 June',
         E'The summer holidays begin in June.\nChildren''s Day is on 1 June.'),
    (33, 'July',      'n', '/dʒuˈlaɪ/',                        'tháng Bảy (tháng 7)',
         E'early July\nmid-July\nlate July',                 E'in + tháng: in July\non + ngày tháng: on 15 July',
         E'It is very hot in July.\nWe went to the beach on 15 July.'),
    (34, 'August',    'n', '/ˈɔːɡəst/ (Mỹ /ˈɑːɡəst/)',         'tháng Tám (tháng 8)',
         E'early August\nmid-August\nlate August',           E'in + tháng: in August\non + ngày tháng: on 20 August',
         E'Many families go on holiday in August.\nSchool starts again in late August.'),
    (35, 'September', 'n', '/sepˈtembə(r)/',                   'tháng Chín (tháng 9)',
         E'early September\nmid-September\nlate September',  E'in + tháng: in September\non + ngày tháng: on 2 September',
         E'The new school year starts in September.\nVietnam''s National Day is on 2 September.'),
    (36, 'October',   'n', '/ɒkˈtəʊbə(r)/ (Mỹ /ɑːkˈtoʊbər/)',  'tháng Mười (tháng 10)',
         E'early October\nmid-October\nlate October',        E'in + tháng: in October\non + ngày tháng: on 31 October',
         E'The weather gets cooler in October.\nHalloween is on 31 October.'),
    (37, 'November',  'n', '/nəʊˈvembə(r)/',                   'tháng Mười Một (tháng 11)',
         E'early November\nmid-November\nlate November',     E'in + tháng: in November\non + ngày tháng: on 20 November',
         E'It gets cold in November.\nVietnamese Teachers'' Day is on 20 November.'),
    (38, 'December',  'n', '/dɪˈsembə(r)/',                    'tháng Mười Hai (tháng 12)',
         E'early December\nmid-December\nlate December',     E'in + tháng: in December\non + ngày tháng: on 25 December',
         E'December is the last month of the year.\nChristmas Day is on 25 December.')
  ) as s (k, word, pos, phonetic, meaning, colloc, pattern, example)
  where not exists (
    select 1 from public.cards c
    where c.deck_id = v_deck and c.deleted_at is null and trim(c.word) = s.word
  );

  get diagnostics v_added = row_count;
  raise notice 'Đã thêm % thẻ vào bộ "%" (% thẻ đã có sẵn nên bỏ qua).', v_added, v_deck_name, 38 - v_added;
end $$;

-- Kiểm tra: phải thấy chu_cai = 26, thang = 12
select d.name,
       count(*) filter (where c.pos = 'letter' and c.word ~ '^[A-Z]$') as chu_cai,
       count(*) filter (where c.word in ('January','February','March','April','May','June','July',
                                         'August','September','October','November','December')) as thang
from public.decks d
join public.cards c on c.deck_id = d.id and c.deleted_at is null
where lower(trim(d.name)) = 'new' and d.deleted_at is null
group by d.id, d.name;

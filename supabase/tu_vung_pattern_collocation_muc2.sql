-- Trang "Từ vựng": thêm toàn bộ mục "2. Collocation & pattern thông dụng" của tài liệu
-- "Hướng phát triển ý cho IELTS Writing Task 2" (DATA/huong-dan-song-ngu.md, mục 2.1–2.10)
-- vào bộ từ "Pattern" — 85 pattern, 10 nhóm.
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại: pattern nào đã có trong bộ thì bỏ qua.
--
-- Mỗi thẻ:
--   word        = pattern tiếng Anh (VD: allow sb to do sth) — "…" viết thành "..." cho dễ gõ khi ôn
--   pos         = mức độ · kỹ năng (W = Writing, S = Speaking), VD: Cơ bản · W·S
--   meaning     = nghĩa tiếng Việt
--   collocation = cụm in đậm trong câu ví dụ (cụm nên học thuộc)
--   pattern     = nhóm trong tài liệu, VD: 2.1 Cho phép, giúp đỡ, khuyến khích
--   example     = câu ví dụ tiếng Anh
-- So trùng với thẻ đã có: bỏ qua hoa/thường, dấu câu, khoảng trắng; somebody/someone = sb,
-- something = sth (VD thẻ "Allow somebody to do something." cũng được coi là đã có).
-- Trang Từ vựng xếp thẻ mới nhất lên trên, nên giờ tạo được đặt để thẻ hiện đúng thứ tự 2.1 → 2.10.
--
-- File này sinh tự động từ DATA/huong-dan-song-ngu.md.

do $$
declare
  -- Email đăng nhập app. Để trống = tự lấy tài khoản có bộ từ tên "Pattern".
  v_email     text := '';
  -- Tên bộ từ. Để trống = tự tìm bộ tên Pattern / Patterns / Parttern (không phân biệt hoa thường).
  v_deck_name text := '';
  v_user      uuid;
  v_deck      uuid;
  v_name      text;
  v_count     int;
  v_added     int;
  v_start     timestamptz := clock_timestamp();
begin
  if v_email <> '' then
    select id into v_user from auth.users where lower(email) = lower(v_email);
    if v_user is null then
      raise exception 'Không có tài khoản nào với email %', v_email;
    end if;
  end if;

  select count(*), min(id::text)::uuid, min(user_id::text)::uuid, min(name)
    into v_count, v_deck, v_user, v_name
  from public.decks
  where deleted_at is null
    and (v_user is null or user_id = v_user)
    and case when v_deck_name <> '' then lower(trim(name)) = lower(trim(v_deck_name))
             else lower(trim(name)) in ('pattern', 'patterns', 'parttern', 'partterns') end;

  if v_count = 0 then
    raise exception 'Không tìm thấy bộ từ Pattern. Hãy tạo bộ này ở trang Từ vựng (hoặc điền v_deck_name) rồi chạy lại.';
  elsif v_count > 1 then
    raise exception 'Tìm thấy % bộ từ khớp tên Pattern. Hãy điền v_email và/hoặc v_deck_name ở đầu script.', v_count;
  end if;

  -- k = thứ tự hiển thị (1 = trên cùng). Thẻ k có giờ tạo = lúc chạy − k giây.
  insert into public.cards
    (user_id, deck_id, word, pos, meaning, collocation, pattern, example, created_at, updated_at)
  select v_user, v_deck, s.word, s.pos, s.meaning, s.colloc, s.pattern, s.example,
         v_start - s.k * interval '1 second', v_start - s.k * interval '1 second'
  from (values
    -- ---------- 2.1 Cho phép, giúp đỡ, khuyến khích ----------
    ( 1, E'allow sb to do sth', E'Cơ bản · W·S', E'cho phép ai làm gì',
         E'allows students to learn', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'The Internet allows students to learn at their own pace.'),
    ( 2, E'let sb do sth', E'Cơ bản · W·S', E'để ai làm gì (thân mật, hay dùng khi nói)',
         E'let me choose', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'My parents let me choose my own university.'),
    ( 3, E'help sb (to) do sth', E'Cơ bản · W·S', E'giúp ai làm gì',
         E'helps people stay', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Regular exercise helps people stay healthy.'),
    ( 4, E'encourage sb to do sth', E'Cơ bản · W·S', E'khuyến khích ai làm gì',
         E'encourage young people to use', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Free bus passes encourage young people to use public transport.'),
    ( 5, E'enable sb to do sth', E'Trung cấp · W', E'giúp ai có khả năng làm gì',
         E'enables customers to manage', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Online banking enables customers to manage their money from home.'),
    ( 6, E'make it possible for sb to do sth', E'Trung cấp · W·S', E'giúp ai có thể làm gì',
         E'make it possible for families to stay', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Video calls make it possible for families to stay in touch across countries.'),
    ( 7, E'provide sb with sth', E'Trung cấp · W', E'cung cấp cho ai cái gì',
         E'provide students with', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Schools should provide students with practical skills.'),
    ( 8, E'equip sb with sth', E'Trung cấp · W', E'trang bị cho ai cái gì',
         E'equip graduates with', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'University courses equip graduates with the knowledge employers need.'),
    ( 9, E'persuade sb to do sth', E'Trung cấp · W·S', E'thuyết phục ai làm gì',
         E'persuades children to buy', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Advertising often persuades children to buy unhealthy snacks.'),
    (10, E'empower sb to do sth', E'Nâng cao · W', E'tạo sức mạnh, trao quyền cho ai làm gì',
         E'empowers women to become', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Education empowers women to become financially independent.'),
    (11, E'pave the way for sth', E'Nâng cao · W', E'mở đường cho điều gì',
         E'paved the way for', E'2.1 Cho phép, giúp đỡ, khuyến khích',
         E'Cheap air travel has paved the way for mass tourism.'),
    -- ---------- 2.2 Ngăn cản, bắt buộc ----------
    (12, E'stop sb (from) doing sth', E'Cơ bản · W·S', E'ngăn ai làm gì',
         E'stop many families from buying', E'2.2 Ngăn cản, bắt buộc',
         E'High prices stop many families from buying fresh food.'),
    (13, E'make sb do sth', E'Cơ bản · W·S', E'bắt / khiến ai làm gì',
         E'make people feel', E'2.2 Ngăn cản, bắt buộc',
         E'Long working hours make people feel exhausted.'),
    (14, E'prevent sb from doing sth', E'Trung cấp · W·S', E'ngăn cản ai làm gì',
         E'prevent factories from dumping', E'2.2 Ngăn cản, bắt buộc',
         E'Strict laws prevent factories from dumping waste into rivers.'),
    (15, E'discourage sb from doing sth', E'Trung cấp · W', E'làm ai nản, không muốn làm gì',
         E'discourage people from smoking', E'2.2 Ngăn cản, bắt buộc',
         E'Heavy taxes discourage people from smoking.'),
    (16, E'force / compel sb to do sth', E'Trung cấp · W', E'buộc ai phải làm gì',
         E'force young people to live', E'2.2 Ngăn cản, bắt buộc',
         E'Rising rents force young people to live with their parents.'),
    (17, E'require sb to do sth', E'Trung cấp · W', E'yêu cầu ai làm gì',
         E'requires drivers to wear', E'2.2 Ngăn cản, bắt buộc',
         E'The law requires drivers to wear seat belts.'),
    (18, E'deter sb from doing sth', E'Nâng cao · W', E'răn đe để ai không làm gì',
         E'deter young people from committing', E'2.2 Ngăn cản, bắt buộc',
         E'Harsh punishments may deter young people from committing crimes.'),
    (19, E'prohibit / ban sb from doing sth', E'Nâng cao · W', E'cấm ai làm gì',
         E'prohibit companies from advertising', E'2.2 Ngăn cản, bắt buộc',
         E'Some countries prohibit companies from advertising junk food to children.'),
    (20, E'deprive sb of sth', E'Nâng cao · W', E'tước đi của ai cái gì',
         E'deprives children of', E'2.2 Ngăn cản, bắt buộc',
         E'Excessive screen time deprives children of sleep and exercise.'),
    (21, E'hinder / impede sth', E'Nâng cao · W', E'cản trở điều gì',
         E'hinders economic growth', E'2.2 Ngăn cản, bắt buộc',
         E'Poor infrastructure hinders economic growth in rural areas.'),
    -- ---------- 2.3 Nguyên nhân – kết quả ----------
    (22, E'because + clause / because of + noun', E'Cơ bản · W·S', E'vì, bởi vì',
         E'because of', E'2.3 Nguyên nhân – kết quả',
         E'Many people move to cities because of better job opportunities.'),
    (23, E'so + clause / As a result, ...', E'Cơ bản · W·S', E'vì vậy, do đó',
         E'so', E'2.3 Nguyên nhân – kết quả',
         E'Fast food is cheap, so many families eat it every day.'),
    (24, E'lead to sth', E'Cơ bản · W·S', E'dẫn đến',
         E'lead to', E'2.3 Nguyên nhân – kết quả',
         E'Lack of sleep can lead to poor concentration.'),
    (25, E'result in sth / result from sth', E'Trung cấp · W', E'gây ra / bắt nguồn từ',
         E'results in', E'2.3 Nguyên nhân – kết quả',
         E'Deforestation results in the loss of wildlife habitats.'),
    (26, E'be caused by / stem from sth', E'Trung cấp · W', E'do … gây ra / bắt nguồn từ',
         E'stem from', E'2.3 Nguyên nhân – kết quả',
         E'Many health problems stem from a sedentary lifestyle.'),
    (27, E'have a positive / negative impact on sth', E'Trung cấp · W', E'có tác động tích cực / tiêu cực đến',
         E'has a negative impact on', E'2.3 Nguyên nhân – kết quả',
         E'Social media has a negative impact on teenagers'' self-esteem.'),
    (28, E'due to / owing to + noun', E'Trung cấp · W', E'do, bởi',
         E'due to', E'2.3 Nguyên nhân – kết quả',
         E'Traffic jams are getting worse due to the rise in private cars.'),
    (29, E'give rise to sth', E'Nâng cao · W', E'làm nảy sinh',
         E'given rise to', E'2.3 Nguyên nhân – kết quả',
         E'Rapid urbanisation has given rise to a housing crisis.'),
    (30, E'be largely attributable to sth', E'Nâng cao · W', E'phần lớn là do',
         E'is largely attributable to', E'2.3 Nguyên nhân – kết quả',
         E'The rise in obesity is largely attributable to processed food.'),
    (31, E'..., which in turn + V', E'Nâng cao · W', E'điều này đến lượt nó lại …',
         E'which in turn', E'2.3 Nguyên nhân – kết quả',
         E'Pollution damages crops, which in turn pushes up food prices.'),
    (32, E'A, coupled with B, means that ...', E'Nâng cao · W', E'A cộng với B khiến cho …',
         E'coupled with\nmean that', E'2.3 Nguyên nhân – kết quả',
         E'Low wages, coupled with high rents, mean that many workers cannot save.'),
    -- ---------- 2.4 Nêu quan điểm ----------
    (33, E'I think / I believe that ...', E'Cơ bản · W·S', E'tôi nghĩ / tôi tin rằng',
         E'I believe that', E'2.4 Nêu quan điểm',
         E'I believe that children should learn a second language early.'),
    (34, E'In my opinion, ...', E'Cơ bản · W·S', E'theo tôi',
         E'In my opinion', E'2.4 Nêu quan điểm',
         E'In my opinion, public transport should be free.'),
    (35, E'Personally, I''d say (that) ...', E'Cơ bản · S', E'cá nhân tôi thì cho rằng',
         E'Personally, I''d say', E'2.4 Nêu quan điểm',
         E'Personally, I''d say online learning suits adults better.'),
    (36, E'I am convinced that ...', E'Trung cấp · W', E'tôi tin chắc rằng',
         E'I am convinced that', E'2.4 Nêu quan điểm',
         E'I am convinced that education is the key to reducing poverty.'),
    (37, E'It seems to me that ...', E'Trung cấp · W·S', E'với tôi thì có vẻ như',
         E'It seems to me that', E'2.4 Nêu quan điểm',
         E'It seems to me that people spend too much time online.'),
    (38, E'From my perspective, ...', E'Trung cấp · W', E'từ góc nhìn của tôi',
         E'From my perspective', E'2.4 Nêu quan điểm',
         E'From my perspective, the benefits of tourism outweigh its drawbacks.'),
    (39, E'I would argue that ...', E'Nâng cao · W', E'tôi cho rằng (khi lập luận)',
         E'I would argue that', E'2.4 Nêu quan điểm',
         E'I would argue that the government should fund university education.'),
    (40, E'I am firmly of the view that ...', E'Nâng cao · W', E'tôi kiên quyết cho rằng',
         E'I am firmly of the view that', E'2.4 Nêu quan điểm',
         E'I am firmly of the view that animal testing should be banned.'),
    (41, E'It is widely believed that ... / X is widely believed to V', E'Nâng cao · W', E'nhiều người tin rằng',
         E'It is widely believed that', E'2.4 Nêu quan điểm',
         E'It is widely believed that technology makes life easier.'),
    -- ---------- 2.5 Nhượng bộ và đối lập ----------
    (42, E'but / however', E'Cơ bản · W·S', E'nhưng / tuy nhiên',
         E'However', E'2.5 Nhượng bộ và đối lập',
         E'Cars are convenient. However, they cause pollution.'),
    (43, E'although / even though + clause', E'Cơ bản · W·S', E'mặc dù',
         E'Although', E'2.5 Nhượng bộ và đối lập',
         E'Although online shopping is convenient, it reduces face-to-face contact.'),
    (44, E'despite / in spite of + noun / V-ing', E'Trung cấp · W', E'mặc dù',
         E'Despite', E'2.5 Nhượng bộ và đối lập',
         E'Despite its high cost, solar energy is becoming popular.'),
    (45, E'whereas / while + clause', E'Trung cấp · W', E'trong khi (đối lập)',
         E'whereas', E'2.5 Nhượng bộ và đối lập',
         E'Cities offer more jobs, whereas rural areas offer a slower pace of life.'),
    (46, E'On the one hand, ... On the other hand, ...', E'Trung cấp · W', E'một mặt … mặt khác …',
         E'On the one hand\nOn the other hand', E'2.5 Nhượng bộ và đối lập',
         E'On the one hand, fame brings money. On the other hand, it destroys privacy.'),
    (47, E'While it is true that ..., ...', E'Nâng cao · W', E'dù đúng là … nhưng …',
         E'While it is true that', E'2.5 Nhượng bộ và đối lập',
         E'While it is true that robots save money, they also cost jobs.'),
    (48, E'Admittedly, ... Nevertheless, ...', E'Nâng cao · W', E'phải thừa nhận là … dù vậy …',
         E'Admittedly\nNevertheless', E'2.5 Nhượng bộ và đối lập',
         E'Admittedly, taxes are unpopular. Nevertheless, they fund essential services.'),
    (49, E'Much as + clause, ...', E'Nâng cao · W', E'dù rất …',
         E'Much as', E'2.5 Nhượng bộ và đối lập',
         E'Much as I enjoy social media, I worry about its effect on young people.'),
    -- ---------- 2.6 So sánh ----------
    (50, E'more / less + adj + than', E'Cơ bản · W·S', E'hơn / kém hơn',
         E'more comfortable than', E'2.6 So sánh',
         E'Trains are more comfortable than buses.'),
    (51, E'as + adj + as', E'Cơ bản · W·S', E'bằng, ngang với',
         E'as effective as', E'2.6 So sánh',
         E'Online courses can be as effective as classroom lessons.'),
    (52, E'far / much / considerably + comparative', E'Trung cấp · W', E'hơn nhiều',
         E'far cheaper than', E'2.6 So sánh',
         E'Prevention is far cheaper than cure.'),
    (53, E'compared with / in comparison with sth', E'Trung cấp · W', E'so với',
         E'Compared with', E'2.6 So sánh',
         E'Compared with their parents, young people today have less job security.'),
    (54, E'the advantages outweigh the disadvantages', E'Trung cấp · W', E'lợi nhiều hơn hại',
         E'the advantages of\noutweigh the disadvantages', E'2.6 So sánh',
         E'In my view, the advantages of remote work outweigh the disadvantages.'),
    (55, E'The + comparative ..., the + comparative ...', E'Nâng cao · W', E'càng … càng …',
         E'The more\nthe less', E'2.6 So sánh',
         E'The more time children spend online, the less they exercise.'),
    (56, E'be superior / inferior to sth', E'Nâng cao · W', E'vượt trội / kém hơn',
         E'is superior to', E'2.6 So sánh',
         E'Face-to-face teaching is superior to online learning in terms of interaction.'),
    (57, E'by far the most + adj', E'Nâng cao · W', E'… nhất, bỏ xa',
         E'by far the most effective', E'2.6 So sánh',
         E'Education is by far the most effective way to reduce crime.'),
    -- ---------- 2.7 Giải pháp và đề xuất ----------
    (58, E'should / ought to + V', E'Cơ bản · W·S', E'nên',
         E'should invest', E'2.7 Giải pháp và đề xuất',
         E'The government should invest more in public hospitals.'),
    (59, E'One way to V is to V', E'Cơ bản · W·S', E'một cách để … là …',
         E'One way to reduce\nis to improve', E'2.7 Giải pháp và đề xuất',
         E'One way to reduce traffic is to improve public transport.'),
    (60, E'take measures / steps to V', E'Trung cấp · W', E'áp dụng biện pháp để',
         E'take measures to reduce', E'2.7 Giải pháp và đề xuất',
         E'Cities must take measures to reduce air pollution.'),
    (61, E'tackle / address / combat a problem', E'Trung cấp · W', E'giải quyết, đối phó với vấn đề',
         E'tackle the problem of', E'2.7 Giải pháp và đề xuất',
         E'Governments need to tackle the problem of youth unemployment.'),
    (62, E'It is essential / vital that sb (should) do sth', E'Trung cấp · W', E'điều thiết yếu là ai đó làm gì',
         E'It is essential that\nhave', E'2.7 Giải pháp và đề xuất',
         E'It is essential that every child have access to education.'),
    (63, E'go a long way towards V-ing', E'Nâng cao · W', E'góp phần lớn vào việc',
         E'go a long way towards reducing', E'2.7 Giải pháp và đề xuất',
         E'Free school meals would go a long way towards reducing child malnutrition.'),
    (64, E'It is high time sb did sth', E'Nâng cao · W', E'đã đến lúc ai đó phải làm gì',
         E'It is high time\ntook', E'2.7 Giải pháp và đề xuất',
         E'It is high time governments took climate change seriously.'),
    (65, E'strike a balance between A and B', E'Nâng cao · W', E'cân bằng giữa A và B',
         E'strike a balance between\nand', E'2.7 Giải pháp và đề xuất',
         E'Cities must strike a balance between development and conservation.'),
    -- ---------- 2.8 Điều kiện và giả định ----------
    (66, E'If + present, will + V', E'Cơ bản · W·S', E'nếu … thì sẽ (có thể xảy ra)',
         E'If\nwill be', E'2.8 Điều kiện và giả định',
         E'If we recycle more, there will be less waste.'),
    (67, E'If + past, would + V', E'Trung cấp · W·S', E'nếu … thì sẽ (giả định)',
         E'If\nwere\nwould use', E'2.8 Điều kiện và giả định',
         E'If public transport were free, more people would use it.'),
    (68, E'unless + clause', E'Trung cấp · W', E'trừ khi',
         E'Unless', E'2.8 Điều kiện và giả định',
         E'Unless action is taken, many species will disappear.'),
    (69, E'provided that / as long as + clause', E'Trung cấp · W·S', E'miễn là',
         E'as long as', E'2.8 Điều kiện và giả định',
         E'Technology is helpful as long as it is used responsibly.'),
    (70, E'Were sb to V, ...', E'Nâng cao · W', E'nếu ai đó … (đảo ngữ)',
         E'Were\nto raise', E'2.8 Điều kiện và giả định',
         E'Were the government to raise fuel taxes, people would drive less.'),
    (71, E'Should + S + V, ...', E'Nâng cao · W', E'nếu … (đảo ngữ, ít khả năng)',
         E'Should\ncontinue', E'2.8 Điều kiện và giả định',
         E'Should this trend continue, cities will become even more crowded.'),
    (72, E'Had sb done sth, ... would have ...', E'Nâng cao · W', E'giá mà … thì đã … (quá khứ)',
         E'Had\ninvested\nwould have been', E'2.8 Điều kiện và giả định',
         E'Had the city invested in flood defences, the damage would have been smaller.'),
    -- ---------- 2.9 Nhấn mạnh và cấu trúc nâng cao ----------
    (73, E'There is no doubt that ...', E'Trung cấp · W', E'không còn nghi ngờ gì rằng',
         E'There is no doubt that', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'There is no doubt that smartphones have changed how we communicate.'),
    (74, E'It is ... that ...', E'Trung cấp · W', E'chính … mà … (câu chẻ)',
         E'It is\nthat', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'It is parents, not schools, that shape children''s values most.'),
    (75, E'What + clause + is ...', E'Nâng cao · W·S', E'điều mà … là …',
         E'What\nis', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'What worries me most is the loss of privacy.'),
    (76, E'Only by V-ing can S + V', E'Nâng cao · W', E'chỉ bằng cách … thì mới …',
         E'Only by investing\ncan\nreduce', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'Only by investing in education can a country reduce poverty.'),
    (77, E'Not until ... do / does S + V', E'Nâng cao · W', E'mãi đến khi … mới …',
         E'Not until\ndo\nrealise', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'Not until people lose their health do they realise its value.'),
    (78, E'Rarely / Seldom + aux + S + V', E'Nâng cao · W', E'hiếm khi',
         E'Rarely do\nread', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'Rarely do young people read newspapers nowadays.'),
    (79, E'The reason why ... is that ...', E'Nâng cao · W', E'lý do … là vì …',
         E'The reason why\nis that', E'2.9 Nhấn mạnh và cấu trúc nâng cao',
         E'The reason why many graduates are unemployed is that their skills do not match the market.'),
    -- ---------- 2.10 Xu hướng và dự đoán ----------
    (80, E'more and more + noun', E'Cơ bản · W·S', E'ngày càng nhiều',
         E'More and more people', E'2.10 Xu hướng và dự đoán',
         E'More and more people are working from home.'),
    (81, E'an increasing / a growing number of + noun', E'Trung cấp · W', E'số lượng ngày càng tăng',
         E'A growing number of', E'2.10 Xu hướng và dự đoán',
         E'A growing number of students are choosing to study abroad.'),
    (82, E'be likely / unlikely to V', E'Trung cấp · W·S', E'có khả năng / không có khả năng',
         E'are likely to replace', E'2.10 Xu hướng và dự đoán',
         E'Electric cars are likely to replace petrol cars.'),
    (83, E'be expected to V', E'Trung cấp · W', E'được dự đoán sẽ',
         E'is expected to reach', E'2.10 Xu hướng và dự đoán',
         E'The world''s population is expected to reach ten billion.'),
    (84, E'There is a growing tendency for sb to V', E'Nâng cao · W', E'ngày càng có xu hướng ai đó làm gì',
         E'There is a growing tendency for\nto have', E'2.10 Xu hướng và dự đoán',
         E'There is a growing tendency for couples to have fewer children.'),
    (85, E'be set to V', E'Nâng cao · W', E'chắc chắn sẽ, sắp sửa',
         E'is set to transform', E'2.10 Xu hướng và dự đoán',
         E'Artificial intelligence is set to transform the job market.')
  ) as s (k, word, pos, meaning, colloc, pattern, example)
  where not exists (
    select 1 from public.cards c
    where c.deck_id = v_deck and c.deleted_at is null
      and regexp_replace(regexp_replace(regexp_replace(lower(c.word),
            'somebody|someone', 'sb', 'g'), 'something', 'sth', 'g'), '[^a-z]', '', 'g')
        = regexp_replace(regexp_replace(regexp_replace(lower(s.word),
            'somebody|someone', 'sb', 'g'), 'something', 'sth', 'g'), '[^a-z]', '', 'g')
  );

  get diagnostics v_added = row_count;
  raise notice 'Đã thêm % thẻ vào bộ "%" (% pattern đã có sẵn nên bỏ qua).', v_added, v_name, 85 - v_added;
end $$;

-- Kiểm tra: số thẻ của từng nhóm 2.1–2.10 trong bộ Pattern (tổng 85)
select c.pattern as nhom, count(*) as so_the
from public.cards c
join public.decks d on d.id = c.deck_id
where d.deleted_at is null and c.deleted_at is null
  and lower(trim(d.name)) in ('pattern', 'patterns', 'parttern', 'partterns')
  and c.pattern ~ '^2\.[0-9]+ '
group by c.pattern
order by split_part(split_part(c.pattern, ' ', 1), '.', 2)::int;

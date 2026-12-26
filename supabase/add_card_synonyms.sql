-- Từ đồng nghĩa lưu chung trong thẻ từ vựng (thẻ dịch khi bôi chữ → "Lưu kèm").
-- Chạy trong Supabase → SQL Editor. An toàn khi chạy lại nhiều lần.

-- Mỗi dòng một từ: "glad: vui"; null = thẻ không có từ đồng nghĩa
alter table public.cards add column if not exists synonyms text;

-- Nạp lại schema cache của PostgREST để app thấy cột mới ngay
notify pgrst, 'reload schema';

-- Kiểm tra: phải thấy dòng synonyms | text
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'cards' and column_name = 'synonyms';

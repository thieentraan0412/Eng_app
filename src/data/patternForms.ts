// Ghi rõ từng chỗ trống của 105 pattern có sẵn (task2Patterns.ts) là loại từ gì, dùng ở phần luyện viết của Trợ lý.
// Khóa là đúng tên pattern bên đó: tên này còn dùng để nhớ bài đã luyện nên không đổi, phần chi tiết để riêng ở đây.
// Trong form: chữ nằm trong [ ] là chỗ trống, còn lại là chữ cố định. note: điều dễ nhầm, chỉ hiện khi mở gợi ý.

export interface PatternForm {
  form: string
  note?: string
}

const SV = '[mệnh đề S + V]'
const V0 = '[V nguyên thể]'
const SB = '[noun chỉ người]'
const ORG = '[noun chỉ người, tổ chức]'
const SUBJECT = '[noun làm chủ ngữ]'

const FORMS = new Map<string, PatternForm>(Object.entries({
  // ---------- Cho phép, giúp đỡ, khuyến khích ----------
  'allow sb to do sth': { form: `allow ${SB} to ${V0}` },
  'let sb do sth': { form: `let ${SB} ${V0}`, note: 'Sau let không có to: let me choose.' },
  'help sb (to) do sth': { form: `help ${SB} (to) ${V0}` },
  'encourage sb to do sth': { form: `encourage ${SB} to ${V0}` },
  'enable sb to do sth': { form: `enable ${SB} to ${V0}` },
  'make it possible for sb to do sth': { form: `make it possible for ${SB} to ${V0}` },
  'provide sb with sth': { form: `provide ${SB} with [noun]` },
  'equip sb with sth': { form: `equip ${SB} with [noun]` },
  'persuade sb to do sth': { form: `persuade ${SB} to ${V0}` },
  'empower sb to do sth': { form: `empower ${SB} to ${V0}` },
  'pave the way for sth': { form: 'pave the way for [noun]' },

  // ---------- Ngăn cản, bắt buộc ----------
  'stop sb (from) doing sth': { form: `stop ${ORG} (from) [V-ing]` },
  'make sb do sth': { form: `make ${SB} ${V0}`, note: 'Sau make không có to: make people feel tired.' },
  'prevent sb from doing sth': { form: `prevent ${ORG} from [V-ing]` },
  'discourage sb from doing sth': { form: `discourage ${ORG} from [V-ing]` },
  'force / compel sb to do sth': { form: `force / compel ${ORG} to ${V0}` },
  'require sb to do sth': { form: `require ${ORG} to ${V0}` },
  'deter sb from doing sth': { form: `deter ${ORG} from [V-ing]` },
  'prohibit / ban sb from doing sth': { form: `prohibit / ban ${ORG} from [V-ing]` },
  'deprive sb of sth': { form: `deprive ${SB} of [noun]` },
  'hinder / impede sth': { form: 'hinder / impede [noun]' },

  // ---------- Nguyên nhân – kết quả ----------
  'because + clause / because of + noun': { form: `because ${SV} / because of [noun hoặc V-ing]` },
  'so + clause / As a result, …': {
    form: `${SV}, so ${SV} / As a result, ${SV}`,
    note: 'so nối hai mệnh đề trong cùng một câu. As a result mở đầu một câu mới.',
  },
  'lead to sth': { form: 'lead to [noun hoặc V-ing]' },
  'result in sth / result from sth': { form: 'result in [noun chỉ kết quả] / result from [noun chỉ nguyên nhân]' },
  'be caused by / stem from sth': { form: 'be caused by / stem from [noun chỉ nguyên nhân]' },
  'have a positive / negative impact on sth': { form: 'have a positive / negative impact on [noun]' },
  'due to / owing to + noun': {
    form: 'due to / owing to [noun]',
    note: 'Sau due to không đặt thẳng mệnh đề. Muốn dùng mệnh đề thì viết because, hoặc due to the fact that + mệnh đề.',
  },
  'give rise to sth': { form: 'give rise to [noun]' },
  'be largely attributable to sth': { form: '[noun chỉ kết quả] be largely attributable to [noun chỉ nguyên nhân]' },
  '…, which in turn + V': {
    form: `${SV}, which in turn [V chia]`,
    note: 'which thay cho cả ý phía trước thì V chia số ít: which in turn pushes up food prices.',
  },
  'A, coupled with B, means that …': {
    form: `[noun A], coupled with [noun B], means that ${SV}`,
    note: 'mean chia theo A, không tính B: Low wages, coupled with high rents, mean that…',
  },

  // ---------- Nêu quan điểm ----------
  'I think / I believe that …': { form: `I think / I believe that ${SV}` },
  'In my opinion, …': { form: `In my opinion, ${SV}` },
  "Personally, I'd say (that) …": { form: `Personally, I'd say (that) ${SV}` },
  'I am convinced that …': { form: `I am convinced that ${SV}` },
  'It seems to me that …': { form: `It seems to me that ${SV}` },
  'From my perspective, …': { form: `From my perspective, ${SV}` },
  'I would argue that …': { form: `I would argue that ${SV}` },
  'I am firmly of the view that …': { form: `I am firmly of the view that ${SV}` },
  'It is widely believed that … / X is widely believed to V': {
    form: `It is widely believed that ${SV} / ${SUBJECT} is widely believed to ${V0}`,
  },

  // ---------- Nhượng bộ và đối lập ----------
  'but / however': {
    form: `${SV}, but ${SV} / However, ${SV}`,
    note: 'but nối hai mệnh đề trong cùng một câu. However mở đầu một câu mới và có dấu phẩy theo sau.',
  },
  'although / even though + clause': {
    form: `although / even though ${SV}, ${SV}`,
    note: 'Đã có although thì vế sau không thêm but.',
  },
  'despite / in spite of + noun / V-ing': {
    form: `despite / in spite of [noun hoặc V-ing], ${SV}`,
    note: 'Sau despite không đặt thẳng mệnh đề, và không có of (chỉ in spite mới đi với of).',
  },
  'whereas / while + clause': { form: `${SV}, whereas / while ${SV}` },
  'On the one hand, … On the other hand, …': { form: `On the one hand, ${SV}. On the other hand, ${SV}.` },
  'While it is true that …, …': {
    form: 'While it is true that [mệnh đề: ý thừa nhận], [mệnh đề: ý chính]',
    note: 'Đã có While thì vế sau không thêm but.',
  },
  'Admittedly, … Nevertheless, …': {
    form: 'Admittedly, [mệnh đề: ý thừa nhận]. Nevertheless, [mệnh đề: ý chính].',
  },
  'Much as + clause, …': {
    form: `Much as ${SV}, ${SV}`,
    note: 'V ở vế đầu thường chỉ cảm xúc hoặc mong muốn: like, enjoy, admire, want…',
  },

  // ---------- So sánh ----------
  'more / less + adj + than': {
    form: 'more / less [adj] than [noun]',
    note: 'adj ngắn thì thêm -er, không dùng more: cheaper than.',
  },
  'as + adj + as': {
    form: 'as [adj] as [noun]',
    note: 'adj giữ nguyên, không thêm -er hay more. Nếu tả động từ thì thay adj bằng adv: learn as quickly as…',
  },
  'far / much / considerably + comparative': {
    form: 'far / much / considerably [adj so sánh hơn] than [noun]',
    note: 'adj so sánh hơn: cheaper, more effective… Không cần nêu vế kia thì bỏ than.',
  },
  'compared with / in comparison with sth': { form: `compared with / in comparison with [noun], ${SV}` },
  'the advantages outweigh the disadvantages': {
    form: 'the advantages of [noun hoặc V-ing] outweigh the disadvantages',
  },
  'The + comparative …, the + comparative …': {
    form: `The [từ so sánh hơn] ${SV}, the [từ so sánh hơn] ${SV}`,
    note: 'Từ so sánh hơn đứng ngay sau The và kéo theo noun nếu có: The more time children spend online, the less they exercise.',
  },
  'be superior / inferior to sth': { form: 'be superior / inferior to [noun]', note: 'Đi với to, không dùng than.' },
  'by far the most + adj': {
    form: 'by far the most [adj] [noun]',
    note: 'adj ngắn thì thêm -est, không dùng most: by far the cheapest way.',
  },

  // ---------- Ví dụ và bổ sung ý ----------
  'for example / for instance': { form: `[câu nêu ý]. For example / For instance, ${SV}` },
  'such as + noun': { form: '[noun chỉ nhóm] such as [noun cụ thể]' },
  'also / in addition / moreover': {
    form: `[câu nêu ý]. In addition / Moreover, ${SV} / ${SUBJECT} also [V chia]`,
    note: 'In addition và Moreover mở đầu câu mới. also đứng trước động từ thường, hoặc sau be.',
  },
  'On top of that, …': { form: `On top of that, ${SV}` },
  'A good example of this is …': {
    form: 'A good example of this is [noun]',
    note: 'Muốn giải thích thêm thì viết tiếp: , where + mệnh đề, hoặc , which + V.',
  },
  'not only … but (also) …': {
    form: 'not only [V, noun hoặc adj] but (also) [V, noun hoặc adj]',
    note: 'Hai chỗ trống phải cùng loại từ: not only improves health but also reduces stress (đều là V chia).',
  },
  'A case in point is …': {
    form: 'A case in point is [noun]',
    note: 'Muốn giải thích thêm thì viết tiếp: , where + mệnh đề, hoặc , whose + noun + V.',
  },
  'This is particularly evident in …': {
    form: 'This is particularly evident in [noun chỉ nơi chốn, lĩnh vực]',
    note: 'Muốn giải thích thêm thì viết tiếp: , where + mệnh đề.',
  },

  // ---------- Giải pháp và đề xuất ----------
  'should / ought to + V': { form: `should / ought to ${V0}` },
  'One way to V is to V': { form: `One way to ${V0} is to ${V0}` },
  'take measures / steps to V': { form: `take measures / steps to ${V0}` },
  'tackle / address / combat a problem': { form: 'tackle / address / combat [noun chỉ vấn đề]' },
  'It is essential / vital that sb (should) do sth': {
    form: `It is essential / vital that ${SUBJECT} (should) ${V0}`,
    note: 'V giữ nguyên thể với mọi ngôi: that every child have access to education.',
  },
  'go a long way towards V-ing': { form: 'go a long way towards [V-ing hoặc noun]' },
  'It is high time sb did sth': {
    form: `It is high time ${SUBJECT} [V quá khứ đơn]`,
    note: 'V ở quá khứ nhưng nói về việc nên làm ngay bây giờ.',
  },
  'strike a balance between A and B': { form: 'strike a balance between [noun A] and [noun B]' },

  // ---------- Điều kiện và giả định ----------
  'If + present, will + V': { form: `If [mệnh đề hiện tại đơn], ${SUBJECT} will ${V0}` },
  'If + past, would + V': {
    form: `If [mệnh đề quá khứ đơn], ${SUBJECT} would ${V0}`,
    note: 'be ở vế If dùng were cho mọi ngôi: If public transport were free…',
  },
  'unless + clause': {
    form: `unless ${SV}, ${SV}`,
    note: 'unless đã mang nghĩa phủ định (nếu không), nên V ngay sau nó ở dạng khẳng định.',
  },
  'provided that / as long as + clause': { form: `${SV} provided that / as long as ${SV}` },
  'Were sb to V, …': {
    form: `Were ${SUBJECT} to ${V0}, [mệnh đề có would + V]`,
    note: 'Đảo ngữ của If + chủ ngữ + were to V. Đã đảo thì bỏ If.',
  },
  'Should + S + V, …': {
    form: `Should ${SUBJECT} ${V0}, [mệnh đề có will / can + V]`,
    note: 'Đảo ngữ của If + chủ ngữ + should V. Đã đảo thì bỏ If, và V không thêm -s.',
  },
  'Had sb done sth, … would have …': {
    form: `Had ${SUBJECT} [V3], ${SUBJECT} would have [V3]`,
    note: 'Đảo ngữ của If + chủ ngữ + had V3. Đã đảo thì bỏ If.',
  },

  // ---------- Nhấn mạnh và cấu trúc nâng cao ----------
  'There is no doubt that …': { form: `There is no doubt that ${SV}` },
  'It is … that … (câu chẻ)': {
    form: 'It is [noun hoặc trạng ngữ] that [V chia hoặc mệnh đề S + V]',
    note: "Nhấn mạnh chủ ngữ thì sau that là V chia: It is parents that shape children's values. "
      + 'Nhấn mạnh tân ngữ hoặc trạng ngữ thì sau that là mệnh đề: It is in big cities that people feel lonely.',
  },
  'What + clause + is …': {
    form: 'What [V chia hoặc mệnh đề S + V] is [noun hoặc that + mệnh đề]',
    note: 'What làm chủ ngữ thì theo sau là V: What worries me is… Không thì là mệnh đề: What people need is…',
  },
  'Only by V-ing can S + V': {
    form: `Only by [V-ing] can ${SUBJECT} ${V0}`,
    note: 'Đảo ngữ: can đứng trước chủ ngữ.',
  },
  'Not until … do / does S + V': {
    form: `Not until [mệnh đề S + V hoặc mốc thời gian] do / does ${SUBJECT} ${V0}`,
    note: 'Chỉ đảo ngữ ở vế sau, mệnh đề ngay sau until viết bình thường. Chuyện quá khứ thì dùng did.',
  },
  'Rarely / Seldom + trợ động từ + S + V': {
    form: `Rarely / Seldom [trợ động từ: do, does, did, can] ${SUBJECT} ${V0}`,
    note: 'Đảo ngữ như câu hỏi: Rarely do young people read newspapers.',
  },
  'The reason why … is that …': {
    form: 'The reason why [mệnh đề: kết quả] is that [mệnh đề: nguyên nhân]',
    note: 'Sau is dùng that, không dùng because.',
  },

  // ---------- Xu hướng và dự đoán ----------
  'more and more + noun': { form: 'more and more [noun số nhiều hoặc không đếm được]' },
  'an increasing / a growing number of + noun': {
    form: 'an increasing / a growing number of [noun số nhiều] [V chia số nhiều]',
  },
  'be likely / unlikely to V': { form: `be likely / unlikely to ${V0}` },
  'be expected to V': { form: `be expected to ${V0}` },
  'There is a growing tendency for sb to V': { form: `There is a growing tendency for ${SB} to ${V0}` },
  'be set to V': { form: `be set to ${V0}` },

  // ---------- Collocation chủ đề thông dụng ----------
  'play an important role in sth': { form: 'play an important role in [noun hoặc V-ing]' },
  'take care of sb / sth': { form: 'take care of [noun chỉ người, vật]' },
  'pay attention to sth': { form: 'pay attention to [noun, hoặc mệnh đề với what / how]' },
  'raise awareness of sth': { form: 'raise awareness of [noun]' },
  'take responsibility for sth': { form: 'take responsibility for [noun hoặc V-ing]' },
  'meet the demand for sth': { form: 'meet the demand for [noun]' },
  'make a contribution to sth': { form: 'make a contribution to [noun hoặc V-ing]' },
  'a pressing issue / a growing concern': { form: '[noun chỉ vấn đề] be a pressing issue / a growing concern' },
  'bridge the gap between A and B': { form: 'bridge the gap between [noun A] and [noun B]' },
  'pose a (serious) threat to sth': { form: 'pose a (serious) threat to [noun]' },
  'a double-edged sword': { form: '[noun chỉ thứ có hai mặt] be a double-edged sword' },
  'have far-reaching consequences for sth': { form: 'have far-reaching consequences for [noun]' },
}))

/** Không có: pattern người dùng tự thêm hoặc đã sửa tên */
export const patternForm = (pattern: string) => FORMS.get(pattern)

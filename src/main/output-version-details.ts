import { z } from 'zod'

// Optional, user-entered text tied to a single saved version.
export const outputVersionDetails = z.object({
  note: z.string().trim().max(500, '版本说明最多 500 个字符。')
    .refine(value => !value.includes('\0'), '版本说明含有无效字符。'),
  operator: z.string().trim().max(100, '操作人最多 100 个字符。')
    .refine(value => !/[\r\n\0]/.test(value), '操作人不能包含换行或无效字符。')
}).strict().refine(data => Boolean(data.note || data.operator), '请填写版本说明或操作人。')

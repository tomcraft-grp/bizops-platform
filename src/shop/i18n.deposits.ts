// Customer text of "My deposits" (shop/MyDeposits.tsx): [Thai, English]. Merged into the shop dictionary in shop/i18n.ts.
export const DEPOSITS_D = {
  'gd.title': ['สินค้าที่ฝากไว้กับร้าน', 'Goods you left with the shop'],
  'gd.hint': ['รายการที่ร้านบันทึกว่าท่านฝากไว้ เมื่อได้รับสินค้าครบแล้ว กด "จบการฝาก" ได้เลย', 'What the shop has recorded as kept for you. Once you have it all back, tap "End deposit".'],
  'gd.none': ['ขณะนี้ไม่มีสินค้าที่ฝากไว้', 'Nothing is kept for you right now'],
  'gd.kept': ['ฝากอยู่', 'Kept'],
  'gd.since': ['ฝากเมื่อ {date}', 'Left on {date}'],
  'gd.end': ['จบการฝาก', 'End deposit'],
  'gd.keep': ['ยังไม่จบ', 'Not yet'],
  'gd.confirmTitle': ['จบการฝาก {no}?', 'End deposit {no}?'],
  'gd.confirmBody': ['กดเมื่อท่านได้รับสินค้าเหล่านี้ครบแล้วเท่านั้น เมื่อจบแล้วจะย้อนกลับไม่ได้', 'Only when you have received all of these. It cannot be undone.'],
  'gd.ended': ['จบการฝาก {no} แล้ว', 'Deposit {no} ended'],
  'gd.endedTitle': ['จบการฝากแล้ว ({n})', 'Ended ({n})'],
  'gd.endedAt': ['จบเมื่อ {when}', 'Ended {when}'],
  'gd.byYou': ['ท่านจบการฝาก', 'Ended by you'],
  'gd.byShop': ['ร้านจบการฝาก', 'Ended by the shop'],
  'gd.err.closed': ['รายการฝากนี้จบไปแล้ว', 'This deposit has already been ended'],
  'gd.err.notFound': ['ไม่พบรายการฝากนี้', 'This deposit was not found'],
} as const;

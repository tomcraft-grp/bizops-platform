// Thai for the back-office Receivables → "Opening balance" tab (pages/OpeningReceivables.tsx): opening AR carried forward and the
// payments received against it, including the receiving account (bank account or cash account). Keys are the English source text.
// Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_OPENING_AR: Record<string, string> = {
  // the button on each customer: money received, not goods received ("Receive" alone is รับสินค้า in purchasing)
  'Receive money': 'รับเงิน',
  'Balance still owed': 'ยอดค้างชำระคงเหลือ', 'Received since import': 'รับชำระหลังนำเข้า', 'Needs review': 'ต้องตรวจสอบ',
  'Items with data-quality flags': 'รายการที่ข้อมูลต้องตรวจสอบ',
  '{c} customers · {n} open items': 'ลูกค้า {c} ราย · {n} รายการค้างชำระ',
  'Original {orig} less {paid} paid before': 'ยอดเดิม {orig} หักชำระก่อนนำเข้า {paid}',
  '{n} receipt': '{n} ใบเสร็จ', '{n} receipts': '{n} ใบเสร็จ', 'Receipts ({n})': 'ใบเสร็จรับเงิน ({n})',
  'By customer': 'ตามลูกค้า', 'By document': 'ตามเอกสาร',
  'Open items': 'รายการค้างชำระ', 'Oldest document': 'เอกสารเก่าสุด', 'Max age (days)': 'อายุสูงสุด (วัน)', 'Document date': 'วันที่เอกสาร',
  'Paid before': 'ชำระก่อนนำเข้า', 'Recorded by': 'บันทึกโดย',
  'Could not load opening balances.': 'โหลดยอดยกมาไม่สำเร็จ',
  'No opening balances yet': 'ยังไม่มียอดยกมา',
  'Nothing has been imported, or you do not have access. Balances carried forward from the previous system appear here.': 'ยังไม่มีการนำเข้า หรือท่านไม่มีสิทธิ์ดู ยอดที่ยกมาจากระบบเดิมจะแสดงที่นี่',
  'Source': 'แหล่งที่มา', 'imported': 'นำเข้าเมื่อ',
  'Invoice numbers, due dates and tax are not in the source, so overdue status cannot be calculated; age counts from the document date.':
    'ไฟล์ต้นทางไม่มีเลขใบแจ้งหนี้ วันครบกำหนด และภาษี จึงคำนวณสถานะเกินกำหนดไม่ได้ อายุหนี้นับจากวันที่เอกสาร',
  'These balances are carried forward from the previous system and are separate from the live ledger shown in the summary above.':
    'ยอดเหล่านี้ยกมาจากระบบเดิม และแยกจากบัญชีที่ใช้งานจริงในสรุปด้านบน',
  'Source sheet totals differ by': 'ยอดรวมในไฟล์ต้นทางต่างกัน',
  'The imported amount is the sum of the individual rows; the sheet’s own summary cells show less. Please confirm with accounting.':
    'ยอดที่นำเข้าคือผลรวมของแต่ละแถว ส่วนช่องสรุปในไฟล์แสดงยอดน้อยกว่า กรุณาตรวจสอบกับฝ่ายบัญชี',
  'No payments recorded yet': 'ยังไม่มีการรับชำระ',
  'Use Receive on a customer to record a payment against their opening balance.': 'กด "รับเงิน" ที่ลูกค้าเพื่อบันทึกการรับชำระยอดยกมา',
  // the receive dialog
  'Amount received': 'จำนวนเงินที่รับ', 'Date received': 'วันที่รับเงิน', 'Reference (optional)': 'เลขอ้างอิง (ไม่บังคับ)', 'Note (optional)': 'หมายเหตุ (ไม่บังคับ)',
  'Transfer ref, slip no.': 'เลขอ้างอิงการโอน, เลขสลิป', 'owes': 'ค้างชำระ', 'across': 'จาก', 'documents': 'เอกสาร',
  'Receiving account': 'บัญชีรับเงิน', 'Cash accounts': 'บัญชีเงินสด', 'Bank accounts': 'บัญชีธนาคาร',
  'Cash account': 'บัญชีเงินสด', 'Bank account': 'บัญชีธนาคาร', 'Not recorded': 'ไม่ได้ระบุ',
  '— Choose an account —': '— เลือกบัญชีรับเงิน —', '— No account —': '— ไม่ระบุบัญชี —',
  'There is no cash account in use. Add one in Payments → Financial accounts.': 'ยังไม่มีบัญชีเงินสดที่ใช้งาน เพิ่มได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน',
  'There is no bank account in use. Add one in Payments → Financial accounts.': 'ยังไม่มีบัญชีธนาคารที่ใช้งาน เพิ่มได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน',
  'The money is added to this cash account’s balance.': 'ยอดเงินจะเข้ายอดคงเหลือของบัญชีเงินสดนี้',
  'The money is added to this bank account’s balance.': 'ยอดเงินจะเข้ายอดคงเหลือของบัญชีธนาคารนี้',
  'Optional for "Other": without an account no bank or cash balance changes.': 'ไม่บังคับสำหรับ "อื่น ๆ" หากไม่ระบุบัญชี ยอดธนาคารและเงินสดจะไม่เปลี่ยน',
  'Choose the cash account that received the money': 'กรุณาเลือกบัญชีเงินสดที่รับเงิน',
  'Choose the bank account that received the money': 'กรุณาเลือกบัญชีธนาคารที่รับเงิน',
  'Recorded {no} into {account}': 'บันทึก {no} เข้า {account} แล้ว', 'Recorded {no}': 'บันทึก {no} แล้ว',
  'This is more than the customer owes. Overpayment/credit is not supported yet.': 'ยอดนี้มากกว่าที่ลูกค้าค้างชำระ ระบบยังไม่รองรับการชำระเกิน',
  'Applied to the oldest documents first:': 'ตัดชำระเอกสารที่เก่าที่สุดก่อน:', 'cleared': 'รายการชำระครบ', '1 partly paid': '1 รายการชำระบางส่วน',
  'Balance after:': 'ยอดคงเหลือหลังรับเงิน:',
  // voiding
  'Void receipt': 'ยกเลิกใบเสร็จ', 'Reason (required)': 'เหตุผล (จำเป็น)',
  'The receipt is kept for the record, the amount becomes owed again, and the money is taken back out of the account it went into.':
    'ใบเสร็จยังเก็บไว้เป็นหลักฐาน ยอดนี้กลับเป็นยอดค้างชำระ และเงินจะถูกหักออกจากบัญชีที่รับเงินไว้',
  'PromptPay QR': 'พร้อมเพย์ QR',
  // bank and cash books: the new movement types are named in finance/bookTypes.ts
};

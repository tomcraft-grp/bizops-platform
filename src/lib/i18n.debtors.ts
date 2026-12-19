// Thai for Receivables → "Outstanding & aging": the customer debtors from the server (finance/Debtors.tsx, finance/arDebtors.ts) — opening balances and
// central invoices in one list, a customer's account (statement, aging, credit terms, link to the opening-balance record). Keys are the English source text.
// Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_DEBTORS: Record<string, string> = {
  // list
  'LINE member': 'สมาชิก LINE', 'Store customer': 'ลูกค้าหน้าร้าน', 'Opening balance only': 'มีเฉพาะยอดยกมา',
  'Over the credit limit': 'เกินวงเงินเครดิต', 'Credit suspended': 'ระงับเครดิต', Overdue: 'เกินกำหนด', Owing: 'ค้างชำระ', 'Paid up': 'ชำระครบ',
  'Pay now': 'จ่ายทันที', 'Credit · {n} days': 'เครดิต {n} วัน',
  'All customers': 'ลูกค้าทั้งหมด', Credit: 'เครดิต', 'Any credit': 'เครดิตทั้งหมด', 'May buy on credit': 'ซื้อเชื่อได้', 'Pay now only': 'จ่ายทันทีเท่านั้น',
  'Account status': 'สถานะบัญชี', 'Any status': 'ทุกสถานะ', 'Credit active': 'เครดิตใช้งานอยู่',
  'No customer owes anything': 'ไม่มีลูกค้าค้างชำระ', 'No customer matches': 'ไม่พบลูกค้าที่ตรงกัน',
  'Choose “All customers” or search to find customers who owe nothing.': 'เลือก “ลูกค้าทั้งหมด” หรือค้นหา เพื่อดูลูกค้าที่ไม่มียอดค้าง',
  Type: 'ประเภท', 'Opening balance': 'ยอดยกมา', 'Credit sales': 'ขายเชื่อ', 'Payments received': 'รับชำระแล้ว', Outstanding: 'ยอดค้างชำระ',
  'Credit limit': 'วงเงินเครดิต', 'No limit': 'ไม่จำกัด', '{amount} available': 'เหลือใช้ได้ {amount}', 'Last payment': 'ชำระล่าสุด', 'Last activity': 'รายการล่าสุด',
  Continue: 'ต่อไป', 'owes {amount}': 'ค้าง {amount}', 'No customer owes anything.': 'ไม่มีลูกค้าค้างชำระ',
  'Opening balances owed': 'ยอดยกมาค้างชำระ', '+ {amount} on invoices': '+ ใบแจ้งหนี้ค้าง {amount}',
  '{n} customers owe money without being allowed to buy on credit (opening balances from before, unpaid online orders). Their debt counts in full; open a customer to link the opening record or set credit terms.':
    'มีลูกค้า {n} รายที่มียอดค้างแต่ยังไม่ได้รับสิทธิ์ซื้อเชื่อ (ยอดยกมาจากระบบเดิม หรือออเดอร์ออนไลน์ที่ยังไม่ชำระ) ยอดค้างนับครบทุกบาท กดที่ลูกค้าเพื่อเชื่อมยอดยกมาหรือตั้งเงื่อนไขเครดิต',
  'Sales owed on this device (not in the central ledger)': 'ยอดขายค้างชำระที่บันทึกในเครื่องนี้ (ยังไม่อยู่ในบัญชีกลาง)',
  'Loading customer debts…': 'กำลังโหลดยอดลูกหนี้…', 'Could not load customer debts.': 'โหลดยอดลูกหนี้ไม่สำเร็จ',
  // a customer's account
  'of which opening balance': 'ในนี้เป็นยอดยกมา', 'of which invoices': 'ในนี้เป็นใบแจ้งหนี้', 'Recorded, waiting to post': 'บันทึกแล้ว รอผ่านรายการ',
  'Available credit': 'วงเงินคงเหลือ',
  'This customer owes money but is not allowed to buy on credit. The debt still counts in full; new credit sales are refused until a finance manager allows credit.':
    'ลูกค้ารายนี้มียอดค้างแต่ยังไม่ได้รับสิทธิ์ซื้อเชื่อ ยอดค้างยังนับครบ ส่วนการขายเชื่อครั้งใหม่จะถูกปฏิเสธจนกว่าผู้จัดการการเงินจะเปิดเครดิต',
  'Receive against the opening balance': 'รับชำระยอดยกมา', 'Receive against invoices': 'รับชำระใบแจ้งหนี้',
  'Age of what is owed (from the document date)': 'อายุยอดค้าง (นับจากวันที่เอกสาร)', 'No date': 'ไม่มีวันที่',
  '{amount} of invoices is past the due date.': 'ใบแจ้งหนี้ {amount} เลยวันครบกำหนดแล้ว',
  'Account statement': 'รายการเดินบัญชีลูกหนี้', 'No documents yet': 'ยังไม่มีเอกสาร', Document: 'เอกสาร', Owed: 'ตั้งหนี้', Paid: 'ชำระ', Balance: 'คงเหลือ',
  'Not counted: {amount}': 'ไม่นับยอด: {amount}',
  Payment: 'รับชำระ', 'Voided payment': 'ยกเลิกการรับชำระ', Invoice: 'ใบแจ้งหนี้', 'Cancelled invoice': 'ใบแจ้งหนี้ที่ยกเลิก', 'Reversed payment': 'กลับรายการรับชำระ',
  // credit terms
  'Credit terms': 'เงื่อนไขเครดิต', 'Credit terms of {name} saved.': 'บันทึกเงื่อนไขเครดิตของ {name} แล้ว',
  'May buy on credit: pays within {n} days.': 'ซื้อเชื่อได้: ชำระภายใน {n} วัน', 'No credit limit.': 'ไม่จำกัดวงเงิน', 'Credit limit {amount}.': 'วงเงิน {amount}',
  'Suspended: no new credit sales.': 'ระงับอยู่: ห้ามขายเชื่อเพิ่ม',
  'Pays at the time of purchase. Credit sales (invoices with time to pay) are refused.': 'ชำระเมื่อซื้อ การขายเชื่อ (ใบแจ้งหนี้ที่ให้เวลาชำระ) จะถูกปฏิเสธ',
  'Change credit terms': 'แก้ไขเงื่อนไขเครดิต',
  'Credit terms are kept on the customer’s central record: link this opening-balance customer first (below).': 'เงื่อนไขเครดิตเก็บไว้ที่ทะเบียนลูกค้า: ให้เชื่อมลูกค้ายอดยกมารายนี้ก่อน (ด้านล่าง)',
  'Only a finance manager can change credit terms.': 'เฉพาะผู้จัดการการเงินเท่านั้นที่แก้เงื่อนไขเครดิตได้',
  'Allow credit (buy now, pay later)': 'ให้ซื้อเชื่อ (ซื้อก่อน จ่ายทีหลัง)', 'Credit limit (฿)': 'วงเงินเครดิต (฿)',
  'Empty = no limit. The limit covers the opening balance and open invoices together.': 'เว้นว่าง = ไม่จำกัด วงเงินนับรวมยอดยกมาและใบแจ้งหนี้ที่ค้าง',
  'Credit status': 'สถานะเครดิต', Active: 'ใช้งาน', Suspended: 'ระงับ',
  'Internal note (staff only)': 'บันทึกภายใน (พนักงานเห็นเท่านั้น)', 'Reason for the change (kept in the log)': 'เหตุผลที่เปลี่ยน (เก็บไว้ในบันทึก)',
  'Save credit terms': 'บันทึกเงื่อนไขเครดิต',
  'The credit limit must be 0 or more, in baht and satang (or empty for no limit).': 'วงเงินเครดิตต้องเป็น 0 ขึ้นไป (บาทและสตางค์) หรือเว้นว่างถ้าไม่จำกัด',
  'Payment terms are 0 to 365 days.': 'ระยะเวลาชำระต้องอยู่ระหว่าง 0 ถึง 365 วัน',
  'Say why the credit terms change (at least 3 characters).': 'กรุณาระบุเหตุผลที่เปลี่ยนเงื่อนไขเครดิต (อย่างน้อย 3 ตัวอักษร)',
  // link opening <-> customer record
  '{name} is now one customer account.': 'รวม {name} เป็นบัญชีลูกค้าเดียวแล้ว',
  'Opening-balance record': 'ข้อมูลยอดยกมา',
  'The opening balance imported as {code} belongs to this customer. Its documents stay where they are; only the list and the credit check see them together.':
    'ยอดยกมาที่นำเข้าในรหัส {code} เป็นของลูกค้ารายนี้ เอกสารยังอยู่ที่เดิม เพียงแต่รายการลูกหนี้และการตรวจวงเงินจะนับรวมกัน',
  'Reason to remove the link': 'เหตุผลที่ยกเลิกการเชื่อม', 'Remove the link': 'ยกเลิกการเชื่อม',
  'Link to a customer record': 'เชื่อมกับทะเบียนลูกค้า',
  'This customer exists only in the opening balances imported from the old workbook. Link them to their customer record (the same person, with or without LINE) to give credit terms and see everything in one account. Create a record only if they have none.':
    'ลูกค้ารายนี้มีอยู่เฉพาะในยอดยกมาที่นำเข้าจากไฟล์เดิม ให้เชื่อมกับทะเบียนลูกค้า (คนเดียวกัน จะมี LINE หรือไม่ก็ได้) เพื่อตั้งเงื่อนไขเครดิตและดูทุกรายการในบัญชีเดียว สร้างทะเบียนใหม่เฉพาะเมื่อยังไม่มี',
  'Linking needs a finance role (clerk or above).': 'การเชื่อมต้องมีสิทธิ์การเงิน (ตั้งแต่เจ้าหน้าที่ขึ้นไป)',
  'No customer record matches.': 'ไม่พบทะเบียนลูกค้าที่ตรงกัน', 'Phone (optional)': 'เบอร์โทร (ไม่บังคับ)',
  'Create a customer record from this customer': 'สร้างทะเบียนลูกค้าจากรายนี้',
  // Payment review → Issue invoice (pages/Finance.tsx)
  'Due after the issue date: this is a credit sale, checked against the customer’s credit terms.': 'ครบกำหนดหลังวันออกใบแจ้งหนี้: เป็นการขายเชื่อ ระบบจะตรวจกับเงื่อนไขเครดิตของลูกค้า',
  'Due on the issue date: pay now (not a credit sale).': 'ครบกำหนดวันเดียวกับวันออก: จ่ายทันที (ไม่ใช่การขายเชื่อ)',
  'Approve outside the credit terms (finance manager): reason': 'อนุมัตินอกเงื่อนไขเครดิต (ผู้จัดการการเงิน): เหตุผล',
  'e.g. owner approved by phone': 'เช่น เจ้าของอนุมัติทางโทรศัพท์', 'Approve and issue': 'อนุมัติและออกใบแจ้งหนี้',
  'Could not load opening balances.': 'โหลดยอดยกมาไม่สำเร็จ', 'This customer has no opening balance left.': 'ลูกค้ารายนี้ไม่มียอดยกมาคงค้างแล้ว',
};

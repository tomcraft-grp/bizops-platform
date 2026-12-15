// Thai for Reports → All reports (reports/ReportHub.tsx), the report buttons (ui/ReportTools.tsx) and Activity log (activity/ActivityPage.tsx),
// plus the notes left in Settings and Team & access where the logs used to be. Keys are the English source text.
// Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_REPORTS: Record<string, string> = {
  // Reports
  // Sales by channel (reports/ChannelReport.tsx, lib/channelReport.ts)
  'Where customers came from: visits, sign-ups, orders and revenue per channel and campaign.': 'ลูกค้ามาจากช่องทางไหน: จำนวนผู้เข้าชม สมัครสมาชิก ออเดอร์ และยอดขาย แยกตามช่องทางและแคมเปญ',
  'Where customers came from and what each channel brought, for Bangkok days.': 'ลูกค้ามาจากไหน และแต่ละช่องทางสร้างยอดเท่าไร (นับตามวันเวลาไทย)',
  'This month': 'เดือนนี้',
  'Last month': 'เดือนที่แล้ว',
  'By campaign': 'แยกตามแคมเปญ',
  'Landings': 'ผู้เข้าชม',
  'Sign-ups': 'สมัครใหม่',
  'Orders': 'ออเดอร์',
  'Average order': 'ยอดเฉลี่ยต่อออเดอร์',
  'Sign-ups per landing': 'สมัคร / ผู้เข้าชม',
  'Orders per sign-up': 'ออเดอร์ / ผู้สมัคร',
  'Sign-ups per landing %': 'สมัคร / ผู้เข้าชม %',
  'Orders per sign-up %': 'ออเดอร์ / ผู้สมัคร %',
  'Customers': 'ลูกค้า',
  'Returning': 'ลูกค้าสั่งซ้ำ',
  'Before channel tracking': 'ก่อนเริ่มเก็บช่องทาง',
  'Unknown': 'ไม่ทราบ',
  '(no campaign)': '(ไม่มีแคมเปญ)',
  'No visits, sign-ups or orders in this period.': 'ช่วงเวลานี้ยังไม่มีผู้เข้าชม ผู้สมัคร หรือออเดอร์',
  'This report needs a database update that is not installed yet.': 'รายงานนี้ต้องใช้การอัปเดตฐานข้อมูลที่ยังไม่ได้ติดตั้ง',
  'Landings are devices that opened the shop; sign-ups are new customer accounts; revenue counts orders that are not cancelled; returning customers have 2 or more orders. Orders placed before channels were recorded (14 Dec 2026) show as "Before channel tracking".': 'ผู้เข้าชม = จำนวนเครื่องที่เปิดร้าน · สมัครใหม่ = บัญชีลูกค้าใหม่ · ยอดขายนับเฉพาะออเดอร์ที่ไม่ถูกยกเลิก · ลูกค้าสั่งซ้ำ = มีออเดอร์ตั้งแต่ 2 ครั้งขึ้นไป · ออเดอร์ก่อนเริ่มเก็บช่องทาง (14 ธ.ค. 2569) แสดงเป็น "ก่อนเริ่มเก็บช่องทาง"',
  'All reports': 'รายงานทั้งหมด',
  'What happened in the business: every report in one place. Each report states its period, currency, scope and whether figures are provisional or posted/closed.':
    'ธุรกิจเกิดอะไรขึ้นบ้าง: รวมรายงานทุกตัวไว้ที่เดียว ทุกรายงานระบุช่วงเวลา สกุลเงิน ขอบเขต และบอกว่าตัวเลขเป็นยอดชั่วคราวหรือปิดงวดแล้ว',
  'Print / PDF': 'พิมพ์ / PDF',
  'Money': 'การเงิน', 'Who owes what': 'ลูกหนี้และเจ้าหนี้', 'Stock on hand': 'สินค้าคงเหลือ',
  'One day: opening, movements and closing of cash, receivables, stock and payables, with the day\'s sales.':
    'ภาพรวมหนึ่งวัน: ยอดยกมา ความเคลื่อนไหว และยอดยกไปของเงินสด ลูกหนี้ สต็อก และเจ้าหนี้ พร้อมยอดขายของวัน',
  'Orders, gross sales, discounts, returns and net sales by day and channel.': 'จำนวนออเดอร์ ยอดขายรวม ส่วนลด รับคืน และยอดขายสุทธิ แยกตามวันและช่องทาง',
  'Profit by product, channel and order after every cost.': 'กำไรแยกตามสินค้า ช่องทาง และออเดอร์ หลังหักต้นทุนทุกอย่าง',
  'Revenue, cost of sales, expenses and net profit for a period.': 'รายได้ ต้นทุนขาย ค่าใช้จ่าย และกำไรสุทธิของช่วงเวลาที่เลือก',
  'What the business owns and owes on a day.': 'ทรัพย์สินและหนี้สินของกิจการ ณ วันที่เลือก',
  'Where cash came from and where it went.': 'เงินสดมาจากไหนและจ่ายไปที่ใด',
  'Every account\'s debit and credit balance.': 'ยอดเดบิตและเครดิตของทุกบัญชี',
  'Every posting of one account.': 'ทุกรายการที่ลงในบัญชีที่เลือก',
  'Output and input VAT by document.': 'ภาษีขายและภาษีซื้อ แยกตามเอกสาร',
  'Expense reports': 'รายงานรายจ่าย', 'Daily expenses by category, payee and payment method.': 'รายจ่ายประจำวัน แยกตามหมวด ผู้รับเงิน และวิธีจ่าย',
  'Bank & cash books': 'สมุดเงินฝากธนาคารและเงินสด', 'The balance and every movement of each bank account and cash wallet.': 'ยอดคงเหลือและทุกรายการเคลื่อนไหวของแต่ละบัญชีธนาคารและกระเป๋าเงินสด',
  'What each customer owes, by days past their credit terms.': 'ยอดที่ลูกค้าแต่ละรายค้างชำระ แยกตามจำนวนวันที่เกินเครดิต',
  'Customer balances, opening balances and payments received.': 'ยอดค้างของลูกค้า ยอดยกมา และการรับชำระ',
  'What the business owes each supplier, by days past due.': 'ยอดที่กิจการค้างจ่ายซัพพลายเออร์แต่ละราย แยกตามจำนวนวันที่เลยกำหนด',
  'Stock value at cost by warehouse and type.': 'มูลค่าสต็อกตามต้นทุน แยกตามคลังและประเภท',
  'Stock movements and cost of goods sold for a period.': 'ความเคลื่อนไหวของสต็อกและต้นทุนขายในช่วงเวลาที่เลือก',
  'Quantity of each product per warehouse, and its history.': 'จำนวนสินค้าแต่ละรายการในแต่ละคลัง และประวัติการเคลื่อนไหว',
  // Activity log
  'Activity log': 'บันทึกกิจกรรม',
  'Who did what, and when: a history to check. Nothing here changes how the system works; settings are on the Settings page.':
    'ใครทำอะไร เมื่อไร: ประวัติไว้ตรวจสอบ หน้านี้ไม่เปลี่ยนการทำงานของระบบ การตั้งค่าอยู่ที่หน้าตั้งค่า',
  'Notification deliveries': 'การส่งแจ้งเตือน', 'On this computer': 'บนเครื่องนี้',
  'Every message the system sent to LINE or Telegram, its result and the error when it failed. A failed message can be sent again.':
    'ทุกข้อความที่ระบบส่งไป LINE หรือ Telegram ผลการส่ง และข้อผิดพลาดเมื่อส่งไม่สำเร็จ ข้อความที่ส่งไม่สำเร็จกดส่งใหม่ได้',
  'Sensitive actions done on this computer: voids, reversals, manual journals, resets and permission changes. Each computer keeps its own list.':
    'การทำงานสำคัญที่ทำบนเครื่องนี้ เช่น ยกเลิกบิล กลับรายการ บันทึกบัญชีเอง รีเซ็ตข้อมูล และเปลี่ยนสิทธิ์ แต่ละเครื่องเก็บรายการของตัวเอง',
  'Nothing has failed.': 'ไม่มีรายการที่ส่งไม่สำเร็จ',
  // where the logs used to be
  'The messages sent and their results are in Activity log.': 'ข้อความที่ส่งและผลการส่งย้ายไปอยู่ที่หน้าบันทึกกิจกรรมแล้ว',
  'Open the delivery log': 'เปิดประวัติการส่ง',
  'Who did what on this computer is now in Activity log.': 'ประวัติการทำงานบนเครื่องนี้ย้ายไปอยู่ที่หน้าบันทึกกิจกรรมแล้ว',
  'Open Activity log': 'เปิดบันทึกกิจกรรม',
};

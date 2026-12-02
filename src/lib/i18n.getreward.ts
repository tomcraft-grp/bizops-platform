// Thai for the back-office "Get Reward" page (rewards/GetRewardAdmin.tsx, rewards/getRewardAdminView.ts, pages/GetReward.tsx). Keys are the English source text.
// Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_GETREWARD: Record<string, string> = {
  'Get Reward': 'Get Reward แลกรางวัล',
  'Rewards customers can redeem with their loyalty points, and every redemption.': 'ของรางวัลที่ลูกค้าใช้แต้มสะสมแลกได้ และรายการแลกทั้งหมด',
  'Get Reward runs on the online shop server; the demo build has none.': 'Get Reward ทำงานบนเซิร์ฟเวอร์ร้านออนไลน์ เวอร์ชันสาธิตไม่มีเซิร์ฟเวอร์นี้',
  'Customers can redeem rewards': 'เปิดให้ลูกค้าแลกรางวัล',
  'On: customers see "Get Reward" in their account.': 'เปิดอยู่: ลูกค้าเห็นเมนู "แลกรางวัล" ในบัญชีของตน',
  'Off: customers see nothing. Set up rewards first, then switch on.': 'ปิดอยู่: ลูกค้ายังไม่เห็นอะไร ตั้งค่ารางวัลให้เรียบร้อยก่อนแล้วจึงเปิด',
  'On': 'เปิด', 'Off': 'ปิด',
  'Only a Super Admin switches this.': 'เฉพาะ Super Admin เปิด/ปิดได้',
  'The points master switch (Promotions → Online shop) is off, so customers still cannot redeem.': 'สวิตช์หลักของแต้ม (โปรโมชัน → ร้านออนไลน์) ปิดอยู่ ลูกค้าจึงยังแลกไม่ได้',
  'Switch Get Reward on?': 'เปิดให้ลูกค้าแลกรางวัลหรือไม่?',
  'Every signed-in customer will see "Get Reward" in their account and can spend their points on the active rewards. Points are deducted only when a customer confirms.':
    'ลูกค้าที่เข้าสู่ระบบทุกคนจะเห็นเมนู "แลกรางวัล" และใช้แต้มแลกรางวัลที่เปิดอยู่ได้ แต้มจะถูกหักเมื่อลูกค้ากดยืนยันเท่านั้น',
  'Switch on': 'เปิด',
  'Get Reward is on for customers': 'เปิดให้ลูกค้าแลกรางวัลแล้ว', 'Get Reward is off': 'ปิดการแลกรางวัลแล้ว',
  'New reward': 'สร้างรางวัล', 'Refresh': 'รีเฟรช',
  'Total rewards': 'รางวัลทั้งหมด', 'Active rewards': 'รางวัลที่เปิดอยู่', 'Inactive rewards': 'รางวัลที่ปิดอยู่', '{n} drafts': 'ฉบับร่าง {n} รายการ',
  'Redemptions': 'รายการแลก', '{n} points used': 'ใช้ไป {n} แต้ม', 'Pending requests': 'รอดำเนินการ', 'Completed': 'สำเร็จแล้ว',
  'Rewards': 'รางวัล', 'Categories': 'หมวดหมู่',

  // rewards list
  'Show': 'แสดง', 'All': 'ทั้งหมด', 'Active': 'เปิดอยู่', 'Inactive': 'ปิดอยู่', 'Drafts': 'ฉบับร่าง', 'Draft': 'ฉบับร่าง', 'Out of stock': 'หมดสต็อก', 'Expired': 'หมดเวลา', 'Starts later': 'ยังไม่เริ่ม',
  'Search name or reward code': 'ค้นหาชื่อหรือรหัสรางวัล', 'No rewards yet': 'ยังไม่มีรางวัล', 'Nothing matches': 'ไม่พบรายการที่ตรงกัน', 'Create the first one with "New reward".': 'สร้างรางวัลแรกด้วยปุ่ม "สร้างรางวัล"',
  'Reward': 'รางวัล', 'Category': 'หมวดหมู่', 'Points': 'แต้ม', 'Stock left': 'คงเหลือ', 'Unlimited': 'ไม่จำกัด', 'Redeemed': 'แลกแล้ว', '{n} open': 'ค้าง {n}', 'Status': 'สถานะ', 'Ends': 'สิ้นสุด',

  // the form
  'Any reward: a product, merchandise, a coupon, a gift. It does not need to be a SKU.': 'รางวัลอะไรก็ได้ เช่น สินค้า ของที่ระลึก คูปอง ของขวัญ ไม่จำเป็นต้องเป็นสินค้าในระบบ (SKU)',
  'Reward name (customers see this)': 'ชื่อรางวัล (ลูกค้าเห็น)', 'e.g. Free Tom-Craft Drink': 'เช่น เครื่องดื่ม Tom-Craft ฟรี 1 แก้ว',
  'Points required': 'แต้มที่ใช้แลก', 'Reward type': 'ประเภทรางวัล',
  'Description (what the customer receives)': 'รายละเอียด (ลูกค้าจะได้รับอะไร)',
  'Redemption instructions (shown after redeeming)': 'วิธีรับรางวัล (แสดงหลังลูกค้าแลก)', 'e.g. Show the claim code at the counter within 30 days.': 'เช่น แสดงรหัสรับรางวัลที่เคาน์เตอร์ภายใน 30 วัน',
  'Available quantity': 'จำนวนที่มีให้แลก', 'Unlimited quantity': 'ไม่จำกัดจำนวน', 'Stock': 'สต็อก', '{left} left of {total}': 'เหลือ {left} จาก {total}', '{n} redeemed': 'แลกแล้ว {n}',
  'Change stock': 'ปรับสต็อก', 'Max per customer (empty = no limit)': 'แลกได้สูงสุดต่อคน (เว้นว่าง = ไม่จำกัด)',
  'Start (optional)': 'เริ่ม (ไม่บังคับ)', 'End (optional)': 'สิ้นสุด (ไม่บังคับ)', 'Linked SKU (optional, information only)': 'เชื่อมกับ SKU (ไม่บังคับ ใช้อ้างอิงเท่านั้น)',
  'Add picture': 'เพิ่มรูป', 'Change': 'เปลี่ยน', 'Remove picture': 'นำรูปออก', 'Uploading…': 'กำลังอัปโหลด…', 'JPG, PNG or WebP. Shrunk automatically.': 'JPG, PNG หรือ WebP ระบบย่อขนาดให้อัตโนมัติ',
  'The picture was not uploaded: {detail}': 'อัปโหลดรูปไม่สำเร็จ: {detail}',
  'Save as draft': 'บันทึกเป็นฉบับร่าง', 'Publish now': 'เผยแพร่เลย', 'Save': 'บันทึก', 'Working…': 'กำลังดำเนินการ…',
  'Reward published: customers can redeem it now': 'เผยแพร่แล้ว ลูกค้าแลกได้ทันที', 'Saved as a draft': 'บันทึกเป็นฉบับร่างแล้ว', 'Reward saved': 'บันทึกรางวัลแล้ว', 'Nothing changed.': 'ไม่มีอะไรเปลี่ยน',
  'Read only: only ADMIN and SUPER_ADMIN staff change rewards.': 'ดูได้อย่างเดียว: เฉพาะ ADMIN และ SUPER_ADMIN แก้ไขรางวัลได้',
  'Stock history': 'ประวัติสต็อก', 'Created': 'สร้าง', 'Quantity changed': 'ปรับจำนวน', 'Put back': 'คืนสต็อก', 'used': 'ใช้ไป',
  'Physical product': 'สินค้า', 'Free product': 'สินค้าฟรี', 'Merchandise / gift': 'ของที่ระลึก / ของขวัญ', 'Discount coupon': 'คูปองส่วนลด', 'Special promotion': 'โปรโมชันพิเศษ', 'Custom reward': 'รางวัลอื่น ๆ',
  'Give the reward a name.': 'กรุณาตั้งชื่อรางวัล', 'The name is longer than 120 characters.': 'ชื่อยาวเกิน 120 ตัวอักษร',
  'Points must be a whole number from 1 to 1,000,000.': 'แต้มต้องเป็นจำนวนเต็ม 1 ถึง 1,000,000', 'Enter the quantity available, or tick Unlimited.': 'ใส่จำนวนที่มีให้แลก หรือเลือก "ไม่จำกัดจำนวน"',
  'The limit per customer is a whole number from 1 to 1000, or empty for no limit.': 'จำนวนต่อคนต้องเป็นจำนวนเต็ม 1 ถึง 1000 หรือเว้นว่างไว้',
  'The start date is not valid.': 'วันเริ่มไม่ถูกต้อง', 'The end date is not valid.': 'วันสิ้นสุดไม่ถูกต้อง', 'The end must be after the start.': 'วันสิ้นสุดต้องอยู่หลังวันเริ่ม',
  'The description and the instructions are at most 2000 characters each.': 'รายละเอียดและวิธีรับรางวัลยาวได้ไม่เกิน 2000 ตัวอักษร',

  // stock dialog
  '{n} already redeemed (they stay counted).': 'แลกไปแล้ว {n} (ยังนับรวมอยู่)', 'Total quantity (including the ones already redeemed)': 'จำนวนทั้งหมด (รวมที่แลกไปแล้ว)',
  'Reason (required, recorded in the stock history)': 'เหตุผล (บังคับ บันทึกในประวัติสต็อก)', 'Stock saved': 'บันทึกสต็อกแล้ว',
  'Enter a whole number from 0 to 1,000,000, or tick Unlimited.': 'ใส่จำนวนเต็ม 0 ถึง 1,000,000 หรือเลือก "ไม่จำกัดจำนวน"',
  '{used} have already been redeemed, so the quantity cannot be lower than {used}.': 'แลกไปแล้ว {used} รายการ จึงตั้งจำนวนต่ำกว่า {used} ไม่ได้',
  'Write a reason (at least 3 characters).': 'กรุณาใส่เหตุผล (อย่างน้อย 3 ตัวอักษร)',

  // redemptions
  'Open': 'ค้างดำเนินการ', 'All rewards': 'ทุกรางวัล', 'From': 'ตั้งแต่', 'To': 'ถึง', 'Customer, number or claim code': 'ลูกค้า เลขที่ หรือรหัสรับรางวัล',
  'No redemptions here': 'ไม่มีรายการแลก', 'Redemption no.': 'เลขที่', 'Customer': 'ลูกค้า', 'Date': 'วันที่', 'Fulfilment': 'การส่งมอบ', 'Show more ({n} of {total})': 'ดูเพิ่ม ({n} จาก {total})',
  'Pending': 'รอตรวจสอบ', 'Approved': 'อนุมัติแล้ว', 'Preparing': 'กำลังเตรียม', 'Ready for pickup': 'พร้อมให้รับ', 'Rejected': 'ไม่อนุมัติ', 'Cancelled': 'ยกเลิกแล้ว',
  'Not started': 'ยังไม่เริ่ม', 'Handed over': 'ส่งมอบแล้ว', 'Points returned': 'คืนแต้มแล้ว',
  'Approve': 'อนุมัติ', 'Mark completed': 'ส่งมอบแล้ว (สำเร็จ)',
  'Redemption': 'รายการแลก', 'Customer ID': 'รหัสลูกค้า', 'Points used': 'แต้มที่ใช้', 'Claim code': 'รหัสรับรางวัล', 'Redeemed on': 'วันที่แลก', 'Balance before': 'แต้มก่อนแลก', 'Balance now': 'แต้มตอนนี้',
  'Refund': 'การคืน', 'put back in stock': 'คืนเข้าสต็อก', 'kept out of stock': 'ไม่คืนเข้าสต็อก', 'Reason': 'เหตุผล', 'Instructions the customer sees': 'วิธีรับรางวัลที่ลูกค้าเห็น',
  'Note for the history (optional)': 'หมายเหตุในประวัติ (ไม่บังคับ)', 'Reject': 'ไม่อนุมัติ', 'Cancel redemption': 'ยกเลิกรายการแลก',
  'Reject this redemption': 'ไม่อนุมัติรายการนี้', 'Cancel this redemption': 'ยกเลิกรายการนี้',
  '{n} points go back to the customer at once. This cannot be undone.': 'ระบบจะคืน {n} แต้มให้ลูกค้าทันที และย้อนกลับไม่ได้',
  'Reason (required, the customer sees it)': 'เหตุผล (บังคับ ลูกค้าจะเห็น)', 'Put the item back in stock': 'คืนของเข้าสต็อก',
  'Reject and return the points': 'ไม่อนุมัติและคืนแต้ม', 'Cancel and return the points': 'ยกเลิกและคืนแต้ม', 'Back': 'ย้อนกลับ', 'History': 'ประวัติ',
  'Done: the points were returned to the customer': 'เรียบร้อย คืนแต้มให้ลูกค้าแล้ว', 'Status updated': 'อัปเดตสถานะแล้ว',

  // categories
  'Thai name': 'ชื่อภาษาไทย', 'English name': 'ชื่อภาษาอังกฤษ', 'Code': 'รหัส', 'Shown': 'แสดง', 'Shown to customers': 'แสดงให้ลูกค้าเห็น', 'Yes': 'ใช่', 'No': 'ไม่',
  'Add category': 'เพิ่มหมวดหมู่', 'Category added': 'เพิ่มหมวดหมู่แล้ว',
  'Give the category a Thai and an English name (the English name makes its code).': 'กรุณาใส่ชื่อภาษาไทยและภาษาอังกฤษ (ระบบสร้างรหัสจากชื่อภาษาอังกฤษ)',
  'A category with this name already exists.': 'มีหมวดหมู่ชื่อนี้แล้ว',

  // errors
  'You are not allowed to do this.': 'คุณไม่มีสิทธิ์ทำรายการนี้', 'No connection. Check the internet and try again.': 'ไม่มีการเชื่อมต่อ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
  'It was not found. The list was refreshed.': 'ไม่พบรายการนี้ รีเฟรชรายการแล้ว',
  'This redemption has moved on meanwhile and cannot take that step. The list was refreshed.': 'รายการนี้ถูกเปลี่ยนสถานะไปแล้ว จึงทำขั้นนี้ไม่ได้ รีเฟรชรายการแล้ว',
  'That category does not exist any more.': 'ไม่มีหมวดหมู่นี้แล้ว', 'Not saved: {detail}': 'ยังไม่บันทึก: {detail}', 'Not saved: a value is not valid.': 'ยังไม่บันทึก: มีค่าที่ไม่ถูกต้อง',
  'Something went wrong: {detail}': 'เกิดข้อผิดพลาด: {detail}', 'Something went wrong. Try again.': 'เกิดข้อผิดพลาด กรุณาลองใหม่',
};

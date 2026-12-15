// Thai for the back-office "Goods deposits" page (deposits/DepositsPage.tsx). Keys are the English source text.
// Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_DEPOSITS: Record<string, string> = {
  'Goods deposits': 'ฝากสินค้า', 'Goods deposit': 'ใบฝากสินค้า',
  'Goods a customer leaves with the shop: what and how much. The customer or staff end it when the goods are handed over.':
    'สินค้าที่ลูกค้าฝากไว้กับร้าน ว่าฝากอะไร จำนวนเท่าไร เมื่อส่งมอบสินค้าครบแล้ว ลูกค้าหรือพนักงานขายกด "จบการฝาก" ได้เอง',
  'Kept now': 'กำลังฝากอยู่', 'Ended': 'จบการฝากแล้ว', 'All': 'ทั้งหมด', 'Kept': 'ฝากอยู่',
  'Ended by the customer': 'ลูกค้าจบการฝากเอง', 'Ended by staff': 'พนักงานจบการฝาก',
  'Ended by the customer {at}': 'ลูกค้าจบการฝากเอง {at}', 'Ended {at} by {who}': 'จบการฝากเมื่อ {at} โดย {who}',
  'Recorded {at} by {who}': 'บันทึกเมื่อ {at} โดย {who}', 'Recorded': 'วันที่บันทึก',
  'New deposit': 'บันทึกการฝากใหม่', 'Save deposit': 'บันทึกการฝาก', 'End deposit': 'จบการฝาก', 'End deposit {no}?': 'จบการฝาก {no} ใช่ไหม',
  'Do this when {name} has received all of it. It cannot be undone.': 'ทำเมื่อ {name} ได้รับสินค้าครบทั้งหมดแล้ว ย้อนกลับไม่ได้',
  'Deposit {no} recorded': 'บันทึกการฝาก {no} แล้ว', 'Deposit {no} ended': 'จบการฝาก {no} แล้ว',
  'No deposits': 'ยังไม่มีรายการฝาก', 'Nothing is kept for a customer now': 'ตอนนี้ไม่มีสินค้าที่ลูกค้าฝากไว้',
  'Record one with New deposit.': 'กด "บันทึกการฝากใหม่" เพื่อเพิ่มรายการ',
  'Search number, customer or item': 'ค้นหาเลขที่ ลูกค้า หรือสินค้า',
  'No.': 'เลขที่', 'Customer': 'ลูกค้า', 'Items': 'รายการ', 'Items kept': 'สินค้าที่ฝาก', 'Status': 'สถานะ', 'Note': 'หมายเหตุ',
  'Note (optional)': 'หมายเหตุ (ไม่บังคับ)', 'Item': 'สินค้า', 'Product': 'สินค้า', 'Quantity': 'จำนวน', 'Unit': 'หน่วย',
  'Or type a name': 'หรือพิมพ์ชื่อเอง', 'e.g. drinking water': 'เช่น น้ำดื่ม', 'Choose a customer': 'เลือกลูกค้า',
  'Product row {n}': 'สินค้า แถว {n}', 'Item name row {n}': 'ชื่อสินค้า แถว {n}', 'Quantity row {n}': 'จำนวน แถว {n}',
  'Unit row {n}': 'หน่วย แถว {n}', 'Remove row {n}': 'ลบแถว {n}',
  'Choose the customer.': 'กรุณาเลือกลูกค้า', 'Add at least one item.': 'กรุณาใส่สินค้าอย่างน้อย 1 รายการ',
  'Choose a product or type a name on row {n}.': 'แถว {n}: เลือกสินค้าหรือพิมพ์ชื่อสินค้า',
  'Enter a quantity above 0 on row {n}.': 'แถว {n}: ใส่จำนวนที่มากกว่า 0',
  'Cancel': 'ยกเลิก', 'Refresh': 'รีเฟรช', 'Loading…': 'กำลังโหลด…', 'and {n} more': 'และอีก {n} รายการ', 'inactive': 'ปิดใช้งาน',
  // pick-ups (20261217100000)
  'Goods a customer leaves with the shop: what and how much. Record each pick-up, part or all; the deposit ends by itself when nothing is left.':
    'สินค้าที่ลูกค้าฝากไว้กับร้าน ว่าฝากอะไร จำนวนเท่าไร เมื่อลูกค้ามารับ กด "บันทึกรับออก" รับทีละบางส่วนหรือทั้งหมดก็ได้ เมื่อรับครบระบบจะจบการฝากให้เอง',
  'Kept · partly picked up': 'ฝากอยู่ · รับไปบางส่วน', 'All picked up': 'รับครบแล้ว', 'Still kept': 'คงเหลือ', 'Deposited': 'ฝาก', 'Picked up so far': 'รับไปแล้ว',
  'Record pick-up': 'บันทึกรับออก', 'What is picked up now': 'รับออกครั้งนี้', 'Everything left': 'รับทั้งหมดที่เหลือ', 'Picked up now': 'รับครั้งนี้',
  'Picked up now: {item}': 'จำนวนที่รับครั้งนี้: {item}', 'None left': 'ไม่เหลือแล้ว', 'Save pick-up': 'บันทึกรับออก', 'Save and end deposit': 'บันทึกและจบการฝาก',
  'Nothing will be left: the deposit ends when this is saved.': 'รับครั้งนี้แล้วจะไม่เหลือสินค้า เมื่อบันทึกแล้วระบบจะจบการฝากให้เอง',
  'Enter how many are picked up now on at least one item.': 'ใส่จำนวนที่รับครั้งนี้อย่างน้อย 1 รายการ',
  'Enter a number above 0 (at most 2 decimals) for {item}.': '{item}: ใส่จำนวนที่มากกว่า 0 (ทศนิยมไม่เกิน 2 ตำแหน่ง)',
  'Only {left} of {item} is left.': '{item} เหลืออยู่เพียง {left} รับเกินกว่านี้ไม่ได้',
  'Everything picked up: deposit {no} ended': 'รับครบแล้ว จบการฝาก {no} ให้แล้ว', 'Pick-up recorded for {no}': 'บันทึกรับออกของ {no} แล้ว',
  'Pick-ups': 'ประวัติการรับออก', '{at} by {who}': '{at} โดย {who}',
};

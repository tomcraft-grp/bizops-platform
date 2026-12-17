// Thai for DIME PORT (src/dimeport). Keys are the English source text. Merged into the dictionary by lib/i18n.ts; an existing key elsewhere wins.
export const TH_DIMEPORT: Record<string, string> = {
  // menu and tabs
  'Portfolio overview': 'ภาพรวมพอร์ต', 'My stocks': 'หุ้นของฉัน', 'Investment transactions': 'รายการซื้อขาย', 'Dividend records': 'บันทึกเงินปันผล',
  'Portfolio analytics': 'วิเคราะห์พอร์ต', 'DIME PORT settings': 'ตั้งค่า DIME PORT', 'Overview': 'ภาพรวม', 'Transactions': 'ซื้อขาย', 'Dividends': 'เงินปันผล',
  'Analytics': 'วิเคราะห์', 'Settings': 'ตั้งค่า', 'Try again': 'ลองอีกครั้ง',
  // overview
  'Your stock portfolio: what you bought, sold and received, valued at the prices of your last refresh. Amounts in THB.':
    'พอร์ตหุ้นของคุณ: ซื้ออะไร ขายอะไร ได้ปันผลเท่าไร คิดมูลค่าจากราคาที่รีเฟรชครั้งล่าสุด จำนวนเงินเป็นบาท',
  'Record dividend': 'บันทึกเงินปันผล', 'Add investment': 'บันทึกการซื้อหุ้น', 'Add sell transaction': 'บันทึกการขายหุ้น', 'REFRESH PRICE': 'REFRESH PRICE (อัปเดตราคา)',
  'No refresh yet: press REFRESH PRICE to put in the current prices.': 'ยังไม่เคยอัปเดตราคา กด REFRESH PRICE เพื่อใส่ราคาปัจจุบัน',
  'Last price refresh': 'อัปเดตราคาล่าสุด', 'Success': 'สำเร็จ', 'Partial success': 'สำเร็จบางส่วน', 'Failed': 'ล้มเหลว',
  '{n} of {m} stocks updated': 'อัปเดตแล้ว {n} จาก {m} ตัว', 'Not updated: {s}': 'ยังไม่ได้อัปเดต: {s}',
  'No price yet for {s}: their cost is in invested capital but not in market value or unrealized profit. Press REFRESH PRICE.':
    'ยังไม่มีราคาของ {s} ต้นทุนนับอยู่ในเงินลงทุนแล้ว แต่ยังไม่นับในมูลค่าตลาดและกำไรที่ยังไม่ขาย กด REFRESH PRICE',
  'No investments yet': 'ยังไม่มีการลงทุน',
  'Add your first purchase: the stock, the date, how many shares, the price and the rate of that day.': 'บันทึกการซื้อครั้งแรก: หุ้นตัวไหน วันที่ จำนวนหุ้น ราคา และอัตราแลกเปลี่ยนของวันนั้น',
  'Invested capital': 'เงินลงทุน (ต้นทุนหุ้นที่ถือ)', 'cost of the shares you hold': 'ต้นทุนของหุ้นที่ยังถืออยู่', 'Market value': 'มูลค่าตลาด',
  'shares held × last refreshed price': 'จำนวนหุ้นที่ถือ × ราคาล่าสุดที่อัปเดต', 'Unrealized P/L': 'กำไร/ขาดทุนที่ยังไม่ขาย', 'Realized P/L': 'กำไร/ขาดทุนที่ขายแล้ว',
  'from shares sold (FIFO)': 'จากหุ้นที่ขายไปแล้ว (FIFO)', 'Dividends received': 'เงินปันผลที่ได้รับ', 'net, all time': 'สุทธิ ตั้งแต่เริ่ม', 'Total return': 'ผลตอบแทนรวม',
  'realized + unrealized + dividends': 'ขายแล้ว + ยังไม่ขาย + ปันผล', 'Total return %': 'ผลตอบแทนรวม %', 'of the cost of every share bought ({c})': 'เทียบกับต้นทุนหุ้นทุกตัวที่เคยซื้อ ({c})',
  'Holdings': 'หุ้นที่ถืออยู่', 'You hold no shares now': 'ตอนนี้ไม่ได้ถือหุ้นตัวใด', 'Ticker': 'หุ้น', 'Shares': 'จำนวนหุ้น', 'Price': 'ราคา', 'Profit/Loss': 'กำไร/ขาดทุน',
  'No price was updated: the last prices stay.': 'ไม่มีราคาใดถูกอัปเดต ระบบใช้ราคาเดิมต่อ',
  // my stocks / one stock
  'Average cost = the cost of the shares you still hold ÷ those shares (FIFO). Click a stock for its history.': 'ต้นทุนเฉลี่ย = ต้นทุนของหุ้นที่ยังถืออยู่ ÷ จำนวนหุ้นนั้น (FIFO) กดที่หุ้นเพื่อดูประวัติ',
  'Show': 'แสดง', 'Held now': 'ที่ถืออยู่', 'All, sold too': 'ทั้งหมด รวมที่ขายแล้ว', 'No stocks yet': 'ยังไม่มีหุ้น', 'Shares held': 'หุ้นที่ถือ', 'Average cost': 'ต้นทุนเฉลี่ย',
  'Current price': 'ราคาปัจจุบัน', 'Return %': 'ผลตอบแทน %', 'This stock is not in your portfolio': 'หุ้นนี้ไม่อยู่ในพอร์ตของคุณ', 'Back to my stocks': 'กลับไปหน้าหุ้นของฉัน',
  'Stock details': 'ข้อมูลหุ้น', 'Sell shares': 'ขาย', 'Buy more': 'ซื้อเพิ่ม', 'Purchases and sales': 'รายการซื้อและขาย', 'Newest first. Voided records stay, crossed out.': 'เรียงจากใหม่ไปเก่า รายการที่ยกเลิกยังอยู่ แสดงเป็นขีดฆ่า', 'Buy shares': 'ซื้อ',
  'Shares still held (FIFO)': 'หุ้นที่ยังถืออยู่ (FIFO)', 'The next sale takes the top line first.': 'การขายครั้งถัดไปจะตัดจากแถวบนสุดก่อน', 'Bought on': 'ซื้อเมื่อ', 'Shares left': 'หุ้นคงเหลือ',
  'Cost per share': 'ต้นทุนต่อหุ้น', 'Cost (THB)': 'ต้นทุน (บาท)', 'Dividend history': 'ประวัติเงินปันผล', 'Total received: {v}': 'ได้รับรวม {v}', 'Shares bought': 'หุ้นที่ซื้อทั้งหมด',
  'Shares sold': 'หุ้นที่ขายแล้ว', 'all buys: {v}': 'ซื้อทั้งหมด {v}', 'not refreshed yet': 'ยังไม่ได้อัปเดตราคา', 'Overall return': 'ผลตอบแทนรวม', 'Status': 'สถานะ', 'All sold': 'ขายหมดแล้ว',
  // transactions
  'Every purchase and sale as recorded. Nothing is changed afterwards: a mistake is voided (kept, with the reason) and recorded again.':
    'ทุกรายการซื้อและขายตามที่บันทึกไว้ ไม่มีการแก้ไขภายหลัง ถ้าบันทึกผิดให้กดยกเลิกรายการ (รายการยังเก็บไว้พร้อมเหตุผล) แล้วบันทึกใหม่',
  'Export CSV': 'ส่งออก CSV', 'Type': 'ประเภท', 'All': 'ทั้งหมด', 'Buys': 'ซื้อ', 'Sells': 'ขาย', 'All stocks': 'หุ้นทุกตัว', 'Show voided': 'แสดงรายการที่ยกเลิก',
  'Void this {side}?': 'ยกเลิกรายการ{side}นี้ใช่ไหม', 'purchase': 'ซื้อ', 'sale': 'ขาย', 'Void': 'ยกเลิก', 'Voided': 'ยกเลิกแล้ว',
  'It stays in the history, crossed out, and no longer counts. Record it again if it was only wrong.': 'รายการจะยังอยู่ในประวัติแบบขีดฆ่า และไม่ถูกนำไปคำนวณอีก ถ้าแค่บันทึกผิด ให้บันทึกใหม่',
  'Why (required)': 'เหตุผล (จำเป็น)', 'No transactions': 'ไม่มีรายการ', 'Date': 'วันที่', 'Buy': 'ซื้อ', 'Fee': 'ค่าธรรมเนียม', 'Rate': 'อัตรา',
  'Total (THB)': 'รวม (บาท)', 'Realized': 'กำไรที่ขาย', 'Reason / note': 'เหตุผล / หมายเหตุ', 'Void this dividend?': 'ยกเลิกเงินปันผลรายการนี้ใช่ไหม',
  'No dividends recorded': 'ยังไม่มีบันทึกเงินปันผล', 'Payment date': 'วันที่ได้รับเงิน', 'Ex-date': 'วัน XD', 'Per share': 'ต่อหุ้น', 'Gross dividend': 'ปันผลก่อนหักภาษี',
  'Tax + fees': 'ภาษี + ค่าธรรมเนียม', 'Net': 'สุทธิ', 'Net (THB)': 'สุทธิ (บาท)', 'Notes': 'หมายเหตุ',
  // dividends
  'Dividends you have received (net of withholding tax and fees), in baht at the rate of the payment date. They count in the total return.':
    'เงินปันผลที่ได้รับแล้ว (สุทธิหลังหักภาษี ณ ที่จ่ายและค่าธรรมเนียม) คิดเป็นบาทด้วยอัตราแลกเปลี่ยนของวันที่ได้รับ นับรวมในผลตอบแทนรวม',
  'This year ({y})': 'ปีนี้ ({y})', 'All time': 'ทั้งหมดตั้งแต่เริ่ม', 'Stocks that paid': 'หุ้นที่จ่ายปันผล', 'Monthly dividend income': 'เงินปันผลรายเดือน',
  'Last 12 months, THB': '12 เดือนล่าสุด (บาท)', 'Dividend income by stock': 'เงินปันผลแยกตามหุ้น', 'Annual dividend income': 'เงินปันผลรายปี',
  'Record a dividend when it has been paid to you.': 'บันทึกเงินปันผลเมื่อได้รับเงินแล้ว',
  // analytics
  'All in THB. Market values use the prices of your last refresh.': 'ทุกตัวเลขเป็นบาท มูลค่าตลาดใช้ราคาจากการอัปเดตครั้งล่าสุด',
  'Without a price yet, {s} weigh their cost in the allocation.': '{s} ยังไม่มีราคา จึงใช้ต้นทุนแทนในสัดส่วนพอร์ต (มีเครื่องหมาย *)',
  'Portfolio allocation': 'สัดส่วนพอร์ต', 'By stock, market value': 'แยกตามหุ้น ตามมูลค่าตลาด', 'held': 'ที่ถือ', 'Allocation by market': 'สัดส่วนตามตลาด', 'markets': 'ตลาด',
  'Profit/Loss by stock': 'กำไร/ขาดทุนแยกตามหุ้น', 'Realized + unrealized + dividends': 'ขายแล้ว + ยังไม่ขาย + ปันผล', 'Invested vs market value': 'เงินลงทุนเทียบมูลค่าตลาด',
  'Shares held now, by stock': 'หุ้นที่ถืออยู่ แยกตามหุ้น', 'Dividend income': 'รายได้เงินปันผล', 'Last 12 months': '12 เดือนล่าสุด', 'Portfolio value overview': 'มูลค่าพอร์ตย้อนหลัง',
  'One point for each day you refreshed prices (saved snapshots), not a continuous price history.': 'หนึ่งจุดต่อหนึ่งวันที่กดอัปเดตราคา (ภาพรวมที่บันทึกไว้) ไม่ใช่ราคาต่อเนื่องทุกวัน',
  'Not enough history yet': 'ยังมีประวัติไม่พอ', 'A point is saved each day you press REFRESH PRICE. The chart starts with two days.': 'ระบบบันทึกหนึ่งจุดในแต่ละวันที่กด REFRESH PRICE กราฟจะเริ่มแสดงเมื่อมีครบ 2 วัน',
  'Last snapshot {d}: return {r}': 'ภาพรวมล่าสุด {d}: ผลตอบแทน {r}',
  // settings
  'Export everything (JSON)': 'ส่งออกข้อมูลทั้งหมด (JSON)', 'Price source': 'แหล่งราคา', 'In use': 'ใช้อยู่', 'Typed by you': 'กรอกเอง', 'Next phase': 'เฟสถัดไป', 'Finnhub (US stocks)': 'Finnhub (หุ้นอเมริกา)',
  'You type the latest price of each stock and the THB rate when you press REFRESH PRICE. No market-data service is used.':
    'คุณกรอกราคาล่าสุดของหุ้นแต่ละตัวและอัตราแลกเปลี่ยนเป็นบาทเองเมื่อกด REFRESH PRICE ไม่มีการเรียกบริการข้อมูลตลาดภายนอก',
  'Next phase: real-time US quotes fetched only when you press REFRESH PRICE (free plan, about 60 requests a minute).':
    'เฟสถัดไป: ดึงราคาหุ้นอเมริกาแบบเรียลไทม์เฉพาะตอนกด REFRESH PRICE (แผนฟรี ประมาณ 60 ครั้งต่อนาที)',
  'Prices are never fetched in the background: only when you press REFRESH PRICE.': 'ระบบไม่ดึงราคาเองเบื้องหลัง ราคาเปลี่ยนเฉพาะตอนที่คุณกด REFRESH PRICE',
  'How the numbers are worked out': 'วิธีคำนวณ',
  'Total investment of a buy = shares × price + fee; in THB at the rate of the buy date, kept for ever.': 'เงินลงทุนของการซื้อ = จำนวนหุ้น × ราคา + ค่าธรรมเนียม คิดเป็นบาทด้วยอัตราแลกเปลี่ยนของวันที่ซื้อ และเก็บไว้ถาวร',
  'A sale takes the oldest shares first (FIFO): realized P/L = what the sale brought (after its fee, at the rate of the sale date) − the THB cost of those shares.':
    'การขายตัดหุ้นที่ซื้อก่อนออกก่อน (FIFO): กำไร/ขาดทุนที่ขายแล้ว = เงินที่ได้จากการขาย (หลังหักค่าธรรมเนียม คิดด้วยอัตราแลกเปลี่ยนของวันที่ขาย) − ต้นทุนเป็นบาทของหุ้นที่ถูกตัดออก',
  'Invested capital = the cost of the shares still held. Average cost = that cost ÷ those shares.': 'เงินลงทุน = ต้นทุนของหุ้นที่ยังถืออยู่ ต้นทุนเฉลี่ย = ต้นทุนนั้น ÷ จำนวนหุ้น',
  'Market value = shares held × last refreshed price × last refreshed THB rate. Unrealized P/L = market value − invested capital.':
    'มูลค่าตลาด = จำนวนหุ้นที่ถือ × ราคาล่าสุด × อัตราแลกเปลี่ยนล่าสุด กำไร/ขาดทุนที่ยังไม่ขาย = มูลค่าตลาด − เงินลงทุน',
  'Dividends = net (after withholding tax and fees) × the rate of the payment date.': 'เงินปันผล = ยอดสุทธิ (หลังหักภาษีและค่าธรรมเนียม) × อัตราแลกเปลี่ยนของวันที่ได้รับ',
  'Total return = realized + unrealized + dividends. Total return % = total return ÷ the cost of every share ever bought (each share counted once).':
    'ผลตอบแทนรวม = กำไรที่ขายแล้ว + กำไรที่ยังไม่ขาย + ปันผล ผลตอบแทนรวม % = ผลตอบแทนรวม ÷ ต้นทุนของหุ้นทุกหุ้นที่เคยซื้อ (หุ้นแต่ละหุ้นนับครั้งเดียว)',
  'Stocks': 'หุ้น', 'Stock symbol': 'ชื่อย่อหุ้น', 'Company name': 'ชื่อบริษัท', 'Market / exchange': 'ตลาด', 'Currency': 'สกุลเงิน', 'Last price refreshes': 'การอัปเดตราคาล่าสุด',
  'No refresh yet': 'ยังไม่เคยอัปเดตราคา',
  // forms
  'Choose the stock.': 'กรุณาเลือกหุ้น', 'Enter the symbol and the company name.': 'กรุณาใส่ชื่อย่อหุ้นและชื่อบริษัท', 'Enter the date.': 'กรุณาใส่วันที่',
  'Enter the number of shares (more than 0).': 'กรุณาใส่จำนวนหุ้น (มากกว่า 0)', 'Enter the price per share.': 'กรุณาใส่ราคาต่อหุ้น', 'The fee cannot be negative.': 'ค่าธรรมเนียมติดลบไม่ได้',
  'Enter the exchange rate to THB on that day.': 'กรุณาใส่อัตราแลกเปลี่ยนเป็นบาทของวันนั้น', 'You hold {n} shares on that day: you cannot sell more.': 'วันนั้นคุณถือหุ้นอยู่ {n} หุ้น ขายเกินกว่านี้ไม่ได้',
  'Purchase recorded': 'บันทึกการซื้อแล้ว', 'Sale recorded': 'บันทึกการขายแล้ว', 'Save purchase': 'บันทึกการซื้อ', 'Save sale': 'บันทึกการขาย', 'Cancel': 'ยกเลิก',
  'Buy or sell': 'ซื้อหรือขาย', 'Choose…': 'เลือก…', '+ A new stock': '+ เพิ่มหุ้นตัวใหม่', 'e.g. NVDA, GOOGL, RKLB, TSLA': 'เช่น NVDA, GOOGL, RKLB, TSLA',
  'Purchase date': 'วันที่ซื้อ', 'Sale date': 'วันที่ขาย', 'Quantity (shares)': 'จำนวนหุ้น', 'Quantity sold': 'จำนวนหุ้นที่ขาย', 'Held on that day: {n}': 'วันนั้นถืออยู่ {n}',
  'Sell all': 'ขายทั้งหมด', 'Fractions are fine, e.g. 0.125': 'ใส่เศษหุ้นได้ เช่น 0.125', 'Purchase price per share ({c})': 'ราคาซื้อต่อหุ้น ({c})', 'Selling price per share ({c})': 'ราคาขายต่อหุ้น ({c})',
  'Transaction fee ({c})': 'ค่าธรรมเนียม ({c})', 'Brokerage and other fees; 0 if none': 'ค่าคอมมิชชันและค่าธรรมเนียมอื่น ถ้าไม่มีใส่ 0', 'Exchange rate (THB for 1 {c})': 'อัตราแลกเปลี่ยน (บาทต่อ 1 {c})',
  'The rate of that day, kept with the record. Last refreshed: {r}': 'อัตราของวันนั้น เก็บไว้กับรายการถาวร อัตราล่าสุดที่อัปเดต: {r}',
  'Why I buy (optional)': 'เหตุผลที่ซื้อ (ไม่บังคับ)', 'Why I sell (optional)': 'เหตุผลที่ขาย (ไม่บังคับ)',
  'Your own reasons: useful to look back on, and for an assistant later.': 'เหตุผลของคุณเอง ไว้ย้อนดูภายหลัง และให้ผู้ช่วย AI ใช้ในอนาคต', 'Notes (optional)': 'หมายเหตุ (ไม่บังคับ)',
  'Total investment': 'เงินลงทุนรวม', 'Total sale proceeds': 'เงินที่ได้จากการขาย',
  'Average cost now: {c} per share. The profit of this sale is worked out FIFO (oldest shares first).': 'ต้นทุนเฉลี่ยตอนนี้ {c} ต่อหุ้น กำไรของการขายครั้งนี้คิดแบบ FIFO (หุ้นที่ซื้อก่อนถูกขายก่อน)',
  'Enter the payment date.': 'กรุณาใส่วันที่ได้รับเงิน', 'Enter the eligible shares (more than 0).': 'กรุณาใส่จำนวนหุ้นที่มีสิทธิ์ (มากกว่า 0)', 'Enter the dividend per share.': 'กรุณาใส่เงินปันผลต่อหุ้น',
  'The tax and fees cannot be negative.': 'ภาษีและค่าธรรมเนียมติดลบไม่ได้', 'The tax and fees are more than the dividend.': 'ภาษีและค่าธรรมเนียมมากกว่าเงินปันผล', 'Dividend recorded': 'บันทึกเงินปันผลแล้ว',
  'Record a dividend': 'บันทึกเงินปันผล', 'Only a dividend already paid to you: an announced one is recorded once it arrives.': 'บันทึกเฉพาะเงินปันผลที่ได้รับแล้ว ปันผลที่เพิ่งประกาศให้บันทึกเมื่อเงินเข้า',
  'Save dividend': 'บันทึกเงินปันผล', 'Ex-dividend date (optional)': 'วัน XD (ไม่บังคับ)', 'Record date (optional)': 'วันปิดสมุดทะเบียน (ไม่บังคับ)', 'Announcement date (optional)': 'วันที่ประกาศ (ไม่บังคับ)',
  'Shares eligible': 'จำนวนหุ้นที่มีสิทธิ์', 'You held {n} on {d}': 'คุณถืออยู่ {n} หุ้น ณ {d}', 'the ex-dividend date': 'วัน XD', 'the payment date': 'วันที่ได้รับเงิน', 'Use': 'ใช้ค่านี้',
  'Dividend per share ({c})': 'เงินปันผลต่อหุ้น ({c})', 'Withholding tax ({c})': 'ภาษีหัก ณ ที่จ่าย ({c})', '15% (US, with a W-8BEN)': '15% (หุ้นอเมริกา มี W-8BEN)', 'Other fees ({c})': 'ค่าธรรมเนียมอื่น ({c})',
  'The rate of the payment date. Last refreshed: {r}': 'อัตราของวันที่ได้รับเงิน อัตราล่าสุดที่อัปเดต: {r}',
  'The price of {s} must be a number above 0.': 'ราคาของ {s} ต้องเป็นตัวเลขที่มากกว่า 0', 'The THB rate of {c} must be a number above 0.': 'อัตราแลกเปลี่ยนของ {c} ต้องเป็นตัวเลขที่มากกว่า 0',
  'Enter the THB rate of {c}: there is no earlier one to use.': 'กรุณาใส่อัตราแลกเปลี่ยนของ {c} เพราะยังไม่มีอัตราเดิมให้ใช้', 'Refresh price': 'อัปเดตราคา',
  'Type the latest price of each stock you hold (e.g. from the Dime! app). A stock left empty keeps its last price. Nothing is fetched automatically.':
    'กรอกราคาล่าสุดของหุ้นที่ถือ (เช่น ดูจากแอป Dime!) ช่องที่เว้นว่างไว้จะใช้ราคาเดิม ระบบไม่ดึงราคาให้อัตโนมัติ',
  'Update prices': 'อัปเดตราคา', 'You hold no shares now: there is nothing to price.': 'ตอนนี้ไม่ได้ถือหุ้นตัวใด จึงไม่มีราคาให้อัปเดต', 'Last price': 'ราคาเดิม', 'New price': 'ราคาใหม่',
  'none yet': 'ยังไม่มี', 'New price of {s}': 'ราคาใหม่ของ {s}', 'THB for 1 {c} today': 'บาทต่อ 1 {c} วันนี้', 'Last: {r}': 'ล่าสุด: {r}', 'Saved': 'บันทึกแล้ว', 'Save': 'บันทึก',
  'Fixed once something is recorded on the stock': 'แก้ไม่ได้เมื่อหุ้นนี้มีรายการบันทึกแล้ว',
};

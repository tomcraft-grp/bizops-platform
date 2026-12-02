// Customer text of Get Reward (shop/GetReward.tsx, shop/getRewardView.ts): [Thai, English]. Merged into the shop dictionary in shop/i18n.ts.
// Wording: "แต้ม" for points (as on the transfer screen), "แลก" for redeem, polite and short.
export const GETREWARD_D = {
  // entry points
  'gr.title': ['แลกรางวัล', 'Get Reward'],
  'gr.rowHint': ['ใช้แต้มสะสมแลกของรางวัลได้ด้วยตัวเอง', 'Use your points to get a reward'],
  'gr.rowOpen': ['มีรางวัลที่รอรับ {n} รายการ', '{n} reward(s) on their way to you'],
  'gr.fromRewards': ['ใช้แต้มแลกรางวัล', 'Use points for a reward'],
  'gr.off': ['ขณะนี้ยังไม่เปิดให้แลกรางวัล', 'Rewards cannot be redeemed right now'],
  'gr.loadError': ['โหลดรายการรางวัลไม่สำเร็จ', 'Could not load the rewards'],
  'gr.intro': ['นำแต้มที่สะสมจากการสั่งซื้อมาแลกของรางวัลได้เลย', 'Exchange the points you collected for a reward.'],

  // the points at the top
  'gr.points': ['แต้มที่ใช้ได้', 'Points you can use'],
  'gr.unit': ['แต้ม', 'points'],
  'gr.held': ['ถูกกันไว้สำหรับการโอน {n} แต้ม', '{n} held for a transfer'],

  // tabs and filters
  'gr.tabRewards': ['รางวัล', 'Rewards'],
  'gr.tabMine': ['ประวัติการแลกรางวัล', 'My rewards'],
  'gr.allCats': ['ทั้งหมด', 'All'],
  'gr.empty': ['ยังไม่มีรางวัลให้แลกในขณะนี้', 'No rewards to redeem right now'],
  'gr.emptyCat': ['ไม่มีรางวัลในหมวดนี้', 'No rewards in this category'],

  // a card
  'gr.left': ['เหลือ {n}', '{n} left'],
  'gr.soldOut': ['หมดแล้ว', 'Sold out'],
  'gr.limitReached': ['แลกครบสิทธิ์แล้ว', 'You have used your share'],
  'gr.need': ['ขาดอีก {n} แต้ม', '{n} more points'],
  'gr.redeem': ['แลกเลย', 'Redeem'],
  'gr.until': ['ถึง {date}', 'Until {date}'],

  // the detail sheet
  'gr.required': ['ใช้แต้ม', 'Points needed'],
  'gr.yourPoints': ['แต้มของคุณ', 'Your points'],
  'gr.remaining': ['คงเหลือ', 'Left'],
  'gr.unlimited': ['ไม่จำกัดจำนวน', 'No limit'],
  'gr.perCustomer': ['แลกได้ {n} ครั้งต่อคน (แลกแล้ว {used})', '{n} per customer (you have {used})'],
  'gr.ends': ['แลกได้ถึง {date}', 'Can be redeemed until {date}'],
  'gr.conditions': ['เงื่อนไข', 'Conditions'],
  'gr.howToGet': ['วิธีรับรางวัล', 'How to get it'],
  'gr.needMore': ['คุณต้องมีแต้มเพิ่มอีก {n} แต้มจึงจะแลกรางวัลนี้ได้', 'You need another {n} points to redeem this reward.'],
  'gr.redeemThis': ['แลกรางวัลนี้', 'Redeem this reward'],
  'gr.close': ['ปิด', 'Close'],

  // the confirmation
  'gr.confirmTitle': ['ยืนยันการแลกรางวัล', 'Confirm your redemption'],
  'gr.reward': ['รางวัล', 'Reward'],
  'gr.after': ['แต้มคงเหลือหลังแลก', 'Points after this'],
  'gr.confirm': ['ยืนยันการแลก', 'Confirm'],
  'gr.cancel': ['ยกเลิก', 'Cancel'],
  'gr.sending': ['กำลังแลก…', 'Redeeming…'],
  'gr.notYet': ['แต้มจะถูกหักเมื่อคุณกดยืนยันเท่านั้น', 'Your points are used only when you confirm.'],

  // success
  'gr.done': ['แลกรางวัลสำเร็จ', 'Reward redeemed'],
  'gr.doneBody': ['ใช้ไป {points} แต้ม เหลือ {left} แต้ม', '{points} points used, {left} left'],
  'gr.no': ['เลขที่รายการ', 'Redemption no.'],
  'gr.code': ['รหัสรับรางวัล', 'Claim code'],
  'gr.codeHint': ['แสดงรหัสนี้กับพนักงานเมื่อรับรางวัล', 'Show this code to our staff when you collect the reward'],
  'gr.couponHint': ['ใช้รหัสนี้ตามวิธีใช้ด้านล่าง', 'Use this code as described below'],
  'gr.seeMine': ['ดูประวัติการแลก', 'See my rewards'],
  'gr.more': ['แลกรางวัลอื่น', 'More rewards'],
  'gr.copy': ['คัดลอก', 'Copy'],
  'gr.copied': ['คัดลอกแล้ว', 'Copied'],

  // history
  'gr.mineEmpty': ['คุณยังไม่เคยแลกรางวัล', 'You have not redeemed a reward yet'],
  'gr.usedPoints': ['ใช้ {n} แต้ม', '{n} points'],
  'gr.refunded': ['คืนแต้มแล้ว', 'Points returned'],
  'gr.reason': ['เหตุผล', 'Reason'],
  'gr.timeline': ['สถานะ', 'Progress'],
  'gr.detailTitle': ['รายละเอียดการแลก', 'Redemption details'],
  'gr.date': ['วันที่แลก', 'Redeemed on'],
  'gr.newNews': ['มีความคืบหน้าใหม่', 'New update'],

  // statuses
  'gr.st.pending': ['รอตรวจสอบ', 'Waiting'],
  'gr.st.approved': ['อนุมัติแล้ว', 'Approved'],
  'gr.st.preparing': ['กำลังเตรียมของ', 'Preparing'],
  'gr.st.ready': ['พร้อมให้รับ', 'Ready for pickup'],
  'gr.st.completed': ['รับรางวัลแล้ว', 'Completed'],
  'gr.st.rejected': ['ไม่อนุมัติ', 'Rejected'],
  'gr.st.cancelled': ['ยกเลิกแล้ว', 'Cancelled'],
  'gr.stHint.pending': ['ร้านได้รับคำขอแล้ว กำลังตรวจสอบ', 'The shop has your request'],
  'gr.stHint.ready': ['มารับได้เลย แสดงรหัสรับรางวัลกับพนักงาน', 'Come and collect it: show your claim code'],
  'gr.stHint.rejected': ['แต้มคืนเข้าบัญชีของคุณแล้ว', 'Your points were returned'],
  'gr.stHint.cancelled': ['แต้มคืนเข้าบัญชีของคุณแล้ว', 'Your points were returned'],

  // refusals (the server's codes)
  'gr.err.REDEEM_OFF': ['ขณะนี้ยังไม่เปิดให้แลกรางวัล', 'Rewards cannot be redeemed right now'],
  'gr.err.REWARD_UNAVAILABLE': ['รางวัลนี้ไม่เปิดให้แลกแล้ว', 'This reward is no longer available'],
  'gr.err.REWARD_NOT_STARTED': ['รางวัลนี้ยังไม่เปิดให้แลก', 'This reward is not open yet'],
  'gr.err.REWARD_EXPIRED': ['รางวัลนี้หมดเวลาแลกแล้ว', 'This reward has ended'],
  'gr.err.OUT_OF_STOCK': ['ขออภัย รางวัลนี้ถูกแลกหมดแล้ว', 'Sorry, this reward has just run out'],
  'gr.err.LIMIT_REACHED': ['คุณแลกรางวัลนี้ครบสิทธิ์แล้ว', 'You have already used your share of this reward'],
  'gr.err.POINTS_CHANGED': ['แต้มที่ใช้แลกรางวัลนี้เปลี่ยนเป็น {n} แต้ม กรุณาตรวจสอบอีกครั้ง', 'This reward now needs {n} points. Please check again.'],
  'gr.err.INSUFFICIENT_POINTS': ['แต้มไม่พอ ต้องมีเพิ่มอีก {n} แต้ม', 'Not enough points: {n} more needed'],
  'gr.err.generic': ['แลกรางวัลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 'Could not redeem. Please try again.'],
} as const;

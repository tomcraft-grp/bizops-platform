// The member form: the first sign-up with LINE and "my details" on the Account tab.
export const ACCOUNT_D = {
  'mf.welcome': ['ยินดีต้อนรับสมาชิกใหม่', 'Welcome, new member'], 'mf.once': ['กรอกข้อมูลครั้งเดียว แล้วสั่งซื้อและติดตามคำสั่งซื้อได้เลย', 'Fill this in once, then order and follow your orders'],
  'mf.mine': ['ข้อมูลของฉัน', 'My details'], 'mf.saved': ['บันทึกแล้ว', 'Saved'], 'mf.name': ['ชื่อ', 'Name'], 'mf.phone': ['เบอร์โทร', 'Phone number'],
  'mf.phoneHint': ['ใช้ติดต่อเรื่องคำสั่งซื้อและค้นหาสมาชิกที่ร้าน', 'Used to contact you about orders and to find your membership at the shop'],
  'mf.consent': ['ยินยอมให้ร้านเก็บชื่อ เบอร์โทร และบัญชี LINE เพื่อใช้ในการสั่งซื้อ จัดส่ง และระบบสมาชิก ตามนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)', 'I allow the shop to keep my name, phone number and LINE account for orders, delivery and membership, under the personal data protection policy (PDPA)'],
  'mf.join': ['สมัครสมาชิก', 'Join'], 'mf.save': ['บันทึก', 'Save'],
  'mf.noName': ['กรุณากรอกชื่อ', 'Please enter your name'], 'mf.badPhone': ['กรุณากรอกเบอร์โทรให้ถูกต้อง เช่น 0812345678', 'Please enter a valid phone number, e.g. 0812345678'],
  'mf.noConsent': ['กรุณายอมรับนโยบายข้อมูลส่วนบุคคล', 'Please accept the personal data policy'], 'mf.failed': ['บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง', 'Could not save. Please try again.'],
} as const;

// Waiting for the shop's approval, and the password of an e-mail member (docs/multichannel.md).
export const ACCESS_D = {
  'wt.title': ['รอร้านอนุมัติบัญชีของคุณ', 'Waiting for the shop to approve your account'],
  'wt.text': ['ร้านจะตรวจสอบและเปิดให้คุณดูสินค้าและสั่งซื้อได้เร็วๆ นี้ เมื่อร้านอนุมัติแล้ว กด "ตรวจสอบอีกครั้ง" หรือเปิดแอปใหม่', 'The shop will check your account and let you see the products and order soon. Once approved, tap "Check again" or open the app again.'],
  'wt.refusedTitle': ['บัญชีนี้ยังใช้งานไม่ได้', 'This account cannot be used yet'],
  'wt.refused': ['ร้านยังไม่อนุมัติบัญชีนี้ กรุณาติดต่อร้าน', 'The shop has not approved this account. Please contact the shop.'],
  'wt.check': ['ตรวจสอบอีกครั้ง', 'Check again'], 'wt.signOut': ['ออกจากระบบ', 'Sign out'],
  'pw.title': ['ตั้งรหัสผ่านใหม่', 'Choose a new password'],
  'pw.forced': ['ร้านตั้งรหัสผ่านชั่วคราวให้คุณ กรุณาตั้งรหัสผ่านใหม่ก่อนใช้งาน', 'The shop gave you a temporary password. Please choose a new one before you continue.'],
  'pw.change': ['เปลี่ยนรหัสผ่าน', 'Change password'], 'pw.new': ['รหัสผ่านใหม่', 'New password'], 'pw.confirm': ['ยืนยันรหัสผ่านใหม่', 'Confirm the new password'],
  'pw.save': ['บันทึกรหัสผ่าน', 'Save password'], 'pw.mismatch': ['รหัสผ่านทั้งสองช่องไม่ตรงกัน', 'The two passwords are not the same'],
  'pw.done': ['เปลี่ยนรหัสผ่านแล้ว', 'Password changed'],
  'pw.reauth': ['กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ ก่อนเปลี่ยนรหัสผ่าน', 'Please sign out and sign in again before changing the password'],
  'pw.failed': ['เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองอีกครั้ง', 'Could not change the password. Please try again.'],
  // a LINE member adds an e-mail login (round 2)
  'al.title': ['เข้าระบบจากเว็บด้วยอีเมล', 'Sign in on the web with e-mail'],
  'al.text': ['เพิ่มอีเมลและรหัสผ่านให้บัญชีนี้ เพื่อเข้าระบบจากเบราว์เซอร์ Facebook หรือ Instagram ได้ด้วยบัญชีเดียวกัน แต้มและออเดอร์อยู่ที่เดิม', 'Add an e-mail and a password to this account to sign in from a browser, Facebook or Instagram with the same account. Your points and orders stay the same.'],
  'al.open': ['เพิ่มการเข้าระบบด้วยอีเมล', 'Add an e-mail sign-in'],
  'al.confirm': ['ยืนยันรหัสผ่าน', 'Confirm the password'], 'al.save': ['บันทึก', 'Save'],
  'al.done': ['เข้าระบบจากเว็บด้วย {email} ได้แล้ว', 'You can now sign in on the web with {email}'],
  'al.exists': ['อีเมลนี้มีบัญชีอยู่แล้ว กรุณาติดต่อร้านเพื่อรวมบัญชี', 'This e-mail already has an account. Please contact the shop to join the two accounts.'],
  'al.has_login': ['บัญชีนี้มีอีเมลสำหรับเข้าระบบแล้ว', 'This account already has an e-mail sign-in'],
  'al.unavailable': ['ยังใช้ไม่ได้ในขณะนี้ กรุณาลองใหม่ภายหลัง', 'Not available yet. Please try again later.'],
} as const;

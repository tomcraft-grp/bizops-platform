-- LINE / Telegram texts built in the database follow the app's one date format DD/MM/YYYY (owner 2026-12-18).
-- preorder_msg: the pick-up time was "DD/MM HH24:MI" (no year) and is now "DD/MM/YYYY HH24:MI".
-- report_th_date (period labels of the scheduled reports): "8 ธ.ค. 2026" becomes "08/12/2026"; p_year is kept for callers and ignored (a date always carries its year).
-- Monthly labels keep the Thai month name ("เดือน ธันวาคม 2026"): that is a month, not a date. CREATE OR REPLACE keeps the grants. Rollback: supabase/rollbacks/20261218110000_message_dates_dmy_down.sql

CREATE OR REPLACE FUNCTION public.preorder_msg(p_kind text, p_order uuid, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.shop_orders; w text; u integer; why text := nullif(btrim(coalesce(p_data ->> 'reason', '')), ''); old_w text;
begin
  select * into o from public.shop_orders where id = p_order;
  if not found then return null; end if;
  w := to_char(o.pickup_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.';
  select coalesce(sum(qty), 0) into u from public.shop_order_items where order_id = o.id;
  old_w := case when p_data ? 'from' then to_char((p_data ->> 'from')::timestamptz at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.' end;
  return case p_kind
    when 'placed' then format('ร้านได้รับพรีออเดอร์ %s แล้ว นัดรับ %s รอร้านยืนยัน', o.order_no, w)
    when 'confirmed' then format('ร้านยืนยันพรีออเดอร์ %s แล้ว นัดรับ %s', o.order_no, w)
    when 'preparing' then format('ร้านกำลังเตรียมออเดอร์ %s นัดรับ %s', o.order_no, w)
    when 'ready' then format('✅ ออเดอร์ %s พร้อมให้รับแล้ว มารับที่ร้านได้เลย (นัด %s)', o.order_no, w)
    when 'completed' then format('ขอบคุณที่มารับออเดอร์ %s', o.order_no)
    when 'rejected' then format('ขออภัย ร้านไม่สามารถรับพรีออเดอร์ %s ได้%s', o.order_no, coalesce(' เหตุผล: ' || why, ''))
    when 'cancelled_by_shop' then format('ร้านยกเลิกออเดอร์ %s (นัดรับ %s)%s', o.order_no, w, coalesce(' เหตุผล: ' || why, ''))
    when 'rescheduled_by_shop' then format('ร้านเปลี่ยนเวลารับออเดอร์ %s เป็น %s%s%s', o.order_no, w, coalesce(' (เดิม ' || old_w || ')', ''), coalesce(' เหตุผล: ' || why, ''))
    when 'reminder' then format('⏰ เตือน: นัดรับออเดอร์ %s วันที่ %s', o.order_no, w)
    when 'new' then format('🆕 พรีออเดอร์ %s นัดรับ %s · %s ชิ้น', o.order_no, w, u)
    when 'changed' then format('🔁 ลูกค้าเปลี่ยนนัดรับ %s: %s → %s%s', o.order_no, coalesce(old_w, '-'), w, case when p_data ? 'note_changed' then ' (แก้คำสั่งพิเศษ)' else '' end)
    when 'cancelled_by_customer' then format('❌ ลูกค้ายกเลิกพรีออเดอร์ %s (นัดรับ %s)', o.order_no, w)
    when 'request' then format('💬 ลูกค้าขอแก้ไข/ยกเลิก %s (นัดรับ %s): %s', o.order_no, w, coalesce(p_data ->> 'message', '-'))
    when 'assigned' then format('👤 มอบหมายให้คุณ: %s นัดรับ %s · %s ชิ้น', o.order_no, w, u)
    when 'rescheduled_assignee' then format('🔁 เปลี่ยนเวลานัดรับ %s เป็น %s%s', o.order_no, w, coalesce(' (เดิม ' || old_w || ')', ''))
    when 'due_soon' then format('⏰ %s นัดรับ %s ยังไม่ได้เริ่มเตรียม', o.order_no, w)
    when 'late' then format('🚨 %s ถึงเวลานัดรับแล้ว (%s) แต่ยังไม่พร้อม', o.order_no, w)
    when 'overdue_pickup' then format('⌛ %s พร้อมแล้วแต่ลูกค้ายังไม่มารับ (นัด %s)', o.order_no, w)
    when 'slot_near' then format('📊 ช่วง %s ใกล้เต็มแล้ว', w)
    when 'slot_full' then format('📊 ช่วง %s เต็มแล้ว', w)
    when 'large' then format('📦 ออเดอร์ใหญ่ %s: %s ชิ้น นัดรับ %s', o.order_no, u, w)
    else format('%s %s', p_kind, o.order_no) end;
end $function$;

CREATE OR REPLACE FUNCTION public.report_th_date(p date, p_year boolean DEFAULT true)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select to_char(p, 'DD/MM/YYYY')
$function$;

notify pgrst, 'reload schema';

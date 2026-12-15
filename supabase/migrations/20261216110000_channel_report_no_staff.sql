-- Sales by channel (round 3 follow-up): a device that a staff member (role other than USER) ever signed in on in the customer app is no longer counted
-- as a landing, for its visits before and after the sign-in, so staff trying the shop do not inflate the landing and conversion numbers.
-- Everything else is unchanged from 20261216100000_channel_report.sql. Read-only, no table, no data change.
-- Rollback: supabase/rollbacks/20261216110000_channel_report_no_staff_down.sql (puts the 20261216100000 version back).

create or replace function public.shop_channel_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz; b timestamptz; res jsonb;
begin
  perform public.shop_require_staff('see sales by channel');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'CHANNEL_BAD_PERIOD: choose a start and an end date' using errcode = '22023'; end if;
  if p_to - p_from > 366 then raise exception 'CHANNEL_PERIOD_TOO_LONG: at most one year at a time' using errcode = '22023'; end if;
  a := p_from::timestamp at time zone 'Asia/Bangkok';
  b := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
  with facts as (
    select v.source, v.campaign, v.visitor_key as vk, null::uuid as sid, false as ok, null::uuid as oid, 0::numeric as total, null::uuid as cust, false as ret
      from public.shop_visits v where v.started_at >= a and v.started_at < b
       and not exists (select 1 from public.shop_visits s join public.profiles p on p.id = s.profile_id
                        where s.visitor_key = v.visitor_key and p.role <> 'USER')   -- a device staff signed in on is not a landing
    union all
    select coalesce(t.source, 'unknown'), t.campaign, null, p.id, p.shop_access = 'approved', null, 0, null, false
      from public.profiles p left join public.customer_attribution t on t.profile_id = p.id
     where p.role = 'USER' and p.merged_into is null and p.created_at >= a and p.created_at < b
    union all
    select coalesce(t.source, 'untracked'), t.campaign, null, null, false, o.id, o.total, o.profile_id,
           (select count(*) from public.shop_orders x where x.profile_id = o.profile_id and x.status <> 'cancelled' and x.created_at < b) >= 2
      from public.shop_orders o left join public.shop_order_attribution t on t.order_id = o.id
     where o.status <> 'cancelled' and o.created_at >= a and o.created_at < b
  ), g as (
    select grouping(f.source) as gs, grouping(f.campaign) as gc, f.source, f.campaign,
           count(distinct f.vk) as landings, count(distinct f.sid) as signups, count(distinct f.sid) filter (where f.ok) as approved,
           count(distinct f.oid) as orders, coalesce(sum(f.total), 0) as revenue,
           count(distinct f.cust) as customers, count(distinct f.cust) filter (where f.ret) as ret_n
      from facts f group by grouping sets ((), (f.source), (f.source, f.campaign))
  ), s as (
    select g.*, max(g.revenue) filter (where g.gc = 1) over (partition by g.source) as src_rev,
                max(g.orders) filter (where g.gc = 1) over (partition by g.source) as src_orders
      from g
  )
  select jsonb_build_object('from', p_from, 'to', p_to, 'rows', jsonb_agg(jsonb_build_object(
           'level', case when s.gs = 1 then 'all' when s.gc = 1 then 'source' else 'campaign' end,
           'source', case when s.gs = 1 then null else s.source end, 'campaign', case when s.gc = 1 then null else s.campaign end,
           'landings', s.landings, 'signups', s.signups, 'approved', s.approved, 'orders', s.orders, 'revenue', s.revenue,
           'customers', s.customers, 'returning', s.ret_n)
         order by s.gs desc, s.src_rev desc, s.src_orders desc, s.source, s.gc desc, s.revenue desc, s.orders desc, s.campaign nulls last))
    into res from s;
  return res;
end $$;
revoke all on function public.shop_channel_report(date, date) from public, anon;
grant execute on function public.shop_channel_report(date, date) to authenticated;
comment on function public.shop_channel_report(date, date) is 'Reports → Sales by channel (staff only): landings, sign-ups, approved, orders, revenue, customers, returning per source and campaign for Bangkok days p_from..p_to (at most 366 days apart). A device a staff member ever signed in on is not counted as a landing.';

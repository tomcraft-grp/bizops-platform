-- What staff write for each other stays with staff (audit 2026-12, finding SEC-07). A customer could read the whole row of their own slips and their own
-- feedback through the API, and so the columns the screens never show: the shop's notes on a slip, who checked it, the internal cause of an issue.
--   finance_my_evidence   the customer's own payment events of one invoice, only the columns their screen shows
--   feedback_my_issues    the customer's own feedback, only the columns their screen shows
--   the two tables        read directly by staff only
-- APPLY AFTER the app that calls the two functions is published: an older app still reads the tables and would show a customer an empty list.
-- Rollback: supabase/rollbacks/20261210110000_private_staff_notes_down.sql.

create function public.finance_my_evidence(p_invoice uuid) returns table (
  id uuid, invoice_id uuid, status text, created_at timestamptz, claimed_amount numeric, claimed_transfer_at timestamptz, claimed_bank text, claimed_ref text, file_type text,
  reject_reason text, request_message text, verified_amount numeric, transfer_at timestamptz, bank_trans_ref text, reviewed_at timestamptz, source text, method text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.shop_require_user();
  return query select e.id, e.invoice_id, e.status, e.created_at, e.claimed_amount, e.claimed_transfer_at, e.claimed_bank, e.claimed_ref, e.file_type,
                      e.reject_reason, e.request_message, e.verified_amount, e.transfer_at, e.bank_trans_ref, e.reviewed_at, e.source, e.method
                 from public.finance_payment_evidence e where e.invoice_id = p_invoice and e.customer_id = public.finance_my_customer() order by e.created_at desc;
end $$;

create function public.feedback_my_issues() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.shop_require_user();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'description', i.description, 'category', i.category, 'priority', i.priority, 'status', i.status,
      'source', i.source, 'app_id', i.app_id, 'reporter_id', i.reporter_id, 'submitter_label', i.submitter_label, 'page_name', i.page_name, 'page_path', i.page_path, 'module_name', i.module_name,
      'created_at', i.created_at, 'updated_at', i.updated_at, 'last_activity_at', i.last_activity_at, 'status_changed_at', i.status_changed_at, 'archived_at', i.archived_at,
      'resolution', i.resolution, 'resolved_at', i.resolved_at, 'resolved_by_label', i.resolved_by_label, 'closed_at', i.closed_at, 'closed_by_label', i.closed_by_label, 'handler_label', i.handler_label)
      order by i.last_activity_at desc)
    from (select * from public.bizops_feedback_issues where reporter_id = v_uid and archived_at is null order by last_activity_at desc limit 1000) i), '[]'::jsonb);
end $$;

-- for the row rules below: is this my issue? (they used to look in the issues table themselves, which a customer no longer reads)
create function public.feedback_is_mine(p_issue text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.bizops_feedback_issues i join public.profiles p on p.id = i.reporter_id where i.id = p_issue and i.reporter_id = auth.uid() and p.status = 'active')
$$;
revoke all on function public.finance_my_evidence(uuid), public.feedback_my_issues(), public.feedback_is_mine(text) from public, anon;
grant execute on function public.finance_my_evidence(uuid), public.feedback_my_issues(), public.feedback_is_mine(text) to authenticated;

drop policy "finance evidence: staff or own" on public.finance_payment_evidence;
create policy "finance evidence: staff" on public.finance_payment_evidence for select to authenticated using (public.finance_can('view'));

drop policy "feedback: staff or reporter reads issues" on public.bizops_feedback_issues;
create policy "feedback: staff reads issues" on public.bizops_feedback_issues for select to authenticated using (public.feedback_is_staff());

drop policy "feedback: staff or reporter reads attachments" on public.feedback_attachments;
create policy "feedback: staff or reporter reads attachments" on public.feedback_attachments for select to authenticated
  using (public.feedback_is_staff() or public.feedback_is_mine(issue_id));
drop policy "feedback: staff reads all comments, reporter reads non-internal" on public.feedback_comments;
create policy "feedback: staff reads all comments, reporter reads non-internal" on public.feedback_comments for select to authenticated
  using (public.feedback_is_staff() or (kind <> 'internal' and public.feedback_is_mine(issue_id)));
drop policy "feedback: staff reads events, reporter reads visible ones" on public.feedback_events;
create policy "feedback: staff reads events, reporter reads visible ones" on public.feedback_events for select to authenticated
  using (public.feedback_is_staff() or (customer_visible and public.feedback_is_mine(issue_id)));
drop policy "feedback attachments: read own issue" on storage.objects;
create policy "feedback attachments: read own issue" on storage.objects for select to authenticated
  using (bucket_id = 'feedback-attachments' and (public.feedback_is_staff() or public.feedback_is_mine(split_part(name, '/', 1))));
drop policy "feedback attachments: upload to own issue" on storage.objects;
create policy "feedback attachments: upload to own issue" on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback-attachments' and (exists (select 1 from public.bizops_feedback_issues i where i.id = split_part(objects.name, '/', 1)) or public.feedback_is_mine(split_part(name, '/', 1))));

-- sending the same feedback twice (same key) answers with the stored row: a customer gets it without the internal fields (the only change in this function)
CREATE OR REPLACE FUNCTION public.feedback_submit(p_category text, p_subject text, p_description text, p_priority text DEFAULT 'medium'::text, p_page_path text DEFAULT NULL::text, p_page_name text DEFAULT NULL::text, p_module text DEFAULT NULL::text, p_app_id text DEFAULT 'line-liff'::text, p_app_version text DEFAULT NULL::text, p_environment text DEFAULT NULL::text, p_browser text DEFAULT NULL::text, p_os text DEFAULT NULL::text, p_device_type text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS bizops_feedback_issues
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles;
  v_issue public.bizops_feedback_issues;
  is_staff boolean := public.feedback_is_staff();
  v_subject text := left(trim(coalesce(p_subject, '')), 120);
  v_desc text := left(trim(coalesce(p_description, '')), 5000);
begin
  select * into me from public.profiles where id = auth.uid() and status = 'active';
  if me.id is null then raise exception 'Please sign in to send feedback' using errcode = '42501'; end if;
  if v_desc = '' then raise exception 'Please describe the problem or suggestion'; end if;
  if v_subject = '' then v_subject := left(v_desc, 80); end if;
  if p_idempotency_key is not null then
    select * into v_issue from public.bizops_feedback_issues where idempotency_key = p_idempotency_key and reporter_id = me.id;
    if v_issue.id is not null then
      if not is_staff then                                                  -- the stored row, without what staff wrote for each other
        v_issue.root_cause := null; v_issue.notes := '[]'::jsonb; v_issue.remark := null; v_issue.assigned_to := null; v_issue.english_context := null;
      end if;
      return v_issue;
    end if;
  end if;

  insert into public.bizops_feedback_issues (
    id, title, description, category, priority, status, source, app_id, reporter_id,
    page_name, page_path, page_url, module_name, submitter_label, environment, browser_info, device_info,
    os_info, device_type, app_version, idempotency_key, notes)
  values (
    'FB-' || lpad(nextval('public.feedback_issue_seq')::text, 6, '0'), v_subject, v_desc, p_category, coalesce(p_priority, 'medium'), 'submitted',
    case when is_staff then 'staff' else 'customer' end, coalesce(left(p_app_id, 40), 'line-liff'), me.id,
    coalesce(left(p_page_name, 120), ''), public.feedback_clean_path(p_page_path), public.feedback_clean_path(p_page_path), left(p_module, 80),
    public.feedback_actor_label(), coalesce(left(p_environment, 40), 'production'), coalesce(left(p_browser, 300), ''), coalesce(left(p_device_type, 20), ''),
    left(p_os, 80), p_device_type, left(p_app_version, 40), left(p_idempotency_key, 80), '[]'::jsonb)
  returning * into v_issue;

  insert into public.feedback_events (issue_id, actor_id, actor_label, kind, to_value, customer_visible)
  values (v_issue.id, me.id, v_issue.submitter_label, 'created', 'submitted', true);

  insert into public.feedback_notifications (recipient_id, issue_id, kind, title, body, dedupe_key)
  values (me.id, v_issue.id, 'submitted', 'Feedback received', v_issue.title, v_issue.id || ':submitted') on conflict (dedupe_key) do nothing;
  perform public.feedback_notify_staff(v_issue.id, case when v_issue.priority = 'critical' then 'critical' else 'new_issue' end,
    case when v_issue.priority = 'critical' then 'Critical issue reported' else 'New feedback' end, v_issue.id || ' · ' || v_issue.title, v_issue.id || ':new');
  return v_issue;
end $function$;

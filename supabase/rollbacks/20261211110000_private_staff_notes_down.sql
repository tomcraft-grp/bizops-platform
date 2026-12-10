-- Undoes 20261211110000_private_staff_notes.sql: customers read their own slips and feedback rows directly again (with every column).
-- The three new functions stay away too; the published app falls back to reading the tables when they are missing.
drop policy if exists "finance evidence: staff" on public.finance_payment_evidence;
create policy "finance evidence: staff or own" on public.finance_payment_evidence for select to authenticated
  using (public.finance_can('view') or customer_id = public.finance_my_customer());
drop policy if exists "feedback: staff reads issues" on public.bizops_feedback_issues;
create policy "feedback: staff or reporter reads issues" on public.bizops_feedback_issues for select to authenticated
  using (public.feedback_is_staff() or reporter_id = auth.uid());
drop policy if exists "feedback: staff or reporter reads attachments" on public.feedback_attachments;
create policy "feedback: staff or reporter reads attachments" on public.feedback_attachments for select to authenticated
  using (public.feedback_is_staff() or exists (select 1 from public.bizops_feedback_issues i where i.id = feedback_attachments.issue_id and i.reporter_id = auth.uid()));
drop policy if exists "feedback: staff reads all comments, reporter reads non-internal" on public.feedback_comments;
create policy "feedback: staff reads all comments, reporter reads non-internal" on public.feedback_comments for select to authenticated
  using (public.feedback_is_staff() or (kind <> 'internal' and exists (select 1 from public.bizops_feedback_issues i where i.id = feedback_comments.issue_id and i.reporter_id = auth.uid())));
drop policy if exists "feedback: staff reads events, reporter reads visible ones" on public.feedback_events;
create policy "feedback: staff reads events, reporter reads visible ones" on public.feedback_events for select to authenticated
  using (public.feedback_is_staff() or (customer_visible and exists (select 1 from public.bizops_feedback_issues i where i.id = feedback_events.issue_id and i.reporter_id = auth.uid())));
drop policy if exists "feedback attachments: read own issue" on storage.objects;
create policy "feedback attachments: read own issue" on storage.objects for select to authenticated
  using (bucket_id = 'feedback-attachments' and exists (select 1 from public.bizops_feedback_issues i where i.id = split_part(objects.name, '/', 1) and (i.reporter_id = auth.uid() or public.feedback_is_staff())));
drop policy if exists "feedback attachments: upload to own issue" on storage.objects;
create policy "feedback attachments: upload to own issue" on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback-attachments' and exists (select 1 from public.bizops_feedback_issues i where i.id = split_part(objects.name, '/', 1) and (i.reporter_id = auth.uid() or public.feedback_is_staff())));
drop function if exists public.finance_my_evidence(uuid);
drop function if exists public.feedback_my_issues();
drop function if exists public.feedback_is_mine(text);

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
    if v_issue.id is not null then return v_issue; end if;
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

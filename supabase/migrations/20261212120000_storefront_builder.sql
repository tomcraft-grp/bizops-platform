-- The customer app page builder: staff arrange the Home page of the customer app themselves (src/storefront, docs/storefront-builder.md).
-- It uses the DEV APP tables (customer_apps / customer_app_layouts / customer_app_templates / customer_app_deployments) and its access levels; nothing a customer sees changes
-- until somebody presses Publish.
--   1. customer_app_validate            a config with kind = 'storefront' is checked by customer_app_validate_storefront (all other configs exactly as before)
--   2. customer_app_publish             one step from draft to live, for people who may publish; refuses when the draft was changed after it was looked at
--      customer_app_unpublish           back to the app's built-in Home
--   3. customer_app_layouts.updated_by  who changed a draft last
--   4. customer-app-assets (storage)    staff may list their pictures and delete one that no page, earlier version or template uses
--   5. shop_items                       chosen products, in the chosen order, limited to what the customer may see
-- Rollback: supabase/rollbacks/20261212120000_storefront_builder_down.sql

-- 1. The rules of a page made in the builder ---------------------------------------------------------------------------------------------------------------
create function public.customer_app_validate_storefront(p_config jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare
  types constant text[] := array['search', 'auto', 'member', 'quick', 'recent', 'all', 'banners', 'products', 'categories', 'cards', 'notice', 'info'];
  once constant text[] := array['search', 'auto', 'member', 'quick', 'recent', 'all'];          -- parts of the app itself: at most one of each
  link_re constant text := '^(|shop|new|cart|orders|account|wallet|points|getreward|cat:[^"''<>\\\r\n]{1,120}|sku:[A-Za-z0-9._-]{1,60}|url:https://[^\s"''<>\\]+)$';
  img_re constant text := '^(|https://[^\s"''<>\\]+)$';
  day_re constant text := '^(|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$';
  home jsonb := p_config -> 'home';
  look jsonb := p_config -> 'look';
  b jsonb; i jsonb; v jsonb; ids text[] := '{}'; item_ids text[]; shown integer := 0;
begin
  if jsonb_typeof(home) is distinct from 'array' then return 'home sections are missing'; end if;
  if jsonb_array_length(home) > 40 then return 'too many parts on the page (max 40)'; end if;
  if jsonb_typeof(look) is distinct from 'object' or coalesce(look ->> 'brand', '') !~ '^(|#[0-9A-Fa-f]{6})$' or coalesce(look ->> 'corners', '') not in ('square', 'soft', 'round') then
    return 'the colours are invalid'; end if;
  for b in select * from jsonb_array_elements(home) loop
    if jsonb_typeof(b) <> 'object' or not coalesce((b ->> 'type') = any (types), false) then return 'part type ' || coalesce(left(b ->> 'type', 40), 'null') || ' is not allowed'; end if;
    if coalesce(b ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' or (b ->> 'id') = any (ids) then return 'part ids must be unique'; end if;
    ids := ids || (b ->> 'id');
    if (b ->> 'type') = any (once) and (select count(*) from jsonb_array_elements(home) e where e ->> 'type' = b ->> 'type') > 1 then
      return 'part ' || (b ->> 'type') || ' can be on the page once'; end if;
    if jsonb_typeof(b -> 'props') is distinct from 'object' or jsonb_typeof(b -> 'on') is distinct from 'boolean' then return 'part ' || (b ->> 'id') || ' is incomplete'; end if;
    if coalesce(b ->> 'from', '') !~ day_re or coalesce(b ->> 'to', '') !~ day_re then return 'part ' || (b ->> 'id') || ' has an invalid day'; end if;
    if b ->> 'from' <> '' and b ->> 'to' <> '' and b ->> 'from' > b ->> 'to' then return 'part ' || (b ->> 'id') || ' ends before it starts'; end if;
    if (b ->> 'on') = 'true' then shown := shown + 1; end if;
    if b -> 'props' ? 'items' then
      if jsonb_typeof(b -> 'props' -> 'items') <> 'array' or jsonb_array_length(b -> 'props' -> 'items') > 20 then return 'part ' || (b ->> 'id') || ' has too many pictures (max 20)'; end if;
      item_ids := '{}';
      for i in select * from jsonb_array_elements(b -> 'props' -> 'items') loop
        if jsonb_typeof(i) <> 'object' or coalesce(i ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' or (i ->> 'id') = any (item_ids) then return 'part ' || (b ->> 'id') || ' has pictures without their own id'; end if;
        item_ids := item_ids || (i ->> 'id');
        if coalesce(i ->> 'from', '') !~ day_re or coalesce(i ->> 'to', '') !~ day_re then return 'part ' || (b ->> 'id') || ' has an invalid day'; end if;
        if i ->> 'from' <> '' and i ->> 'to' <> '' and i ->> 'from' > i ->> 'to' then return 'part ' || (b ->> 'id') || ' ends before it starts'; end if;
      end loop;
    end if;
    if b -> 'props' ? 'skus' and (jsonb_typeof(b -> 'props' -> 'skus') <> 'array' or jsonb_array_length(b -> 'props' -> 'skus') > 24) then return 'part ' || (b ->> 'id') || ' has too many products (max 24)'; end if;
    -- every link and every picture, wherever it is in the part
    for v in select * from jsonb_path_query(b, 'strict $.**.link') loop
      if jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 510 or (v #>> '{}') !~ link_re then return 'part ' || (b ->> 'id') || ' has a link that is not allowed'; end if;
    end loop;
    for v in select * from jsonb_path_query(b, 'strict $.**.image') union all select * from jsonb_path_query(b, 'strict $.**.src') loop
      if jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 610 or (v #>> '{}') !~ img_re then return 'part ' || (b ->> 'id') || ' has a picture address that is not allowed'; end if;
    end loop;
    for v in select * from jsonb_path_query(b, 'strict $.** ? (@.type() == "string")') loop
      if length(v #>> '{}') > 1600 then return 'part ' || (b ->> 'id') || ' has a text that is too long'; end if;
    end loop;
  end loop;
  if shown = 0 then return 'every part of the page is hidden'; end if;
  return null;
end $$;
revoke all on function public.customer_app_validate_storefront(jsonb) from public, anon, authenticated;
grant execute on function public.customer_app_validate_storefront(jsonb) to authenticated;

create or replace FUNCTION public.customer_app_validate(p_config jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  allowed constant text[] := array['memberCard', 'outstandingNotice', 'myCoupons', 'offers', 'categories', 'couponStrip', 'banner', 'heading',
    'text', 'image', 'button', 'card', 'spacer', 'divider', 'announcement', 'sectionHeader', 'carousel',
    'dataCard', 'productCard', 'productImage', 'dataTable', 'dataList', 'kpi', 'chart', 'search', 'filter'];
  core_of constant jsonb := '{"shop": "shopCore", "rewards": "rewardsCore", "pay": "payCore", "events": "eventsCore", "profile": "profileCore", "cart": "cartCore"}';
  secs jsonb;
  r record;
  cp jsonb;
  cp_ids text[] := '{}';
  ids text[] := '{}';
  k text;
  v jsonb;
begin
  if p_config is null or jsonb_typeof(p_config) <> 'object' then return 'config must be an object'; end if;
  if (p_config ->> 'schemaVersion') is distinct from '1' then return 'unsupported schemaVersion'; end if;
  if pg_column_size(p_config) > 400000 then return 'config is too large'; end if;
  if jsonb_typeof(p_config -> 'theme') is distinct from 'object' then return 'theme is missing'; end if;
  if jsonb_typeof(p_config -> 'brand') is distinct from 'object' then return 'brand is missing'; end if;
  if jsonb_typeof(p_config -> 'nav') is distinct from 'array' or jsonb_array_length(p_config -> 'nav') = 0 then return 'nav is missing'; end if;
  if jsonb_typeof(p_config -> 'home') is distinct from 'array' then return 'home sections are missing'; end if;
  if jsonb_typeof(p_config -> 'onboarding') is distinct from 'object' or jsonb_typeof(p_config -> 'onboarding' -> 'slides') is distinct from 'array'
     or jsonb_array_length(p_config -> 'onboarding' -> 'slides') > 8 then return 'intro pop-up settings are invalid'; end if;
  if p_config::text ~* '(<\s*script|javascript:|\mon[a-z]+\s*=\s*\\?["'']|<\s*iframe)' then return 'markup or script is not allowed'; end if;

  -- a Home page made in the builder: its own list of blocks, checked by its own rules
  if p_config ->> 'kind' = 'storefront' then return public.customer_app_validate_storefront(p_config); end if;

  if p_config ? 'pages' then
    if jsonb_typeof(p_config -> 'pages') <> 'object' then return 'pages must be an object'; end if;
    for k, v in select * from jsonb_each(p_config -> 'pages') loop
      if not core_of ? k then return 'unknown page ' || k; end if;
      if jsonb_typeof(v) <> 'array' then return 'page ' || k || ' must be a list of sections'; end if;
      if (select count(*) from jsonb_array_elements(v) e where e ->> 'type' = core_of ->> k) <> 1 then
        return 'page ' || k || ' must keep its built-in block exactly once'; end if;
    end loop;
  end if;

  if p_config ? 'customPages' then
    if jsonb_typeof(p_config -> 'customPages') <> 'array' or jsonb_array_length(p_config -> 'customPages') > 20 then return 'custom pages are invalid (max 20)'; end if;
    for cp in select * from jsonb_array_elements(p_config -> 'customPages') loop
      if jsonb_typeof(cp) <> 'object' or coalesce(cp ->> 'id', '') !~ '^[a-z0-9][a-z0-9-]{1,30}$' or (cp ->> 'id') = any (cp_ids) then
        return 'custom page ids must be unique'; end if;
      cp_ids := cp_ids || (cp ->> 'id');
      if jsonb_typeof(cp -> 'title') is distinct from 'string' or length(cp ->> 'title') not between 1 and 40 then return 'custom page title is invalid'; end if;
      if jsonb_typeof(cp -> 'sections') is distinct from 'array' then return 'custom page sections are missing'; end if;
    end loop;
  end if;

  -- every section of every page
  select coalesce(jsonb_agg(jsonb_build_object('page', x.page, 's', x.s)), '[]'::jsonb) into secs from (
    select 'home'::text as page, e as s from jsonb_array_elements(p_config -> 'home') e
    union all
    select p.key, e from jsonb_each(case when jsonb_typeof(p_config -> 'pages') = 'object' then p_config -> 'pages' else '{}'::jsonb end) p,
      jsonb_array_elements(p.value) e
    union all
    select 'page:' || (c ->> 'id'), e from jsonb_array_elements(coalesce(p_config -> 'customPages', '[]'::jsonb)) c, jsonb_array_elements(c -> 'sections') e
  ) x;

  if exists (select 1 from jsonb_array_elements(secs) x group by x ->> 'page' having count(*) > 60) then return 'too many sections on a page (max 60)'; end if;
  for r in select x ->> 'page' as page, x -> 's' as s from jsonb_array_elements(secs) x loop
    if jsonb_typeof(r.s) is distinct from 'object' or (r.s ->> 'type') is null
       or not ((r.s ->> 'type') = any (allowed) or (core_of ->> r.page) is not distinct from (r.s ->> 'type')) then
      return 'section type ' || coalesce(r.s ->> 'type', 'null') || ' is not allowed on ' || r.page; end if;
    if (r.s ->> 'id') is null or (r.s ->> 'id') = any (ids) then return 'section ids must be unique'; end if;
    ids := ids || (r.s ->> 'id');
    -- data bindings may only name a source; columns are checked on every query by customer_app_query
    if r.s -> 'props' ? 'data' and (jsonb_typeof(r.s -> 'props' -> 'data') <> 'object'
       or coalesce(r.s -> 'props' -> 'data' ->> 'source', '') !~ '^(local|db):[a-z0-9_]{2,40}$') then
      return 'section ' || (r.s ->> 'id') || ' has an invalid data source'; end if;
  end loop;
  return null;
end $function$;

-- 2. Publish and take back ---------------------------------------------------------------------------------------------------------------------------------
create function public.customer_app_publish(p_version uuid, p_message text default null, p_expected timestamptz default null)
returns public.customer_app_deployments language plpgsql security definer set search_path = public as $$
declare v public.customer_app_layouts; a public.customer_apps; d public.customer_app_deployments; err text;
begin
  if not public.customer_app_can('deploy') then raise exception 'Only a publisher or administrator can publish' using errcode = '42501'; end if;
  select * into v from public.customer_app_layouts where id = p_version for update;
  if not found then raise exception 'CHANGED_MEANWHILE: this draft does not exist any more'; end if;
  if v.config ->> 'kind' is distinct from 'storefront' then raise exception 'This version is published in the advanced mode'; end if;
  if v.status <> 'draft' then raise exception 'CHANGED_MEANWHILE: this version is already %', v.status; end if;
  if p_expected is not null and p_expected <> v.updated_at then raise exception 'CHANGED_MEANWHILE: somebody changed this draft'; end if;
  err := public.customer_app_validate(v.config);
  if err is not null then raise exception 'Layout is not valid: %', err; end if;
  select * into a from public.customer_apps where id = v.app_id for update;
  perform set_config('app.customer_app_workflow', 'on', true);
  update public.customer_app_layouts set status = 'superseded' where id = a.published_version_id and id <> p_version;
  update public.customer_app_layouts set status = 'published', published_by = auth.uid(), published_at = now() where id = p_version;
  update public.customer_apps set published_version_id = p_version where id = v.app_id;
  insert into public.customer_app_deployments (app_id, version_id, from_version_id, action, status, message, actor_email)
    values (v.app_id, p_version, a.published_version_id, 'deploy', 'succeeded', nullif(left(btrim(p_message), 300), ''), public.customer_app_current_email())
    returning * into d;
  perform set_config('app.customer_app_workflow', '', true);
  return d;
end $$;

create function public.customer_app_unpublish(p_app text, p_message text default null)
returns public.customer_app_deployments language plpgsql security definer set search_path = public as $$
declare a public.customer_apps; d public.customer_app_deployments;
begin
  if not public.customer_app_can('deploy') then raise exception 'Only a publisher or administrator can publish' using errcode = '42501'; end if;
  select * into a from public.customer_apps where id = p_app for update;
  if not found then raise exception 'App not found'; end if;
  if a.published_version_id is null then raise exception 'The original page is already live'; end if;
  perform set_config('app.customer_app_workflow', 'on', true);
  update public.customer_app_layouts set status = 'superseded' where id = a.published_version_id;
  update public.customer_apps set published_version_id = null where id = p_app;
  insert into public.customer_app_deployments (app_id, version_id, from_version_id, action, status, message, actor_email)
    values (p_app, null, a.published_version_id, 'rollback', 'succeeded', nullif(left(btrim(p_message), 300), ''), public.customer_app_current_email())
    returning * into d;
  perform set_config('app.customer_app_workflow', '', true);
  return d;
end $$;
revoke all on function public.customer_app_publish(uuid, text, timestamptz), public.customer_app_unpublish(text, text) from public, anon, authenticated;
grant execute on function public.customer_app_publish(uuid, text, timestamptz), public.customer_app_unpublish(text, text) to authenticated;

-- 3. Who changed a draft last ------------------------------------------------------------------------------------------------------------------------------
alter table public.customer_app_layouts add column updated_by uuid, add column updated_by_email text;

create or replace function public.customer_app_layout_before_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform pg_advisory_xact_lock(hashtext('customer_app_layouts:' || new.app_id));
  select coalesce(max(version_no), 0) + 1 into new.version_no from public.customer_app_layouts where app_id = new.app_id;
  new.status := 'draft';
  new.created_by := auth.uid();
  new.created_by_email := public.customer_app_current_email();
  new.created_at := now(); new.updated_at := now();
  new.updated_by := new.created_by; new.updated_by_email := new.created_by_email;
  new.applied_by := null; new.applied_at := null; new.reviewed_by := null; new.reviewed_at := null; new.review_note := null;
  new.published_by := null; new.published_at := null;
  return new;
end $function$;

create or replace function public.customer_app_layout_before_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(current_setting('app.customer_app_workflow', true), '') <> 'on' then
    if old.status <> 'draft' then raise exception 'only draft versions can be edited (version % is %)', old.version_no, old.status; end if;
    if new.status is distinct from old.status or new.app_id is distinct from old.app_id or new.version_no is distinct from old.version_no
       or new.created_by is distinct from old.created_by or new.published_at is distinct from old.published_at then
      raise exception 'status and audit columns are changed through the workflow functions only';
    end if;
  end if;
  new.updated_at := now();
  -- who changed the page last (always written here, never by the app)
  if new.config is distinct from old.config or new.name is distinct from old.name then
    new.updated_by := auth.uid(); new.updated_by_email := public.customer_app_current_email();
  else
    new.updated_by := old.updated_by; new.updated_by_email := old.updated_by_email;
  end if;
  return new;
end $function$;

-- 4. Pictures ----------------------------------------------------------------------------------------------------------------------------------------------
-- Is this file on a page (a draft, the live one or an earlier version that can be put back) or in a template?
-- Runs with the caller's rights (not security definer): staff read every page and template, anybody else reads none, so nobody can use it to see what an unpublished page says.
create function public.customer_app_asset_used(p_name text) returns boolean
language sql stable security invoker set search_path = public as $$
  select coalesce(length(p_name), 0) < 8
    or exists (select 1 from public.customer_app_layouts l where position(p_name in l.config::text) > 0)
    or exists (select 1 from public.customer_app_templates t where position(p_name in t.config::text) > 0)
$$;
revoke all on function public.customer_app_asset_used(text) from public, anon, authenticated;
grant execute on function public.customer_app_asset_used(text) to authenticated;
create policy "staff list customer app assets" on storage.objects for select to authenticated
  using (bucket_id = 'customer-app-assets' and public.customer_app_can('view'));
create policy "designers delete unused customer app assets" on storage.objects for delete to authenticated
  using (bucket_id = 'customer-app-assets' and public.customer_app_can('edit') and not public.customer_app_asset_used(name));

-- 5. Chosen products ---------------------------------------------------------------------------------------------------------------------------------------
create function public.shop_items(p_skus text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vis text[] := public.shop_visible_categories();   -- null = everything
begin
  perform public.shop_require_user();
  return (select coalesce(jsonb_agg(public.shop_item_json(s) order by k.n), '[]'::jsonb)
    from (select x.sku, min(x.n) n from unnest(p_skus[1:24]) with ordinality x(sku, n) group by x.sku) k
    join public.shop_sellable s on s.sku_code = k.sku and (vis is null or s.category = any (vis)));
end $$;
revoke all on function public.shop_items(text[]) from public, anon, authenticated;
grant execute on function public.shop_items(text[]) to authenticated;

-- Rolls back 20261212100000_storefront_builder.sql: the checks and triggers exactly as before, then the new functions, columns and storage rules are dropped.
-- FIRST take a page made in the builder off the app (in the builder: History > original page, or the two updates below), and publish the app version from before the builder.
-- Pages and drafts made in the builder stay in customer_app_layouts (nothing is deleted); who changed a draft last is lost.
-- Afterwards delete version 20261212100000 from supabase_migrations.schema_migrations.
do $$ begin
  perform set_config('app.customer_app_workflow', 'on', true);
  update public.customer_app_layouts l set status = 'superseded' from public.customer_apps a where a.published_version_id = l.id and l.config ->> 'kind' = 'storefront';
  update public.customer_apps a set published_version_id = null from public.customer_app_layouts l where a.published_version_id = l.id and l.config ->> 'kind' = 'storefront';
  perform set_config('app.customer_app_workflow', '', true);
end $$;

drop policy if exists "staff list customer app assets" on storage.objects;
drop policy if exists "designers delete unused customer app assets" on storage.objects;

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
  return new;
end $function$;

drop function if exists public.shop_items(text[]);
drop function if exists public.customer_app_asset_used(text);
drop function if exists public.customer_app_unpublish(text, text);
drop function if exists public.customer_app_publish(uuid, text, timestamptz);
drop function if exists public.customer_app_validate_storefront(jsonb);
alter table public.customer_app_layouts drop column if exists updated_by, drop column if exists updated_by_email;

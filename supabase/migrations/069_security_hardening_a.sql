-- ============================================================================
-- 069 — Security hardening, part A  (2026-12-12 audit, see docs/FIX_PLAN.md)
--
-- Written against the LIVE policy dump, not just earlier migrations.
-- Safe to run before any app deploy: nothing the current app relies on is
-- removed, except client-side writes that were exploitable (those move into
-- triggers here, and the matching client code is removed in the same change).
--
-- Part B (hiding private profile columns) ships AFTER the app uses
-- get_my_profile(), because AuthContext still does select('*') on profiles.
--
-- Trigger guards use current_user: PostgREST requests run as 'anon' or
-- 'authenticated'; edge functions (service key) run as 'service_role'; the SQL
-- editor and SECURITY DEFINER functions run as the owner. Only the first two
-- are restricted.
-- ============================================================================

begin;

-- ── 0. Drop leftover tables from the Icarus project ─────────────────────────
-- Any signed-in Daydream user could read/write these ("auth.uid() IS NOT NULL").
drop table if exists public.calendar_events  cascade;
drop table if exists public.calendar_sources cascade;
drop table if exists public.people           cascade;
drop table if exists public.gift_ideas       cascade;
drop table if exists public.favorite_foods   cascade;
drop table if exists public.interactions     cascade;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'sync_all_calendars'
  loop
    execute 'drop function ' || f || ' cascade';
  end loop;
end $$;


-- ── 0b. Columns the seller app writes but the live DB never got ────────────
-- Seller Settings upserts these; without them every settings save failed.
alter table public.profiles add column if not exists label_printer_name    text;
alter table public.profiles add column if not exists document_printer_name text;


-- ── 1. profiles: users can't grant themselves role / approval / Stripe ──────
create or replace function public.guard_profile_columns()
returns trigger language plpgsql set search_path = public as $$
declare
  k text;
  guarded text[] := array[
    'role', 'seller_approved_at', 'seller_approved_by', 'seller_rejected_reason',
    'stripe_account_id', 'stripe_charges_enabled', 'stripe_payouts_enabled',
    'stripe_details_submitted', 'stripe_onboarded_at',
    'designer_tier', 'designer_title', 'ad_free', 'ad_free_purchased_at',
    'google_refresh_token', 'google_access_token', 'google_token_expires_at', 'google_email'
  ];
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.role := 'customer';
    new.seller_status := null;
    new.seller_approved_at := null;
    new.seller_approved_by := null;
    new.seller_rejected_reason := null;
    new.stripe_account_id := null;
    new.stripe_charges_enabled := false;
    new.stripe_payouts_enabled := false;
    new.stripe_details_submitted := false;
    new.stripe_onboarded_at := null;
    new.designer_tier := 0;
    new.designer_title := null;
    new.ad_free := false;
    new.ad_free_purchased_at := null;
    return new;
  end if;

  foreach k in array guarded loop
    if (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      raise exception 'profiles.% can only be changed by an admin', k
        using errcode = '42501';
    end if;
  end loop;

  -- Self-service: apply (null → pending) or re-apply (rejected → pending) only.
  if new.seller_status is distinct from old.seller_status
     and not (new.seller_status = 'pending'
              and (old.seller_status is null or old.seller_status = 'rejected')) then
    raise exception 'seller_status can only be changed by an admin' using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists profiles_guard_columns on public.profiles;
create trigger profiles_guard_columns
  before insert or update on public.profiles
  for each row execute function public.guard_profile_columns();

-- Admin approval goes through this function (there is no admin UPDATE policy
-- on profiles, so the admin page's direct updates silently matched 0 rows).
create or replace function public.admin_set_seller_status(
  p_user_id uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'invalid seller status %', p_status;
  end if;
  update public.profiles set
    seller_status          = p_status,
    role                   = case when p_status = 'approved' then 'seller' else role end,
    seller_approved_at     = case when p_status = 'approved' then now() else null end,
    seller_approved_by     = case when p_status = 'approved' then auth.uid() else null end,
    seller_rejected_reason = case when p_status = 'rejected' then p_reason else null end
  where id = p_user_id;
  if not found then raise exception 'profile % not found', p_user_id; end if;
end $$;
revoke all on function public.admin_set_seller_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_seller_status(uuid, text, text) to authenticated;

-- The signed-in user's own full profile row. Part B hides private columns from
-- direct table reads; the app reads its own row through this instead.
create or replace function public.get_my_profile()
returns setof public.profiles language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid()
$$;
revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;


-- ── 2. Orders: only the Stripe webhook (service role) creates orders ────────
-- Clients could insert their own order with status 'paid' → fake verified reviews.
drop policy if exists "Authenticated users can create orders" on public.orders;

-- Admin read access (admin app pages showed only the admin's own rows)
drop policy if exists "admins_read_all_orders" on public.orders;
create policy "admins_read_all_orders" on public.orders
  for select using (public.is_admin());
drop policy if exists "admins_read_all_order_items" on public.order_items;
create policy "admins_read_all_order_items" on public.order_items
  for select using (public.is_admin());

-- Forged order history: any signed-in user could insert events on any order.
-- Events are written by SECURITY DEFINER triggers, which bypass RLS.
drop policy if exists "authenticated_insert_events" on public.order_events;


-- ── 3. Reviews: must have actually bought THIS product; sellers reply only ──
drop policy if exists "Verified buyers can create reviews" on public.reviews;
create policy "Verified buyers can create reviews" on public.reviews
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.id = reviews.order_id
        and o.user_id = auth.uid()
        and o.status in ('paid', 'fulfilled')
        and oi.product_id = reviews.product_id
    )
  );

create or replace function public.guard_review_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if auth.uid() = old.user_id then
    -- Reviewer may edit rating/body, but not re-point the review or fake a reply
    if new.user_id    is distinct from old.user_id
       or new.order_id   is distinct from old.order_id
       or new.product_id is distinct from old.product_id
       or new.seller_reply is distinct from old.seller_reply then
      raise exception 'reviewers can only edit rating and text' using errcode = '42501';
    end if;
  else
    -- Seller (via the reply policy) may only set the reply
    if (to_jsonb(new) - array['seller_reply', 'seller_replied_at', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['seller_reply', 'seller_replied_at', 'updated_at']) then
      raise exception 'sellers can only reply to reviews' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists reviews_guard_update on public.reviews;
create trigger reviews_guard_update
  before update on public.reviews
  for each row execute function public.guard_review_update();


-- ── 4. Messages: recipients may only mark as read ───────────────────────────
create or replace function public.guard_message_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated')
     and (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'messages can only be marked read' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update
  before update on public.messages
  for each row execute function public.guard_message_update();


-- ── 5. Loyalty points, hearts, votes: server-side only ──────────────────────
-- Clients inserted their own points (any amount, for any user) and bumped
-- heart/vote counts directly. Triggers now do both, one award per action.
drop policy if exists "system_insert_points" on public.loyalty_points;

create or replace function public.award_points_once(
  p_user uuid, p_amount int, p_reason text, p_ref uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.loyalty_points (user_id, amount, reason, ref_id)
  select p_user, p_amount, p_reason, p_ref
  where not exists (select 1 from public.loyalty_points
                    where user_id = p_user and reason = p_reason and ref_id = p_ref)
$$;
revoke all on function public.award_points_once(uuid, int, text, uuid) from public, anon, authenticated;

create or replace function public.on_community_heart()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.community_posts set heart_count = heart_count + 1 where id = new.post_id;
    perform public.award_points_once(new.user_id, 1, 'raindrop', new.post_id);
    return new;
  else
    update public.community_posts set heart_count = greatest(0, heart_count - 1) where id = old.post_id;
    return old;
  end if;
end $$;
drop trigger if exists community_hearts_count on public.community_hearts;
create trigger community_hearts_count
  after insert or delete on public.community_hearts
  for each row execute function public.on_community_heart();

create or replace function public.on_contest_vote()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.contest_entries set vote_count = vote_count + 1 where id = new.entry_id;
    perform public.award_points_once(new.user_id, 1, 'contest_vote', new.entry_id);
    return new;
  else
    update public.contest_entries set vote_count = greatest(0, vote_count - 1) where id = old.entry_id;
    return old;
  end if;
end $$;
drop trigger if exists contest_votes_count on public.contest_votes;
create trigger contest_votes_count
  after insert or delete on public.contest_votes
  for each row execute function public.on_contest_vote();

create or replace function public.on_contest_entry()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.award_points_once(new.user_id, 5, 'contest_entry', new.contest_id);
  return new;
end $$;
drop trigger if exists contest_entries_award on public.contest_entries;
create trigger contest_entries_award
  after insert on public.contest_entries
  for each row execute function public.on_contest_entry();

-- Post authors could set their own heart_count; counts are trigger-managed now.
create or replace function public.guard_post_counts()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.heart_count := old.heart_count;
  end if;
  return new;
end $$;
drop trigger if exists community_posts_guard_counts on public.community_posts;
create trigger community_posts_guard_counts
  before update on public.community_posts
  for each row execute function public.guard_post_counts();

-- Resync counts that drifted under the old client-side logic
update public.community_posts p
   set heart_count = (select count(*) from public.community_hearts h where h.post_id = p.id);
update public.contest_entries e
   set vote_count = (select count(*) from public.contest_votes v where v.entry_id = e.id);


-- ── 6. Artist program: no self-funded balances or free placements ───────────
create or replace function public.guard_artist_profile()
returns trigger language plpgsql set search_path = public as $$
declare k text;
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.ppc_balance_cents := 0;
    new.ppc_rate_cents    := 15;
    new.is_verified       := false;
    return new;
  end if;
  foreach k in array array['ppc_balance_cents', 'ppc_rate_cents', 'is_verified'] loop
    if (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      raise exception 'artist_profiles.% can only be changed by Daydream', k using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists artist_profiles_guard on public.artist_profiles;
create trigger artist_profiles_guard
  before insert or update on public.artist_profiles
  for each row execute function public.guard_artist_profile();

create or replace function public.guard_sponsored_placement()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending_payment';
  elsif new.status is distinct from old.status
        and not (new.status = 'cancelled' and old.status = 'pending_payment') then
    raise exception 'placement status is set by payment' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists sponsored_placements_guard on public.artist_sponsored_placements;
create trigger sponsored_placements_guard
  before insert or update on public.artist_sponsored_placements
  for each row execute function public.guard_sponsored_placement();


-- ── 7. Products: only approved sellers can go live; admin moderation ────────
-- SECURITY DEFINER so it keeps working after part B hides profile columns.
create or replace function public.is_approved_seller(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = uid and seller_status = 'approved')
$$;
revoke all on function public.is_approved_seller(uuid) from public, anon;
grant execute on function public.is_approved_seller(uuid) to authenticated;

drop policy if exists "Sellers can insert their own products" on public.products;
create policy "Sellers can insert their own products" on public.products
  for insert with check (
    auth.uid() = seller_id and (status <> 'active' or public.is_approved_seller())
  );
drop policy if exists "Sellers can update their own products" on public.products;
create policy "Sellers can update their own products" on public.products
  for update using (auth.uid() = seller_id)
  with check (
    auth.uid() = seller_id and (status <> 'active' or public.is_approved_seller())
  );

drop policy if exists "admins_read_all_products" on public.products;
create policy "admins_read_all_products" on public.products
  for select using (public.is_admin());
drop policy if exists "admins_update_products" on public.products;
create policy "admins_update_products" on public.products
  for update using (public.is_admin()) with check (public.is_admin());

-- Draft product images were public via a blanket `true` policy; the
-- "readable if product readable" policy already covers legitimate reads.
drop policy if exists "Product images public read" on public.product_images;

-- Every seller's active discount codes were publicly listable. Only the
-- seller's own page reads them (sellers_manage_codes covers that).
drop policy if exists "anyone_read_active_codes" on public.discount_codes;

commit;

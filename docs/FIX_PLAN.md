# Daydream Fix Plan — Dec 2026 audit

Full-codebase review run 2026-12-12 (builder core, customer UI/shop, Supabase backend, seller/admin/outdoor).
Work top to bottom. Check items off as they land on `main`.

> **Before any DB work:** confirm the live Supabase policies match `supabase/migrations/`.
> Reviewers found signs of drift (e.g. `products.name` is NOT NULL in migrations but the listing form omits it).

---

## Phase 0 — Crashes (done)
- [x] `apps/customer/src/App.jsx` — password-reset early return before hooks → crash when recovery link opens
- [x] `apps/customer/src/scene/Walls.jsx` — CurvedWall hooks after early return
- [ ] `scene/Items.jsx` — conditional hooks in ItemMesh / WallItemMesh / D-window branch (latent; parent guards today)

## Phase 1 — Database security
Live policy dump taken 2026-12-12. **Migration 069 (part A) written — run it in the SQL Editor, then deploy app code.**
Live-only findings: stamp_* RPCs already locked (withdrawn); seller reply policy let sellers rewrite reviews;
all 9 profiles expose ship_from_street1; Icarus tables (calendar_events, people, …) open to any user;
**migration 044 never applied** (printer columns missing → seller Settings save fails) → audit which other repo migrations are missing live.

- [x] (069) Guard trigger on profiles: role / seller approval / stripe_* / designer_* / ad_free / google_* admin-only
- [x] (069) `admin_set_seller_status` RPC + admin SellerApprovalPage uses it
- [x] (069) Drop client INSERT on orders; admin read policies on orders/order_items/products
- [x] (069) Reviews: must have bought that product; seller can only set the reply
- [x] (069) loyalty_points / order_events client inserts closed; hearts/votes/points via triggers; counts resynced
- [x] (069) Artist balance/rate/verified + placement status locked
- [x] (069) Only approved sellers can set products active; draft images + discount codes no longer public
- [x] (069) Drop Icarus tables; add missing printer columns
- [ ] (070, part B) Hide private profile columns (column grants) after app reads own row via `get_my_profile()`
- [ ] Check which other repo migrations never ran live
- [ ] `profiles` SELECT is public → exposes buyer `ship_to_*` addresses, stripe ids. Restrict to owner/admin + `public_profiles` view
- [ ] `profiles` UPDATE lets users set `role`, `seller_status`, `seller_approved_*`, `stripe_*` → guard trigger (admin only)
- [ ] products INSERT/UPDATE + create-checkout don't require `seller_status='approved'`
- [ ] `create-checkout` trusts client `shipping.amount` / `rateId` → re-fetch rate from Shippo server-side
- [ ] `stamp_order_item_label`, `stamp_order_refunded` still executable by `authenticated` (066 only revoked from public)
- [ ] Client can INSERT `orders` with status `paid` → fake "verified buyer" reviews. Drop policy; review check must match product
- [ ] Any seller can refund/cancel a whole multi-seller order (refund-order, `seller_cancel_order`)
- [ ] `loyalty_points` / `order_events` insert `with check (true)` → move hearts/points to RPC
- [ ] Artist PPC: top-up webhook not idempotent; artists can edit own balance/rate; click endpoint unauthenticated
- [ ] `tripo-webhook` unauthenticated + SSRF via body URL
- [ ] `send-welcome` callable for any user id (email bombing)
- [ ] create-shipping-label: no concurrency claim, allows refunded/cancelled orders, seller-controlled parcel size
- [ ] stripe-webhook: partial orders unrecoverable on retry, `listUsers` first page only, no transfer idempotency keys
- [ ] Guest-order access by JWT email — confirm "Confirm email" is ON in Supabase Auth
- [ ] Smaller: unescaped names in emails, message UPDATE no WITH CHECK, open redirect via successUrl, CORS `*`, seller app missing security headers, rate limiter trusts first X-Forwarded-For hop
- [ ] Fresh-deploy breakage: `007` uses `create policy if not exists`; `066/067` reference tables not in migrations

## Phase 2 — Money & orders shown wrong (in progress)
- [x] order_items read as `quantity/unit_price` but webhook writes `qty/unit_price_cents` → `packages/shared/orderItems.js` normalizer, applied to customer OrderHistory + seller Dashboard/Earnings/Orders/Products/ShippingHistory
- [x] Buyers couldn't leave reviews (`product_id` not selected; errors swallowed)
- [x] Seller "Needs attention" list ignored order status (non-inner embed)
- [x] Seller earnings excluded `fulfilled` orders
- [x] Outdoor checkout always charged first size; home page prices ÷100
- [x] Outdoor checkout double-click → duplicate Stripe sessions
- [x] Customer checkout double-click (useCheckout `finally`)
- [x] Community cart prices from static catalogue only → now uses live catalogue; unpriceable lines block Pay instead of vanishing
- [x] Community checkout success clears the *builder* cart → returns to `/community`, clears only community cart
- [x] "Buy this room" adds qty 1 per item regardless of room quantity
- [x] CheckoutModal: stale shipping quote applied after address edit
- [ ] ProductModal crashes on products without swatches/sizes; indices carry over between products
- [ ] HubPage queries `active` instead of `is_active`
- [ ] Admin app: no `is_admin()` RLS → approve/deactivate/alerts are silent no-ops; dashboards show only admin's rows
- [ ] Admin dashboard/Orders use statuses `shipped`/`delivered` that orders can't have
- [ ] Admin "Delete account" calls missing RPC `admin_delete_user`
- [ ] Seller bundle shipping can't propagate labels (045 guard trigger) + postage counted N times
- [ ] Seller bulk labels buy postage for refunded/cancelled orders
- [ ] Editing an ordered product duplicates sizes/swatches every save
- [ ] Seller review replies silently dropped (RLS)
- [ ] Deleting an active product does nothing
- [ ] Seller handlers swallow errors (apply-to-sell, cancel, escalate, notes, tracking); date filter off by timezone
- [ ] ContactPage shows "sent" on failure; AccountModal ignores errors
- [ ] Music play stats count paused time

## Phase 3 — Builder: rooms & doors
- [ ] One `switchToRoom()` helper — door navigation doesn't swap `internalWalls`, `doorOpenings`, textures (room A's walls leak into B)
- [ ] Reseed `nextRoomIdRef` / `nextItemIdRef` from **all** rooms after every load/switch (id collisions)
- [ ] Undo: per room, include items/walls/openings/curves; skip when typing in inputs (global + floor plan)
- [ ] Remove duplicate Delete handler in BuilderApp (bypasses linked-door confirm)
- [ ] **Door redesign:** link opening ↔ door item via `item.openingKey`; keep in sync on move/delete in 3D; nudge validates target; swing/style keys move with door
- [ ] `ensureItem` setTimeout uses stale items → resizes wrong door
- [ ] Persist floorTexture/wallTexture/wallFinish/roomType/activeFloorLevel/overrides in localStorage
- [ ] Curved walls / pen paths / per-tile paint: per room + in cloud saves
- [ ] "Add floor" empty/full copy modes don't apply
- [ ] Stair move updates return stair inside a state updater (double move)
- [ ] Export/import drops walls/openings
- [ ] Floor plan: Space/Backspace/Ctrl+Z hijacked inside text inputs
- [ ] GLB materials mutated in shared cache (models wash out); wall/floor geometry GPU leak; drag missing `pointercancel`

## Phase 4 — Testing & guard rails
- [ ] Vitest for pure logic (door/room state, geometry, cart/price math)
- [ ] Playwright e2e for builder flows (place door → walk through → undo → reload)
- [ ] SQL RLS tests (act as buyer/seller, attempt each Phase 1 attack)
- [ ] CI: lint with `react-hooks/rules-of-hooks` as error; `npm audit fix` (cross-spawn, ws, fflate)

## Phase 5 — Resume customer-facing feature work

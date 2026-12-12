-- 067: Fix mutable search_path on 14 functions + add 39 missing FK indexes
--
-- search_path: without pinning, a malicious schema could shadow public tables
-- inside SECURITY DEFINER functions. Pinning to 'public' prevents that.
--
-- indexes: every foreign key column should have an index so JOINs and
-- cascading deletes don't trigger sequential scans under load.

-- ── Pin search_path ──────────────────────────────────────────────────────
ALTER FUNCTION public.bump_raindrop_count() SET search_path = public;
ALTER FUNCTION public.bump_track_play_counts() SET search_path = public;
ALTER FUNCTION public.get_product_analytics(uuid, integer) SET search_path = public;
ALTER FUNCTION public.guard_artist_track_columns() SET search_path = public;
ALTER FUNCTION public.guard_order_item_shipping_columns() SET search_path = public;
ALTER FUNCTION public.order_has_seller(uuid, uuid) SET search_path = public;
ALTER FUNCTION public.scene_curation_touch() SET search_path = public;
ALTER FUNCTION public.seller_cancel_order(uuid, text) SET search_path = public;
ALTER FUNCTION public.stamp_order_refunded(uuid, integer, text, text) SET search_path = public;
ALTER FUNCTION public.sync_all_calendars() SET search_path = public;
ALTER FUNCTION public.touch_artist_profile_updated_at() SET search_path = public;
ALTER FUNCTION public.touch_landing_config_updated_at() SET search_path = public;
ALTER FUNCTION public.touch_music_playlist_updated_at() SET search_path = public;
ALTER FUNCTION public.touch_updated_at() SET search_path = public;

-- ── Missing FK indexes ───────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_admin_users_granted_by ON public.admin_users(granted_by);
CREATE INDEX IF NOT EXISTS idx_artist_commissions_room_post ON public.artist_designer_commissions(room_post_id);
CREATE INDEX IF NOT EXISTS idx_artist_commissions_track ON public.artist_designer_commissions(track_id);
CREATE INDEX IF NOT EXISTS idx_artist_ppc_clicks_user ON public.artist_ppc_clicks(user_id);
CREATE INDEX IF NOT EXISTS idx_artist_placements_artist ON public.artist_sponsored_placements(artist_id);
CREATE INDEX IF NOT EXISTS idx_artist_placements_track ON public.artist_sponsored_placements(track_id);
CREATE INDEX IF NOT EXISTS idx_artist_subscriptions_artist ON public.artist_subscriptions(artist_id);
CREATE INDEX IF NOT EXISTS idx_community_posts_room ON public.community_posts(room_id);
CREATE INDEX IF NOT EXISTS idx_community_posts_user ON public.community_posts(user_id);
CREATE INDEX IF NOT EXISTS idx_contest_entries_contest ON public.contest_entries(contest_id);
CREATE INDEX IF NOT EXISTS idx_contest_entries_post ON public.contest_entries(post_id);
CREATE INDEX IF NOT EXISTS idx_contest_entries_user ON public.contest_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_contests_sponsor ON public.contests(sponsor_id);
CREATE INDEX IF NOT EXISTS idx_feedback_user ON public.feedback(user_id);
CREATE INDEX IF NOT EXISTS idx_gift_ideas_created_by ON public.gift_ideas(created_by);
CREATE INDEX IF NOT EXISTS idx_interactions_logged_by ON public.interactions(logged_by);
CREATE INDEX IF NOT EXISTS idx_landing_overrides_post ON public.landing_room_overrides(source_post_id);
CREATE INDEX IF NOT EXISTS idx_landing_overrides_room ON public.landing_room_overrides(source_room_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_points_user ON public.loyalty_points(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_from_user ON public.messages(from_user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_product ON public.notifications(related_product_id);
CREATE INDEX IF NOT EXISTS idx_notifications_seller ON public.notifications(related_seller_id);
CREATE INDEX IF NOT EXISTS idx_order_events_actor ON public.order_events(actor_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON public.order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_order_items_size ON public.order_items(size_id);
CREATE INDEX IF NOT EXISTS idx_order_items_swatch ON public.order_items(swatch_id);
CREATE INDEX IF NOT EXISTS idx_orders_escalated_by ON public.orders(escalated_by);
CREATE INDEX IF NOT EXISTS idx_pending_checkouts_buyer ON public.pending_checkouts(buyer_user_id);
CREATE INDEX IF NOT EXISTS idx_people_created_by ON public.people(created_by);
CREATE INDEX IF NOT EXISTS idx_people_profile ON public.people(profile_id);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON public.product_images(product_id);
CREATE INDEX IF NOT EXISTS idx_product_interactions_user ON public.product_interactions(user_id);
CREATE INDEX IF NOT EXISTS idx_product_reports_reporter ON public.product_reports(reporter_id);
CREATE INDEX IF NOT EXISTS idx_product_reports_reviewer ON public.product_reports(reviewed_by);
CREATE INDEX IF NOT EXISTS idx_product_tags_product ON public.product_tags(product_id);
CREATE INDEX IF NOT EXISTS idx_promoted_listings_product ON public.promoted_listings(product_id);
CREATE INDEX IF NOT EXISTS idx_promoted_listings_seller ON public.promoted_listings(seller_id);
CREATE INDEX IF NOT EXISTS idx_scene_curation_updated_by ON public.scene_curation(updated_by);
CREATE INDEX IF NOT EXISTS idx_wishlist_lists_user ON public.wishlist_lists(user_id);

-- 066: Lock down SECURITY DEFINER functions
--
-- 18 functions were callable by anonymous (not-signed-in) users via the
-- REST API. Several were dangerous: stamp_order_refunded could mark any
-- order as refunded, set_stripe_account_status could flip payment flags.
--
-- After this migration:
--   anon:          only get_waitlist_count (harmless public counter)
--   authenticated: seller/user functions (cancel, escalate, raindrop, etc.)
--   service_role:  everything (edge functions use this for stamp_*, log_*, etc.)
--   triggers:      run as the function owner, unaffected by REVOKE

-- Revoke from public pseudo-role (anon + authenticated inherit from it)
REVOKE EXECUTE ON FUNCTION public.stamp_order_refunded(uuid, integer, text, text) FROM public;
REVOKE EXECUTE ON FUNCTION public.set_stripe_account_status(boolean, boolean, boolean) FROM public;
REVOKE EXECUTE ON FUNCTION public.stamp_stripe_account_id(text) FROM public;
REVOKE EXECUTE ON FUNCTION public.stamp_order_item_label(uuid, text, text, text, integer, text, text) FROM public;
REVOKE EXECUTE ON FUNCTION public.log_fulfillment_change() FROM public;
REVOKE EXECUTE ON FUNCTION public.log_order_created() FROM public;
REVOKE EXECUTE ON FUNCTION public.log_order_status_change() FROM public;
REVOKE EXECUTE ON FUNCTION public.notify_matching_buyers() FROM public;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM public;
REVOKE EXECUTE ON FUNCTION public.sync_all_calendars() FROM public;
REVOKE EXECUTE ON FUNCTION public.give_raindrop(uuid) FROM public;
REVOKE EXECUTE ON FUNCTION public.is_admin(uuid) FROM public;
REVOKE EXECUTE ON FUNCTION public.get_loyalty_balance(uuid) FROM public;
REVOKE EXECUTE ON FUNCTION public.order_has_seller(uuid, uuid) FROM public;
REVOKE EXECUTE ON FUNCTION public.seller_cancel_order(uuid, text) FROM public;
REVOKE EXECUTE ON FUNCTION public.seller_escalate_order(uuid, text) FROM public;
REVOKE EXECUTE ON FUNCTION public.seller_clear_escalation(uuid) FROM public;

-- Re-grant to authenticated where needed
GRANT EXECUTE ON FUNCTION public.seller_cancel_order(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.seller_escalate_order(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.seller_clear_escalation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.give_raindrop(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_loyalty_balance(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.order_has_seller(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_all_calendars() TO authenticated;

-- 065: Buyer shopping preference — explicit, user-controlled
-- The buyer picks this themselves in a one-time preference picker.
-- Values: 'shipping' | 'price' | 'rating' | 'local' | 'everything' | null
-- NULL = no preference set yet (show the picker).
-- They can change or clear it anytime from the shop panel.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS shop_preference text;

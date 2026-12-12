-- 068: Seller approval workflow
-- Adds a gate so sellers need admin approval before they can list products.
-- seller_status: NULL (not applied) | 'pending' | 'approved' | 'rejected'

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS seller_status text,
  ADD COLUMN IF NOT EXISTS seller_applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS seller_rejected_reason text,
  ADD COLUMN IF NOT EXISTS seller_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS seller_approved_by uuid REFERENCES auth.users(id);

-- Mark existing sellers as approved so nothing breaks
UPDATE public.profiles SET seller_status = 'approved', seller_approved_at = now()
WHERE role = 'seller' AND seller_status IS NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_seller_status ON public.profiles(seller_status) WHERE seller_status IS NOT NULL;

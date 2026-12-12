-- 064: Buyer shipping address on profile
--
-- Lets buyers save a default shipping address so checkout can autofill and
-- the marketplace can show estimated shipping costs per product without
-- asking for an address every time.

alter table public.profiles
  add column if not exists ship_to_name        text,
  add column if not exists ship_to_street1     text,
  add column if not exists ship_to_street2     text,
  add column if not exists ship_to_city        text,
  add column if not exists ship_to_state       text,
  add column if not exists ship_to_zip         text,
  add column if not exists ship_to_country     text default 'US';

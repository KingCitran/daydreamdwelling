// Supabase Edge Function — quotes shipping rates for a cart + destination
// before the buyer hits Stripe Checkout.
//
// v1 returns ONE rate (cheapest USPS) for a single-seller cart. Multi-seller
// carts: this function picks the seller of the first item — should be
// extended to one rate-per-seller when multi-seller carts become common.
//
// The "from address" is the seller's ship-from from their profile. If the
// seller hasn't set one yet we error clearly so the buyer/cart sees a real
// message instead of a silent shipping=0.
//
// Deploy: supabase functions deploy get-shipping-rates
// Env vars: SHIPPO_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'npm:@supabase/supabase-js@2'
import { checkRateLimit, clientIp, rateLimitResponse } from '../_shared/rateLimit.ts'

const SHIPPO_API = 'https://api.goshippo.com'

const corsHeaders = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface CartItem { typeKey: string; sellerId?: string | null; qty: number; unitPrice: number; label?: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // Rate limit: 10 shipping rate quotes per minute per IP
  const { allowed } = checkRateLimit(clientIp(req), 10, 60_000)
  if (!allowed) return rateLimitResponse(corsHeaders)

  try {
    // AUTH GATE — without this, anyone on the internet can spam Shippo rate
    // quotes (each call costs us in live mode) and bulk-probe seller ship-from
    // zips by diffing rates. We require a Bearer token (signed-in user JWT
    // OR the anon key auto-sent by supabase.functions.invoke); guest
    // checkout still works because supabase-js always sends an anon JWT.
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.toLowerCase().startsWith('bearer ') || authHeader.length < 20) {
      return json({ error: 'Missing or malformed auth' }, 401)
    }

    // RATE LIMIT — cap quotes per identifier in a rolling 60-minute window.
    // Identifier: prefer user_id from the JWT (most accurate); fall back to
    // a salted SHA-256 hash of the client IP for anonymous traffic. Raw IPs
    // are not stored.
    const RATE_LIMIT_PER_HOUR = 30
    const callerClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: callerUser } = await callerClient.auth.getUser()
    const callerUserId: string | null = callerUser?.user?.id ?? null
    const rawIp = req.headers.get('x-real-ip')
      ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      ?? null
    const ipHash = !callerUserId && rawIp ? await hashIp(rawIp) : null
    if (!callerUserId && !ipHash) {
      // No identifier at all — can't rate-limit safely. Refuse.
      return json({ error: 'Unable to identify caller for rate limiting' }, 400)
    }

    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    let countQuery = adminClient
      .from('rate_quote_log')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', cutoff)
    countQuery = callerUserId
      ? countQuery.eq('user_id', callerUserId)
      : countQuery.eq('ip_hash', ipHash!)
    const { count: recentCount } = await countQuery
    if ((recentCount ?? 0) >= RATE_LIMIT_PER_HOUR) {
      return json({ error: 'Too many rate quotes in the last hour — please try again later.' }, 429)
    }

    const { items, address } = await req.json() as { items: CartItem[]; address: Record<string, string> }
    if (!items?.length) return json({ error: 'No items in cart' }, 400)
    if (!address?.line1 || !address?.city || !address?.postal_code) {
      return json({ error: 'Address is missing required fields (line1, city, postal_code)' }, 400)
    }

    // ────────────────────────────────────────────────────────────────
    // RESOLVE SELLERS — each cart item may have a sellerId from the
    // frontend, or we need to look it up from products by type_key.
    // ────────────────────────────────────────────────────────────────
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

    // Look up product rows for both UUID and type_key items in one pass
    const allTypeKeys = [...new Set(items.map(i => i.typeKey).filter(Boolean))]
    const uuidKeys   = allTypeKeys.filter(k => UUID_RE.test(k))
    const stringKeys = allTypeKeys.filter(k => !UUID_RE.test(k))

    interface ProductRow { id: string; seller_id: string; type_key: string; weight_oz: number; length_in: number; width_in: number; height_in: number }
    const productsByKey = new Map<string, ProductRow>()
    if (uuidKeys.length) {
      const { data } = await adminClient.from('products').select('id, seller_id, type_key, weight_oz, length_in, width_in, height_in').in('id', uuidKeys)
      for (const p of (data ?? []) as ProductRow[]) productsByKey.set(p.id, p)
    }
    if (stringKeys.length) {
      const { data } = await adminClient.from('products').select('id, seller_id, type_key, weight_oz, length_in, width_in, height_in').in('type_key', stringKeys).eq('is_active', true)
      for (const p of (data ?? []) as ProductRow[]) productsByKey.set(p.type_key, p)
    }

    // Attach resolved sellerId to each item
    const resolved = items.map(item => ({
      ...item,
      sellerId: item.sellerId || productsByKey.get(item.typeKey)?.seller_id || null,
      _prod: productsByKey.get(item.typeKey) ?? null,
    }))

    // Group items by seller
    const sellerGroups = new Map<string, typeof resolved>()
    for (const item of resolved) {
      if (!item.sellerId) continue
      const group = sellerGroups.get(item.sellerId) ?? []
      group.push(item)
      sellerGroups.set(item.sellerId, group)
    }
    if (sellerGroups.size === 0) {
      return json({ error: 'No seller on cart items — cannot quote shipping' }, 400)
    }

    // Load all seller profiles at once
    const sellerIds = [...sellerGroups.keys()]
    const { data: sellerProfiles } = await adminClient
      .from('profiles')
      .select('id, ship_from_name, ship_from_company, ship_from_street1, ship_from_street2, ship_from_city, ship_from_state, ship_from_zip, ship_from_country, ship_from_phone, ship_from_email, display_name, store_name')
      .in('id', sellerIds)
    const sellersById = new Map((sellerProfiles ?? []).map(s => [s.id, s]))

    const addr_to = {
      name:    address.name || 'Recipient',
      street1: address.line1,
      street2: address.line2 || '',
      city:    address.city,
      state:   address.state || '',
      zip:     address.postal_code,
      country: normalizeCountry(address.country) || 'US',
      phone:   address.phone || '',
      email:   address.email || '',
    }

    // ────────────────────────────────────────────────────────────────
    // QUOTE SHIPPING PER SELLER — one Shippo call per origin address.
    // Each seller ships from their own location so the buyer sees
    // the real cost of a multi-seller cart.
    // ────────────────────────────────────────────────────────────────
    const shippoToken = Deno.env.get('SHIPPO_API_KEY')
    const perSeller: { sellerId: string; storeName: string; rateId: string; amount: string; currency: string; carrier: string; service: string; estimatedDays: number | null }[] = []

    for (const [sId, groupItems] of sellerGroups) {
      const seller = sellersById.get(sId)
      if (!seller) continue
      if (!seller.ship_from_street1 || !seller.ship_from_city || !seller.ship_from_zip) {
        return json({ error: `${seller.store_name || seller.display_name || 'A seller'} hasn't set up their shipping address yet` }, 400)
      }

      const addr_from = {
        name:    seller.ship_from_name || seller.display_name || 'Seller',
        company: seller.ship_from_company || '',
        street1: seller.ship_from_street1,
        street2: seller.ship_from_street2 || '',
        city:    seller.ship_from_city,
        state:   seller.ship_from_state || '',
        zip:     seller.ship_from_zip,
        country: normalizeCountry(seller.ship_from_country) || 'US',
        phone:   seller.ship_from_phone || '',
        email:   seller.ship_from_email || '',
      }

      // Build parcel for this seller's items
      let wt = 0, ml = 0, mw = 0, mh = 0
      for (const item of groupItems) {
        const p = item._prod
        wt += (p?.weight_oz ?? 16) * Math.max(1, item.qty)
        ml = Math.max(ml, p?.length_in ?? 12)
        mw = Math.max(mw, p?.width_in  ?? 9)
        mh = Math.max(mh, p?.height_in ?? 3)
      }
      const parcel = {
        length: String(ml || 12), width: String(mw || 9), height: String(mh || 3),
        distance_unit: 'in',
        weight: String(Math.max(wt || 16, 1)),
        mass_unit: 'oz',
      }

      const res = await fetch(`${SHIPPO_API}/shipments/`, {
        method: 'POST',
        headers: {
          'Authorization': `ShippoToken ${shippoToken}`,
          'Content-Type':  'application/json',
        },
        body: JSON.stringify({ address_from: addr_from, address_to: addr_to, parcels: [parcel], async: false }),
      })
      if (!res.ok) {
        const errText = await res.text()
        return json({ error: `Shippo error for ${seller.store_name || 'seller'}: ${errText.slice(0, 200)}` }, 500)
      }
      const shipment = await res.json()
      const rates = shipment.rates || []
      if (!rates.length) {
        return json({ error: `No shipping rates available from ${seller.store_name || seller.display_name || 'a seller'} to your address` }, 500)
      }

      const numericAmount = (r: { amount: string }) => parseFloat(r.amount)
      const uspsRates = rates.filter((r: { provider: string }) => r.provider === 'USPS')
      const pool = uspsRates.length ? uspsRates : rates
      const cheapest = pool.reduce((a: { amount: string }, b: { amount: string }) =>
        numericAmount(a) <= numericAmount(b) ? a : b
      ) as { object_id: string; amount: string; currency: string; provider: string; servicelevel?: { name?: string; token?: string }; estimated_days?: number }

      perSeller.push({
        sellerId:      sId,
        storeName:     seller.store_name || seller.display_name || 'Seller',
        rateId:        cheapest.object_id,
        amount:        cheapest.amount,
        currency:      cheapest.currency,
        carrier:       cheapest.provider,
        service:       cheapest.servicelevel?.name || cheapest.servicelevel?.token || '',
        estimatedDays: cheapest.estimated_days ?? null,
      })
    }

    // Combined total
    const totalAmount = perSeller.reduce((s, r) => s + parseFloat(r.amount), 0).toFixed(2)

    // Log rate quote (fire-and-forget)
    adminClient.from('rate_quote_log').insert({
      user_id: callerUserId,
      ip_hash: ipHash,
    }).then(({ error: logErr }) => {
      if (logErr) console.warn('[get-shipping-rates] rate-limit log insert failed:', logErr.message)
    })

    // Return per-seller breakdown + backward-compat top-level fields
    // (for single-seller carts the top-level fields match the only seller)
    const first = perSeller[0]
    return json({
      // Per-seller breakdown (always present)
      sellers:    perSeller,
      totalAmount,
      currency:   first?.currency ?? 'usd',
      // Backward-compatible flat fields (use first seller for single-seller carts)
      rateId:        perSeller.length === 1 ? first.rateId : null,
      amount:        totalAmount,
      carrier:       perSeller.length === 1 ? first.carrier : 'Multiple',
      service:       perSeller.length === 1 ? first.service : `${perSeller.length} shipments`,
      estimatedDays: perSeller.length === 1 ? first.estimatedDays : Math.max(...perSeller.map(r => r.estimatedDays ?? 0)) || null,
    })
  } catch (err) {
    console.error('[get-shipping-rates]', err)
    return json({ error: (err as Error).message }, 500)
  }
})

// Salted SHA-256 of the client IP — we never store raw IPs. Salt is
// configurable via IP_HASH_SALT env var; default is a non-empty constant
// so a rotation is opt-in. Hash strength doesn't matter much for rate
// limiting; we just need stable per-IP grouping without retaining PII.
async function hashIp(ip: string): Promise<string> {
  const salt = Deno.env.get('IP_HASH_SALT') ?? 'dd_rate_limit_v1'
  const data = new TextEncoder().encode(`${salt}:${ip}`)
  const buf  = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

function normalizeCountry(c: string | null | undefined): string {
  if (!c) return ''
  const upper = c.trim().toUpperCase()
  const map: Record<string, string> = {
    'USA': 'US', 'UNITED STATES': 'US', 'UNITED STATES OF AMERICA': 'US',
    'CAN': 'CA', 'CANADA': 'CA',
    'GBR': 'GB', 'UNITED KINGDOM': 'GB', 'UK': 'GB',
    'AUS': 'AU', 'AUSTRALIA': 'AU',
    'MEX': 'MX', 'MEXICO': 'MX',
  }
  return map[upper] || (upper.length === 2 ? upper : '')
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

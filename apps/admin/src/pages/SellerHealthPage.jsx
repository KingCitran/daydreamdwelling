import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import InlineAlert from '../ui/InlineAlert'

export default function SellerHealthPage() {
  const t = useTheme()
  const [sellers, setSellers] = useState([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(null)

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)

    // Get all approved sellers
    const { data: sellerData } = await supabase
      .from('profiles')
      .select('id, display_name, store_name, bio, ship_from_city, ship_from_state, ship_from_zip, social_instagram, social_website, social_tiktok, social_pinterest, stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_onboarded_at, seller_status, seller_approved_at, created_at')
      .eq('seller_status', 'approved')
      .order('seller_approved_at', { ascending: false })

    // Get product counts per seller
    const sellerIds = (sellerData ?? []).map(s => s.id)
    const { data: prodData } = await supabase
      .from('products')
      .select('seller_id, is_active')
      .in('seller_id', sellerIds)
      .is('deleted_at', null)

    const prodMap = {}
    for (const p of (prodData ?? [])) {
      if (!prodMap[p.seller_id]) prodMap[p.seller_id] = { active: 0, inactive: 0 }
      if (p.is_active) prodMap[p.seller_id].active++
      else prodMap[p.seller_id].inactive++
    }

    // Get order item counts per seller
    const { data: itemData } = await supabase
      .from('order_items')
      .select('seller_id')
      .in('seller_id', sellerIds)

    const orderMap = {}
    for (const i of (itemData ?? [])) {
      orderMap[i.seller_id] = (orderMap[i.seller_id] || 0) + 1
    }

    // Build health report
    const report = (sellerData ?? []).map(s => {
      const prods = prodMap[s.id] || { active: 0, inactive: 0 }
      const totalProducts = prods.active + prods.inactive
      const sales = orderMap[s.id] || 0
      const issues = []

      if (!s.store_name) issues.push({ severity: 'warn', label: 'No store name' })
      if (!s.bio) issues.push({ severity: 'info', label: 'No bio' })
      if (!s.ship_from_city) issues.push({ severity: 'warn', label: 'No shipping address' })
      if (!s.ship_from_zip) issues.push({ severity: 'warn', label: 'No zip code' })
      if (!s.stripe_account_id) issues.push({ severity: 'critical', label: 'Stripe not connected' })
      else if (!s.stripe_charges_enabled) issues.push({ severity: 'critical', label: 'Stripe charges disabled' })
      else if (!s.stripe_payouts_enabled) issues.push({ severity: 'warn', label: 'Stripe payouts disabled' })
      if (totalProducts === 0) issues.push({ severity: 'critical', label: 'No products listed' })
      else if (prods.active === 0) issues.push({ severity: 'warn', label: 'All products inactive' })
      if (!s.social_instagram && !s.social_website && !s.social_tiktok && !s.social_pinterest) {
        issues.push({ severity: 'info', label: 'No socials linked' })
      }

      const score = issues.reduce((s, i) => s - (i.severity === 'critical' ? 30 : i.severity === 'warn' ? 15 : 5), 100)

      return { ...s, products: prods, totalProducts, sales, issues, score: Math.max(0, score) }
    }).sort((a, b) => a.score - b.score) // worst health first

    setSellers(report)
    setLoading(false)
  }

  const s = styles(t)

  const criticalCount = sellers.filter(x => x.issues.some(i => i.severity === 'critical')).length
  const healthyCount = sellers.filter(x => x.score >= 70).length

  return (
    <div>
      <h1 style={s.title}>Seller Health</h1>

      {!loading && (
        <div style={{ display: 'flex', gap: 14, marginBottom: 24 }}>
          <div style={{ ...s.summaryCard, borderColor: '#c0404030' }}>
            <div style={{ fontSize: 24, fontWeight: 700, color: '#c04040' }}>{criticalCount}</div>
            <div style={{ fontSize: 11, color: t.textSoft }}>Need attention</div>
          </div>
          <div style={{ ...s.summaryCard, borderColor: '#2a9a6a30' }}>
            <div style={{ fontSize: 24, fontWeight: 700, color: '#2a9a6a' }}>{healthyCount}</div>
            <div style={{ fontSize: 11, color: t.textSoft }}>Healthy</div>
          </div>
          <div style={s.summaryCard}>
            <div style={{ fontSize: 24, fontWeight: 700, color: t.text }}>{sellers.length}</div>
            <div style={{ fontSize: 11, color: t.textSoft }}>Total sellers</div>
          </div>
        </div>
      )}

      {loading && <p style={s.muted}>Loading...</p>}

      {sellers.map(seller => {
        const isOpen = expanded === seller.id
        const scoreColor = seller.score >= 70 ? '#2a9a6a' : seller.score >= 40 ? '#c8b840' : '#c04040'

        return (
          <div key={seller.id} style={s.card}>
            <div style={s.row} onClick={() => setExpanded(isOpen ? null : seller.id)}>
              <div style={{ ...s.scoreCircle, borderColor: scoreColor }}>
                <span style={{ color: scoreColor, fontSize: 14, fontWeight: 700 }}>{seller.score}</span>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={s.sellerName}>{seller.store_name || seller.display_name || 'Unnamed'}</div>
                <div style={s.sellerSub}>
                  {seller.ship_from_city && `${seller.ship_from_city}, ${seller.ship_from_state}`}
                  {seller.ship_from_city && ' · '}
                  {seller.totalProducts} products · {seller.sales} sales
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', flexShrink: 0, maxWidth: 300, justifyContent: 'flex-end' }}>
                {seller.issues.slice(0, 3).map((iss, i) => (
                  <span key={i} style={{
                    ...s.issueBadge,
                    background: iss.severity === 'critical' ? '#c0404018' : iss.severity === 'warn' ? '#c8b84018' : `${t.accent}10`,
                    color: iss.severity === 'critical' ? '#c04040' : iss.severity === 'warn' ? '#c8b840' : t.textSoft,
                  }}>{iss.label}</span>
                ))}
                {seller.issues.length > 3 && <span style={{ ...s.issueBadge, background: t.bg, color: t.textSoft }}>+{seller.issues.length - 3}</span>}
              </div>
              <span style={{ fontSize: 11, color: t.textSoft, marginLeft: 8 }}>{isOpen ? '▲' : '▼'}</span>
            </div>

            {isOpen && (
              <div style={s.detail}>
                <div style={s.detailGrid}>
                  <D t={t} label="Display name" value={seller.display_name} />
                  <D t={t} label="Store name" value={seller.store_name} warn={!seller.store_name} />
                  <D t={t} label="Bio" value={seller.bio ? `${seller.bio.slice(0, 80)}${seller.bio.length > 80 ? '...' : ''}` : null} warn={!seller.bio} />
                  <D t={t} label="Location" value={seller.ship_from_city ? `${seller.ship_from_city}, ${seller.ship_from_state} ${seller.ship_from_zip}` : null} warn={!seller.ship_from_city} />
                  <D t={t} label="Active products" value={seller.products.active} warn={seller.products.active === 0} />
                  <D t={t} label="Inactive products" value={seller.products.inactive || null} />
                  <D t={t} label="Total sales" value={seller.sales} />
                  <D t={t} label="Stripe" value={seller.stripe_charges_enabled ? 'Connected' : seller.stripe_account_id ? 'Incomplete' : 'Not connected'} warn={!seller.stripe_charges_enabled} />
                  <D t={t} label="Approved" value={seller.seller_approved_at ? new Date(seller.seller_approved_at).toLocaleDateString() : '—'} />
                </div>

                <InlineAlert
                  recipientId={seller.id}
                  recipientName={seller.store_name || seller.display_name || 'seller'}
                  defaultCategory="seller"
                  defaultTitle={seller.issues.length > 0 ? `Action needed: ${seller.issues[0].label}` : ''}
                />

                <div style={{ fontSize: 11, fontWeight: 700, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', margin: '12px 0 8px' }}>All issues</div>
                {seller.issues.length === 0 && <p style={{ fontSize: 13, color: '#2a9a6a' }}>No issues found</p>}
                {seller.issues.map((iss, i) => (
                  <div key={i} style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', marginBottom: 4, borderRadius: 6,
                    background: iss.severity === 'critical' ? '#c0404010' : iss.severity === 'warn' ? '#c8b84010' : `${t.accent}05`,
                  }}>
                    <span style={{
                      width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                      background: iss.severity === 'critical' ? '#c04040' : iss.severity === 'warn' ? '#c8b840' : t.textSoft,
                    }} />
                    <span style={{ fontSize: 12, color: t.text }}>{iss.label}</span>
                    <span style={{ fontSize: 10, color: t.textSoft, marginLeft: 'auto' }}>{iss.severity}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function D({ t, label, value, warn }) {
  if (value == null && !warn) return null
  return (
    <div>
      <div style={{ fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: warn ? '#c04040' : t.text }}>{value ?? 'Not set'}</div>
    </div>
  )
}

function styles(t) {
  return {
    title:       { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 20 },
    muted:       { fontSize: 13, color: t.textSoft },
    summaryCard: { padding: '16px 24px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, textAlign: 'center', minWidth: 120 },

    card:        { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, marginBottom: 8, overflow: 'hidden' },
    row:         { display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', cursor: 'pointer' },
    scoreCircle: { width: 44, height: 44, borderRadius: '50%', border: '2px solid', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    sellerName:  { fontSize: 14, fontWeight: 600, color: t.text },
    sellerSub:   { fontSize: 12, color: t.textSoft, marginTop: 2 },
    issueBadge:  { display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 600, whiteSpace: 'nowrap' },

    detail:      { padding: '16px 18px 18px', borderTop: `1px solid ${t.surfaceBorder}` },
    detailGrid:  { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px 20px' },
  }
}

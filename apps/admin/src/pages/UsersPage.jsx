import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import InlineAlert from '../ui/InlineAlert'

const FILTERS = ['all', 'sellers', 'buyers']

function shortDate(ts) {
  if (!ts) return '—'
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function UsersPage() {
  const t = useTheme()
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(null)
  const [orderCounts, setOrderCounts] = useState({})
  const [productCounts, setProductCounts] = useState({})

  useEffect(() => { load() }, [filter])

  async function load() {
    setLoading(true)
    let q = supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300)

    if (filter === 'sellers') q = q.eq('role', 'seller')
    if (filter === 'buyers') q = q.neq('role', 'seller')

    const { data } = await q
    setUsers(data ?? [])
    setLoading(false)

    // Fetch order counts for all users in parallel
    const ids = (data ?? []).map(u => u.id)
    if (ids.length > 0) {
      // Buyer order counts
      const { data: orderData } = await supabase
        .from('orders')
        .select('user_id')
        .in('user_id', ids)
        .is('deleted_at', null)
      const oc = {}
      for (const o of (orderData ?? [])) {
        oc[o.user_id] = (oc[o.user_id] || 0) + 1
      }
      setOrderCounts(oc)

      // Seller product counts
      const sellerIds = (data ?? []).filter(u => u.role === 'seller').map(u => u.id)
      if (sellerIds.length > 0) {
        const { data: prodData } = await supabase
          .from('products')
          .select('seller_id')
          .in('seller_id', sellerIds)
        const pc = {}
        for (const p of (prodData ?? [])) {
          pc[p.seller_id] = (pc[p.seller_id] || 0) + 1
        }
        setProductCounts(pc)
      }
    }
  }

  const filtered = search.trim()
    ? users.filter(u => {
        const q = search.toLowerCase()
        return (u.display_name || '').toLowerCase().includes(q)
          || (u.store_name || '').toLowerCase().includes(q)
          || (u.google_email || '').toLowerCase().includes(q)
          || (u.ship_from_email || '').toLowerCase().includes(q)
      })
    : users

  const s = styles(t)

  return (
    <div>
      <h1 style={s.title}>Users</h1>

      <div style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={s.filters}>
          {FILTERS.map(key => (
            <button key={key} onClick={() => setFilter(key)}
              style={{ ...s.tab, ...(filter === key ? s.tabActive : {}) }}>
              {key.charAt(0).toUpperCase() + key.slice(1)}
            </button>
          ))}
        </div>
        <input
          type="text"
          placeholder="Search name, store, email..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={s.search}
        />
        <span style={s.count}>{filtered.length} user{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {loading && <p style={s.muted}>Loading...</p>}

      {filtered.map(u => {
        const isSeller = u.role === 'seller'
        const isOpen = expanded === u.id
        const name = u.display_name || u.google_email || 'Unnamed'
        const location = isSeller
          ? (u.ship_from_city ? `${u.ship_from_city}, ${u.ship_from_state}` : null)
          : (u.ship_to_city ? `${u.ship_to_city}, ${u.ship_to_state}` : null)
        const orders = orderCounts[u.id] || 0
        const products = productCounts[u.id] || 0

        return (
          <div key={u.id} style={s.card}>
            <div style={s.cardHeader} onClick={() => setExpanded(isOpen ? null : u.id)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
                <div style={{ ...s.avatar, background: isSeller ? `linear-gradient(135deg, ${t.accent}, #c084fc)` : `linear-gradient(135deg, #4080c8, #40c8a0)` }}>
                  {name[0].toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={s.name}>{name}</div>
                  <div style={s.sub}>
                    {isSeller && u.store_name && <span>{u.store_name} · </span>}
                    <span style={{ ...s.roleBadge, background: isSeller ? `${t.accent}18` : '#4080c818', color: isSeller ? t.accent : '#4080c8' }}>
                      {isSeller ? 'Seller' : 'Buyer'}
                    </span>
                    {u.seller_status && u.seller_status !== 'approved' && (
                      <span style={{ ...s.roleBadge, background: u.seller_status === 'pending' ? '#c8b84018' : '#c8404018', color: u.seller_status === 'pending' ? '#c8b840' : '#c84040', marginLeft: 4 }}>
                        {u.seller_status}
                      </span>
                    )}
                    {location && <span style={{ marginLeft: 8, color: t.textSoft }}>{location}</span>}
                  </div>
                </div>
              </div>
              <div style={s.headerRight}>
                {isSeller && <div style={s.miniStat}><span style={s.miniVal}>{products}</span><span style={s.miniLabel}>products</span></div>}
                <div style={s.miniStat}><span style={s.miniVal}>{orders}</span><span style={s.miniLabel}>orders</span></div>
                <span style={{ fontSize: 14, color: t.textSoft, marginLeft: 4 }}>Joined {shortDate(u.created_at)}</span>
                <span style={{ fontSize: 11, color: t.textSoft, marginLeft: 8 }}>{isOpen ? '▲' : '▼'}</span>
              </div>
            </div>

            {isOpen && (
              <div style={s.details}>
                <div style={s.detailGrid}>
                  <Detail t={t} label="Display name" value={u.display_name} />
                  <Detail t={t} label="Store name" value={u.store_name} />
                  <Detail t={t} label="Email" value={u.google_email || u.ship_from_email} />
                  <Detail t={t} label="Bio" value={u.bio} />
                  <Detail t={t} label="Instagram" value={u.social_instagram} />
                  <Detail t={t} label="TikTok" value={u.social_tiktok} />
                  <Detail t={t} label="Pinterest" value={u.social_pinterest} />
                  <Detail t={t} label="Website" value={u.social_website} />
                  <Detail t={t} label="Mood" value={u.mood_preference} />
                  <Detail t={t} label="Shop preference" value={u.shop_preference} />
                  <Detail t={t} label="Designer tier" value={u.designer_tier} />
                  <Detail t={t} label="Designer title" value={u.designer_title} />
                  {u.ad_free && <Detail t={t} label="Ad-free" value={`Since ${shortDate(u.ad_free_purchased_at)}`} />}
                </div>

                {isSeller && (
                  <>
                    <div style={s.sectionLabel}>Shipping from</div>
                    <div style={s.detailGrid}>
                      <Detail t={t} label="Name" value={u.ship_from_name} />
                      <Detail t={t} label="Company" value={u.ship_from_company} />
                      <Detail t={t} label="Address" value={[u.ship_from_street1, u.ship_from_street2].filter(Boolean).join(', ')} />
                      <Detail t={t} label="City / State / Zip" value={u.ship_from_city ? `${u.ship_from_city}, ${u.ship_from_state} ${u.ship_from_zip}` : null} />
                      <Detail t={t} label="Phone" value={u.ship_from_phone} />
                    </div>

                    <div style={s.sectionLabel}>Stripe</div>
                    <div style={s.detailGrid}>
                      <Detail t={t} label="Account ID" value={u.stripe_account_id} />
                      <Detail t={t} label="Charges enabled" value={u.stripe_charges_enabled ? 'Yes' : 'No'} highlight={!u.stripe_charges_enabled} />
                      <Detail t={t} label="Payouts enabled" value={u.stripe_payouts_enabled ? 'Yes' : 'No'} />
                      <Detail t={t} label="Onboarded" value={shortDate(u.stripe_onboarded_at)} />
                    </div>

                    <div style={s.sectionLabel}>Seller status</div>
                    <div style={s.detailGrid}>
                      <Detail t={t} label="Status" value={u.seller_status} />
                      <Detail t={t} label="Applied" value={shortDate(u.seller_applied_at)} />
                      <Detail t={t} label="Approved" value={shortDate(u.seller_approved_at)} />
                      {u.seller_rejected_reason && <Detail t={t} label="Rejection reason" value={u.seller_rejected_reason} />}
                    </div>
                  </>
                )}

                {!isSeller && u.ship_to_city && (
                  <>
                    <div style={s.sectionLabel}>Shipping to</div>
                    <div style={s.detailGrid}>
                      <Detail t={t} label="Name" value={u.ship_to_name} />
                      <Detail t={t} label="Address" value={u.ship_to_street1} />
                      <Detail t={t} label="City / State / Zip" value={`${u.ship_to_city}, ${u.ship_to_state} ${u.ship_to_zip}`} />
                    </div>
                  </>
                )}

                <InlineAlert recipientId={u.id} recipientName={u.display_name || u.store_name || 'user'} defaultCategory={isSeller ? 'seller' : 'platform'} />

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
                  <div style={s.userId}>ID: {u.id}</div>
                  <button onClick={async () => {
                    if (!window.confirm(`Permanently delete ${u.display_name || u.id}? This removes all their data and cannot be undone.`)) return
                    const { error } = await supabase.rpc('admin_delete_user', { target_user_id: u.id })
                    if (error) alert('Delete failed: ' + error.message)
                    else load()
                  }} style={s.deleteBtn}>Delete account</button>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Detail({ t, label, value, highlight }) {
  if (!value) return null
  return (
    <div>
      <div style={{ fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: highlight ? '#c84040' : t.text, wordBreak: 'break-word' }}>{value}</div>
    </div>
  )
}

function styles(t) {
  return {
    title:       { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 20 },
    filters:     { display: 'flex', gap: 4 },
    tab:         { padding: '8px 16px', fontSize: 13, fontWeight: 600, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    tabActive:   { background: `${t.accent}18`, borderColor: t.accent, color: t.accent },
    search:      { padding: '9px 14px', fontSize: 13, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit', minWidth: 220 },
    count:       { fontSize: 12, color: t.textSoft },
    muted:       { fontSize: 13, color: t.textSoft },

    card:        { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, marginBottom: 8, overflow: 'hidden' },
    cardHeader:  { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', cursor: 'pointer', gap: 12 },
    avatar:      { width: 34, height: 34, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: '#fff', flexShrink: 0 },
    name:        { fontSize: 14, fontWeight: 600, color: t.text },
    sub:         { fontSize: 12, color: t.textSoft, marginTop: 2, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 },
    roleBadge:   { display: 'inline-block', padding: '1px 7px', borderRadius: 4, fontSize: 10, fontWeight: 600 },
    headerRight: { display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 },
    miniStat:    { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0 },
    miniVal:     { fontSize: 15, fontWeight: 700, color: t.text },
    miniLabel:   { fontSize: 9, color: t.textSoft },

    details:      { padding: '0 18px 18px', borderTop: `1px solid ${t.surfaceBorder}`, paddingTop: 16 },
    detailGrid:   { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px 20px', marginBottom: 14 },
    sectionLabel: { fontSize: 10, fontWeight: 700, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: 8, marginTop: 4 },
    userId:       { fontSize: 10, color: t.textSoft, fontFamily: 'monospace' },
    deleteBtn:    { padding: '6px 14px', fontSize: 11, fontWeight: 600, background: '#c0404015', color: '#c04040', border: '1px solid #c0404030', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit' },
  }
}

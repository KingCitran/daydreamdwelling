import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import InlineAlert from '../ui/InlineAlert'

const TABS = ['pending', 'approved', 'rejected']

export default function SellerApprovalPage() {
  const t = useTheme()
  const [tab, setTab] = useState('pending')
  const [sellers, setSellers] = useState([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(null)
  const [rejectReason, setRejectReason] = useState('')

  useEffect(() => { load() }, [tab])

  async function load() {
    setLoading(true)
    const q = supabase
      .from('profiles')
      .select('id, display_name, store_name, bio, social_instagram, social_website, social_tiktok, social_pinterest, ship_from_city, ship_from_state, seller_status, seller_applied_at, seller_rejected_reason, seller_approved_at, stripe_charges_enabled, created_at')
      .order('seller_applied_at', { ascending: false, nullsFirst: false })

    if (tab === 'pending') q.eq('seller_status', 'pending')
    else if (tab === 'approved') q.eq('seller_status', 'approved')
    else q.eq('seller_status', 'rejected')

    const { data } = await q
    setSellers(data ?? [])
    setLoading(false)
  }

  // Seller status changes go through the admin_set_seller_status RPC (migration
  // 069): profiles has no admin UPDATE policy, and the guard trigger blocks
  // non-admins from touching these columns.
  async function setStatus(id, status, reason = null) {
    const { error } = await supabase.rpc('admin_set_seller_status', {
      p_user_id: id, p_status: status, p_reason: reason,
    })
    if (error) { alert(`Couldn't update seller: ${error.message}`); return false }
    return true
  }

  async function approve(id) {
    if (await setStatus(id, 'approved')) load()
  }

  async function reject(id) {
    if (!(await setStatus(id, 'rejected', rejectReason || null))) return
    setRejectReason('')
    setExpanded(null)
    load()
  }

  async function revert(id) {
    if (await setStatus(id, 'pending')) load()
  }

  const s = styles(t)

  return (
    <div>
      <h1 style={s.title}>Seller Applications</h1>
      <div style={s.tabs}>
        {TABS.map(key => (
          <button key={key} onClick={() => { setTab(key); setExpanded(null) }}
            style={{ ...s.tab, ...(tab === key ? s.tabActive : {}) }}>
            {key.charAt(0).toUpperCase() + key.slice(1)}
          </button>
        ))}
      </div>

      {loading && <p style={s.muted}>Loading...</p>}
      {!loading && sellers.length === 0 && (
        <p style={s.muted}>No {tab} sellers.</p>
      )}

      {sellers.map(p => (
        <div key={p.id} style={s.card}>
          <div style={s.cardHeader} onClick={() => setExpanded(expanded === p.id ? null : p.id)}>
            <div>
              <span style={s.name}>{p.store_name || p.display_name || 'Unnamed'}</span>
              {p.ship_from_city && (
                <span style={s.location}>{p.ship_from_city}, {p.ship_from_state}</span>
              )}
            </div>
            <div style={s.headerRight}>
              {p.seller_applied_at && (
                <span style={s.date}>Applied {new Date(p.seller_applied_at).toLocaleDateString()}</span>
              )}
              <span style={s.chevron}>{expanded === p.id ? '▲' : '▼'}</span>
            </div>
          </div>

          {expanded === p.id && (
            <div style={s.details}>
              <div style={s.detailGrid}>
                <Detail label="Display name" value={p.display_name} />
                <Detail label="Store name" value={p.store_name} />
                <Detail label="Location" value={p.ship_from_city ? `${p.ship_from_city}, ${p.ship_from_state}` : null} />
                <Detail label="Bio" value={p.bio} />
                <Detail label="Instagram" value={p.social_instagram} />
                <Detail label="Website" value={p.social_website} />
                <Detail label="TikTok" value={p.social_tiktok} />
                <Detail label="Pinterest" value={p.social_pinterest} />
                <Detail label="Stripe connected" value={p.stripe_charges_enabled ? 'Yes' : 'No'} />
                <Detail label="Account created" value={new Date(p.created_at).toLocaleDateString()} />
                {p.seller_rejected_reason && (
                  <Detail label="Rejection reason" value={p.seller_rejected_reason} />
                )}
              </div>

              <InlineAlert recipientId={p.id} recipientName={p.store_name || p.display_name || 'seller'} defaultCategory="seller" />

              <div style={s.actions}>
                {tab === 'pending' && (
                  <>
                    <button style={s.approveBtn} onClick={() => approve(p.id)}>Approve</button>
                    <div style={s.rejectRow}>
                      <input style={s.rejectInput} placeholder="Reason for rejection (optional)"
                        value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
                      <button style={s.rejectBtn} onClick={() => reject(p.id)}>Reject</button>
                    </div>
                  </>
                )}
                {tab === 'approved' && (
                  <button style={s.revertBtn} onClick={() => revert(p.id)}>Move back to pending</button>
                )}
                {tab === 'rejected' && (
                  <>
                    <button style={s.approveBtn} onClick={() => approve(p.id)}>Approve anyway</button>
                    <button style={s.revertBtn} onClick={() => revert(p.id)}>Move back to pending</button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function Detail({ label, value }) {
  const t = useTheme()
  if (!value) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>{label}</span>
      <span style={{ fontSize: 13, color: t.text, wordBreak: 'break-word' }}>{value}</span>
    </div>
  )
}

function styles(t) {
  return {
    title: { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 20 },
    tabs: { display: 'flex', gap: 4, marginBottom: 20 },
    tab: { padding: '8px 18px', fontSize: 13, fontWeight: 600, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    tabActive: { background: `${t.accent}18`, borderColor: t.accent, color: t.accent },
    muted: { fontSize: 13, color: t.textSoft },
    card: { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, marginBottom: 10, overflow: 'hidden' },
    cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', cursor: 'pointer' },
    name: { fontSize: 15, fontWeight: 600, color: t.text },
    location: { fontSize: 12, color: t.textSoft, marginLeft: 10 },
    headerRight: { display: 'flex', alignItems: 'center', gap: 12 },
    date: { fontSize: 11, color: t.textSoft },
    chevron: { fontSize: 10, color: t.textSoft },
    details: { padding: '0 18px 18px', borderTop: `1px solid ${t.surfaceBorder}`, paddingTop: 16 },
    detailGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', marginBottom: 16 },
    actions: { display: 'flex', flexDirection: 'column', gap: 10 },
    approveBtn: { padding: '10px 24px', fontSize: 13, fontWeight: 600, background: '#2a9a6a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' },
    rejectRow: { display: 'flex', gap: 8 },
    rejectInput: { flex: 1, padding: '9px 12px', fontSize: 13, background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit' },
    rejectBtn: { padding: '10px 24px', fontSize: 13, fontWeight: 600, background: '#c04040', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' },
    revertBtn: { padding: '9px 18px', fontSize: 12, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
  }
}

import { useState, useEffect, useRef } from 'react'
import { ITEM_CATALOGUE } from '../data/items'
import useCheckout from '../hooks/useCheckout'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'

// Two-step checkout: enter shipping address → quote shipping rate → review
// totals → Stripe Checkout. The chosen rate flows through to create-checkout
// so the buyer pays items + postage in one Stripe session.

export default function CheckoutModal({ cart, catalogue, onClose, roomName, source = 'builder' }) {
  const t = useTheme()
  const st = makeStyles(t)
  const cat = catalogue ?? ITEM_CATALOGUE

  const itemsTotal = cart.reduce((sum, c) => {
    const def   = cat[c.typeKey] ?? ITEM_CATALOGUE[c.typeKey]
    const price = def?.sizes?.[c.sizeIndex]?.price ?? 0
    return sum + price * c.qty
  }, 0)

  const [address, setAddress] = useState({ name: '', email: '', line1: '', line2: '', city: '', state: '', postal_code: '', country: 'US' })
  const [rate,    setRate]    = useState(null)
  const [rateBusy, setRateBusy] = useState(false)
  const [rateErr,  setRateErr]  = useState(null)
  const [saveAddr, setSaveAddr] = useState(true)

  // Autofill from saved profile address
  useEffect(() => {
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: profile } = await supabase
        .from('profiles')
        .select('display_name, ship_to_name, ship_to_street1, ship_to_street2, ship_to_city, ship_to_state, ship_to_zip, ship_to_country')
        .eq('id', user.id)
        .single()
      if (profile?.ship_to_street1) {
        setAddress(a => ({
          ...a,
          name:        profile.ship_to_name || profile.display_name || a.name,
          line1:       profile.ship_to_street1 || a.line1,
          line2:       profile.ship_to_street2 || '',
          city:        profile.ship_to_city || a.city,
          state:       profile.ship_to_state || a.state,
          postal_code: profile.ship_to_zip || a.postal_code,
          country:     profile.ship_to_country || 'US',
        }))
      }
      if (user.email) setAddress(a => ({ ...a, email: a.email || user.email }))
    })()
  }, [])

  const { startCheckout, loading, error } = useCheckout({ cart, catalogue, roomName, shipping: rate, address, source })

  // Any address change invalidates an in-flight shipping quote — otherwise a
  // slow response for the OLD address could land after the edit and enable Pay.
  const rateReqRef = useRef(0)
  useEffect(() => { rateReqRef.current++ }, [address])

  // Cart lines we can't price (product removed, catalogue not loaded yet) must
  // block checkout — the server would still charge for them.
  const unresolved = cart.filter(c => {
    const def = cat[c.typeKey] ?? ITEM_CATALOGUE[c.typeKey]
    return !def?.sizes?.[c.sizeIndex]
  })

  const addressComplete = address.line1.trim() && address.city.trim() && address.state.trim() && address.postal_code.trim()

  async function fetchRate() {
    const reqId = ++rateReqRef.current
    setRateBusy(true); setRateErr(null); setRate(null)
    const items = cart.map(c => {
      const def = cat[c.typeKey] ?? ITEM_CATALOGUE[c.typeKey]
      return { typeKey: c.typeKey, qty: c.qty, unitPrice: def?.sizes?.[c.sizeIndex]?.price ?? 0, sellerId: def?._sellerId ?? null, label: def?.label }
    })
    let data, fnErr
    try {
      ;({ data, error: fnErr } = await supabase.functions.invoke('get-shipping-rates', {
        body: { items, address },
      }))
    } catch (e) {
      fnErr = e
    }
    if (reqId !== rateReqRef.current) return   // address changed mid-request → discard
    setRateBusy(false)
    let serverMessage = data?.error || null
    if (fnErr && !serverMessage) {
      try {
        const ctx = fnErr.context
        if (ctx && typeof ctx.json === 'function') {
          const body = await ctx.json()
          serverMessage = body?.error || null
        }
      } catch { /* swallow, fall back to generic */ }
    }
    if (fnErr || data?.error) {
      setRateErr(serverMessage || fnErr?.message || 'Could not get shipping rate')
      return
    }
    setRate(data)
    // Save address to profile if opted in
    if (saveAddr) {
      supabase.auth.getUser().then(({ data: { user } }) => {
        if (!user) return
        supabase.from('profiles').update({
          ship_to_name:    address.name || null,
          ship_to_street1: address.line1,
          ship_to_street2: address.line2 || null,
          ship_to_city:    address.city,
          ship_to_state:   address.state,
          ship_to_zip:     address.postal_code,
          ship_to_country: address.country || 'US',
        }).eq('id', user.id).then(() => {})
      })
    }
  }

  const shippingCost = rate ? Math.round(parseFloat(rate.totalAmount ?? rate.amount) * 100) / 100 : 0
  const total = itemsTotal + shippingCost

  return (
    <div style={st.backdrop} onClick={onClose}>
      <div style={st.card} onClick={e => e.stopPropagation()}>

        <div style={st.header}>
          <p style={st.title}>Order Summary</p>
          <button style={st.closeBtn} onClick={onClose}>✕</button>
        </div>

        <div style={st.body}>
          {/* Cart items */}
          {cart.map(entry => {
            const def  = cat[entry.typeKey] ?? ITEM_CATALOGUE[entry.typeKey]
            const size = def?.sizes?.[entry.sizeIndex]
            const sw   = def?.swatches?.[entry.swatchIndex]
            if (!def || !size) {
              return (
                <div key={`${entry.typeKey}-${entry.sizeIndex}-${entry.swatchIndex}`} style={st.item}>
                  <div style={st.itemInfo}>
                    <span style={st.itemName}>Item unavailable</span>
                    <span style={st.itemMeta}>Remove it from your cart to continue</span>
                  </div>
                </div>
              )
            }
            return (
              <div key={`${entry.typeKey}-${entry.sizeIndex}-${entry.swatchIndex}`} style={st.item}>
                <div style={{ ...st.itemThumb, background: def?.gradient ?? def?.color ?? '#9a7aee' }} />
                <div style={st.itemInfo}>
                  <span style={st.itemName}>{def.label}</span>
                  <span style={st.itemMeta}>{size.label}{sw?.name ? ` · ${sw.name}` : ''}</span>
                </div>
                <div style={st.itemRight}>
                  <span style={st.itemQty}>×{entry.qty}</span>
                  <span style={st.itemPrice}>${((size?.price ?? 0) * entry.qty).toLocaleString()}</span>
                </div>
              </div>
            )
          })}

          {/* Address */}
          <div style={st.section}>
            <p style={st.sectionLabel}>Ship to</p>
            <input style={st.input} placeholder="Full name" value={address.name} onChange={e => { setAddress(a => ({ ...a, name: e.target.value })); setRate(null) }} />
            <input style={st.input} placeholder="Email (for tracking updates)" value={address.email} onChange={e => { setAddress(a => ({ ...a, email: e.target.value })); setRate(null) }} />
            <input style={st.input} placeholder="Street address" value={address.line1} onChange={e => { setAddress(a => ({ ...a, line1: e.target.value })); setRate(null) }} />
            <input style={st.input} placeholder="Apt / Suite (optional)" value={address.line2} onChange={e => { setAddress(a => ({ ...a, line2: e.target.value })); setRate(null) }} />
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.2fr', gap: 8 }}>
              <input style={st.input} placeholder="City" value={address.city} onChange={e => { setAddress(a => ({ ...a, city: e.target.value })); setRate(null) }} />
              <input style={st.input} placeholder="State" value={address.state} onChange={e => { setAddress(a => ({ ...a, state: e.target.value })); setRate(null) }} maxLength={2} />
              <input style={st.input} placeholder="ZIP" value={address.postal_code} onChange={e => { setAddress(a => ({ ...a, postal_code: e.target.value })); setRate(null) }} />
            </div>

            {!rate && (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: t.textSoft, cursor: 'pointer', marginTop: 2 }}>
                  <input type="checkbox" checked={saveAddr} onChange={e => setSaveAddr(e.target.checked)} style={{ accentColor: t.accent }} />
                  Save this address for faster checkout next time
                </label>
                <button
                  style={{ ...st.rateBtn, opacity: addressComplete ? 1 : 0.5, cursor: addressComplete ? 'pointer' : 'default' }}
                  onClick={fetchRate}
                  disabled={!addressComplete || rateBusy}
                >
                  {rateBusy ? 'Calculating shipping…' : 'Calculate shipping →'}
                </button>
              </>
            )}
            {rateErr && <p style={st.error}>{rateErr}</p>}
            {rate && (
              <div style={st.rateBlock}>
                {(rate.sellers?.length ?? 0) > 1 ? (
                  /* Multi-seller: show per-seller breakdown */
                  <>
                    {rate.sellers.map(s => (
                      <div key={s.sellerId} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ fontSize: 12 }}>
                          <strong>{s.storeName}</strong>
                          <span style={{ color: t.textSoft, marginLeft: 6, fontSize: 11 }}>
                            {s.carrier} {s.service}
                            {s.estimatedDays != null && ` · est. ${s.estimatedDays}d`}
                          </span>
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>${parseFloat(s.amount).toFixed(2)}</span>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, borderTop: `1px dashed ${t.surfaceBorder}`, marginTop: 2 }}>
                      <span style={{ fontWeight: 600 }}>Shipping total</span>
                      <span style={{ fontWeight: 700 }}>${parseFloat(rate.totalAmount).toFixed(2)}</span>
                    </div>
                    <div style={st.bundleNote}>
                      Ships in {rate.sellers.length} separate packages from different sellers.
                    </div>
                  </>
                ) : (
                  /* Single seller */
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>
                        <strong>{rate.carrier}</strong> {rate.service}
                        {rate.estimatedDays != null && <span style={{ color: t.textSoft, marginLeft: 6, fontSize: 11 }}>· est. {rate.estimatedDays} day{rate.estimatedDays === 1 ? '' : 's'}</span>}
                      </span>
                      <span style={{ fontWeight: 600 }}>${parseFloat(rate.amount).toFixed(2)}</span>
                    </div>
                    {cart.length > 1 && (
                      <div style={st.bundleNote}>
                        Calculated for one combined package — your seller may ship multiple items together when they fit.
                      </div>
                    )}
                  </>
                )}
                <button style={st.changeAddrLink} onClick={() => setRate(null)}>Change address</button>
              </div>
            )}
          </div>
        </div>

        <div style={st.footer}>
          <div style={st.summary}>
            <div style={st.summaryRow}><span>Items</span><span>${itemsTotal.toLocaleString()}</span></div>
            <div style={st.summaryRow}><span>Shipping</span><span>{rate ? `$${shippingCost.toFixed(2)}` : '—'}</span></div>
            <div style={{ ...st.summaryRow, ...st.totalRow }}><span>Total</span><span>${total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
          </div>

          <p style={st.note}>
            You'll be taken to Stripe's secure checkout page.
            No payment info is stored on our servers.
          </p>

          {error && <p style={st.error}>{error}</p>}

          <button
            style={{ ...st.payBtn, opacity: (loading || !rate || unresolved.length) ? 0.5 : 1, cursor: (loading || !rate || unresolved.length) ? 'default' : 'pointer' }}
            onClick={startCheckout}
            disabled={loading || !rate || !cart.length || unresolved.length > 0}
          >
            {loading ? 'Redirecting…'
              : unresolved.length ? 'Remove unavailable items to continue'
              : rate ? `Pay $${total.toFixed(2)} →` : 'Enter address to continue'}
          </button>

          <button style={st.cancelBtn} onClick={onClose}>Back to Cart</button>
        </div>

      </div>
    </div>
  )
}

function makeStyles(t) {
  return {
    backdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, fontFamily: 'system-ui, sans-serif' },
    card: { background: t.navBg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 16, width: 480, maxWidth: '94vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 20px 12px', borderBottom: `1px solid ${t.surfaceBorder}`, flexShrink: 0 },
    title: { margin: 0, fontSize: 17, fontWeight: 700, color: t.text },
    closeBtn: { background: 'transparent', border: 'none', color: t.textSoft, cursor: 'pointer', fontSize: 16, padding: 4, lineHeight: 1 },
    body: { overflowY: 'auto', flex: 1, paddingBottom: 8 },
    item: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: `1px solid ${t.surfaceBorder}` },
    itemThumb: { width: 46, height: 46, borderRadius: 8, flexShrink: 0 },
    itemInfo: { flex: 1, display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
    itemName: { fontSize: 13, fontWeight: 600, color: t.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
    itemMeta: { fontSize: 11, color: t.textSoft },
    itemRight: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 },
    itemQty: { fontSize: 11, color: t.textSoft },
    itemPrice: { fontSize: 13, fontWeight: 600, color: t.accent },
    section: { padding: '16px 20px', borderBottom: `1px solid ${t.surfaceBorder}`, display: 'flex', flexDirection: 'column', gap: 8 },
    sectionLabel: { fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 600, margin: '0 0 4px' },
    input: { padding: '9px 11px', fontSize: 13, fontFamily: 'inherit', border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, background: t.bg, color: t.text, outline: 'none', width: '100%', minWidth: 0, boxSizing: 'border-box' },
    rateBtn: { padding: '10px 14px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, marginTop: 4 },
    rateBlock: { padding: '10px 14px', background: `${t.accent}10`, border: `1px solid ${t.accent}30`, borderRadius: 8, fontSize: 13, color: t.text },
    bundleNote: { marginTop: 8, fontSize: 11, color: t.textSoft, lineHeight: 1.55, fontStyle: 'italic' },
    changeAddrLink: { background: 'transparent', border: 'none', color: t.accent, fontSize: 11, cursor: 'pointer', padding: 0, marginTop: 6 },
    footer: { padding: '14px 20px 20px', borderTop: `1px solid ${t.surfaceBorder}`, display: 'flex', flexDirection: 'column', gap: 12, flexShrink: 0 },
    summary: { display: 'flex', flexDirection: 'column', gap: 6 },
    summaryRow: { display: 'flex', justifyContent: 'space-between', fontSize: 13, color: t.textSoft },
    totalRow: { fontSize: 15, fontWeight: 700, color: t.text, paddingTop: 8, borderTop: `1px dashed ${t.surfaceBorder}`, marginTop: 2 },
    note: { margin: 0, fontSize: 11, color: t.textSoft, lineHeight: 1.5 },
    error: { margin: 0, fontSize: 12, color: '#ff7a7a', background: 'rgba(255,100,100,0.08)', border: '1px solid rgba(255,100,100,0.25)', borderRadius: 6, padding: '8px 12px' },
    payBtn: { padding: '13px 0', background: t.accent, color: t.accentText, border: 'none', borderRadius: 10, fontSize: 15, fontWeight: 700, transition: 'opacity 0.15s' },
    cancelBtn: { padding: '10px 0', background: 'transparent', color: t.textSoft, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, cursor: 'pointer', fontSize: 13 },
  }
}

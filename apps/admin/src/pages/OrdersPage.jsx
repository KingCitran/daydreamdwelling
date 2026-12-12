import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import InlineAlert from '../ui/InlineAlert'

const TABS = ['all', 'pending', 'paid', 'shipped', 'cancelled', 'refunded']

const STATUS_COLORS = {
  pending:   { bg: '#3a3a1a', text: '#c8b840' },
  paid:      { bg: '#1a3a2a', text: '#40c880' },
  shipped:   { bg: '#1a2a3a', text: '#4080c8' },
  delivered: { bg: '#1a2a3a', text: '#40a0c8' },
  cancelled: { bg: '#3a1a1a', text: '#c84040' },
  refunded:  { bg: '#2a1a3a', text: '#a040c8' },
}

function fmt(cents) {
  return cents != null ? `$${(cents / 100).toFixed(2)}` : '—'
}

function shortDate(ts) {
  if (!ts) return '—'
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function OrdersPage() {
  const t = useTheme()
  const [tab, setTab] = useState('all')
  const [grouped, setGrouped] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [expandedSeller, setExpandedSeller] = useState(null)
  const [expandedOrder, setExpandedOrder] = useState(null)

  useEffect(() => { load() }, [tab])

  async function load() {
    setLoading(true)

    // Fetch order_items with order + seller profile data
    let q = supabase
      .from('order_items')
      .select(`
        id, product_name, type_key, qty, quantity, unit_price_cents, unit_price,
        size_label, swatch_name, fulfillment_status, tracking_number,
        shipping_carrier, shipping_cost_cents, label_url, seller_id, created_at,
        seller:profiles!order_items_seller_id_fkey(id, display_name, store_name, ship_from_city, ship_from_state),
        order:orders!order_items_order_id_fkey(
          id, status, total_cents, shipping_cost_cents, created_at,
          guest_email, shipping_address, payment_model, buyer_room_name,
          cancelled_at, refunded_at, refund_amount_cents, escalation_note,
          deleted_at,
          buyer:profiles!orders_user_id_fkey(display_name)
        )
      `)
      .is('order.deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(500)

    if (tab !== 'all') q = q.eq('order.status', tab)

    const { data } = await q

    // Filter out items with no order (deleted) and group by seller
    const valid = (data ?? []).filter(i => i.order)
    const sellerMap = {}

    for (const item of valid) {
      const sid = item.seller_id || 'platform'
      if (!sellerMap[sid]) {
        sellerMap[sid] = {
          id: sid,
          name: item.seller?.store_name || item.seller?.display_name || 'Platform / Direct',
          location: item.seller?.ship_from_city ? `${item.seller.ship_from_city}, ${item.seller.ship_from_state}` : null,
          orders: {},
          totalCents: 0,
          itemCount: 0,
        }
      }
      const s = sellerMap[sid]
      s.itemCount++

      const oid = item.order.id
      if (!s.orders[oid]) {
        s.orders[oid] = {
          ...item.order,
          buyer: item.order.buyer?.display_name || item.order.guest_email || 'Guest',
          items: [],
        }
      }
      s.orders[oid].items.push(item)

      const price = item.unit_price_cents ?? (item.unit_price ? Math.round(Number(item.unit_price) * 100) : 0)
      s.totalCents += price * (item.qty ?? item.quantity ?? 1)
    }

    // Sort sellers by total revenue descending
    const list = Object.values(sellerMap).map(s => ({
      ...s,
      orders: Object.values(s.orders).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    })).sort((a, b) => b.totalCents - a.totalCents)

    setGrouped(list)
    setLoading(false)
  }

  function toggleSeller(id) {
    setExpandedSeller(expandedSeller === id ? null : id)
    setExpandedOrder(null)
  }

  function toggleOrder(id) {
    setExpandedOrder(expandedOrder === id ? null : id)
  }

  // Client-side search across seller names, buyer names, product names, tracking numbers, order IDs
  const filtered = search.trim()
    ? grouped.map(seller => {
        const q = search.toLowerCase()
        // Check if seller name matches
        if (seller.name.toLowerCase().includes(q)) return seller
        // Otherwise filter orders within this seller
        const matchedOrders = seller.orders.filter(o =>
          o.buyer.toLowerCase().includes(q)
          || o.id.toLowerCase().includes(q)
          || (o.shipping_address?.city || '').toLowerCase().includes(q)
          || o.items.some(i =>
            (i.product_name || '').toLowerCase().includes(q)
            || (i.type_key || '').toLowerCase().includes(q)
            || (i.tracking_number || '').toLowerCase().includes(q)
          )
        )
        if (matchedOrders.length === 0) return null
        return { ...seller, orders: matchedOrders }
      }).filter(Boolean)
    : grouped

  const s = styles(t)

  return (
    <div>
      <h1 style={s.title}>Orders</h1>

      <div style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={s.tabs}>
          {TABS.map(key => (
            <button key={key} onClick={() => { setTab(key); setExpandedSeller(null); setExpandedOrder(null) }}
              style={{ ...s.tab, ...(tab === key ? s.tabActive : {}) }}>
              {key.charAt(0).toUpperCase() + key.slice(1)}
            </button>
          ))}
        </div>
        <input
          type="text"
          placeholder="Search seller, buyer, product, tracking..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={s.search}
        />
      </div>

      {loading && <p style={s.muted}>Loading...</p>}
      {!loading && filtered.length === 0 && <p style={s.muted}>No {tab === 'all' ? '' : tab} orders{search ? ' matching search' : ''}.</p>}

      {filtered.map(seller => {
        const isOpen = expandedSeller === seller.id
        return (
          <div key={seller.id} style={s.sellerCard}>
            {/* Seller header */}
            <div style={s.sellerHeader} onClick={() => toggleSeller(seller.id)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
                <div style={s.sellerAvatar}>
                  {(seller.name)[0].toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={s.sellerName}>{seller.name}</div>
                  {seller.location && <div style={s.sellerLocation}>{seller.location}</div>}
                </div>
              </div>
              <div style={s.sellerStats}>
                <div style={s.sellerStat}>
                  <span style={s.statValue}>{seller.orders.length}</span>
                  <span style={s.statLabel}>{seller.orders.length === 1 ? 'order' : 'orders'}</span>
                </div>
                <div style={s.sellerStat}>
                  <span style={s.statValue}>{seller.itemCount}</span>
                  <span style={s.statLabel}>{seller.itemCount === 1 ? 'item' : 'items'}</span>
                </div>
                <div style={s.sellerStat}>
                  <span style={{ ...s.statValue, color: t.accent }}>{fmt(seller.totalCents)}</span>
                  <span style={s.statLabel}>revenue</span>
                </div>
                <span style={{ fontSize: 11, color: t.textSoft }}>{isOpen ? '▲' : '▼'}</span>
              </div>
            </div>

            {/* Orders under this seller */}
            {isOpen && (
              <div style={s.sellerBody}>
                {seller.id !== 'platform' && (
                  <div style={{ marginTop: 10, marginBottom: 6 }}>
                    <InlineAlert recipientId={seller.id} recipientName={seller.name} defaultCategory="order" />
                  </div>
                )}
                {seller.orders.map(order => {
                  const sc = STATUS_COLORS[order.status] ?? { bg: t.surface, text: t.textSoft }
                  const isOrderOpen = expandedOrder === order.id
                  const city = order.shipping_address?.city
                  const state = order.shipping_address?.state

                  return (
                    <div key={order.id} style={s.orderCard}>
                      <div style={s.orderRow} onClick={() => toggleOrder(order.id)}>
                        <span style={s.orderDate}>{shortDate(order.created_at)}</span>
                        <span style={s.orderBuyer}>{order.buyer}</span>
                        <span style={s.orderLocation}>{city ? `${city}, ${state}` : '—'}</span>
                        <span style={s.orderTotal}>{fmt(order.total_cents)}</span>
                        <span style={{ ...s.badge, background: sc.bg, color: sc.text }}>{order.status}</span>
                        <span style={{ fontSize: 10, color: t.textSoft }}>{isOrderOpen ? '▲' : '▼'}</span>
                      </div>

                      {isOrderOpen && (
                        <div style={s.orderDetail}>
                          <div style={s.detailMeta}>
                            <span>ID: {order.id.slice(0, 8)}</span>
                            {order.shipping_cost_cents > 0 && <span>Shipping: {fmt(order.shipping_cost_cents)}</span>}
                            {order.payment_model && <span>Payment: {order.payment_model}</span>}
                            {order.buyer_room_name && <span>Room: {order.buyer_room_name}</span>}
                            {order.refund_amount_cents > 0 && <span style={{ color: '#a040c8' }}>Refunded: {fmt(order.refund_amount_cents)}</span>}
                          </div>
                          {order.escalation_note && (
                            <div style={{ fontSize: 12, color: '#c84040', margin: '8px 0 4px' }}>Escalation: {order.escalation_note}</div>
                          )}

                          {order.items.map(item => {
                            const qty = item.qty ?? item.quantity ?? 1
                            const price = item.unit_price_cents ? fmt(item.unit_price_cents) : item.unit_price ? `$${Number(item.unit_price).toFixed(2)}` : '—'
                            const fs = item.fulfillment_status
                            const fsc = STATUS_COLORS[fs] ?? { bg: t.surface, text: t.textSoft }
                            return (
                              <div key={item.id} style={s.itemRow}>
                                <div style={{ flex: 1 }}>
                                  <div style={{ fontSize: 13, fontWeight: 600, color: t.text }}>
                                    {item.product_name || item.type_key}
                                    {item.size_label && <span style={{ fontWeight: 400, color: t.textSoft }}> · {item.size_label}</span>}
                                    {item.swatch_name && <span style={{ fontWeight: 400, color: t.textSoft }}> · {item.swatch_name}</span>}
                                  </div>
                                  <div style={{ fontSize: 11, color: t.textSoft, marginTop: 2 }}>
                                    qty {qty} · {price} each
                                    {item.tracking_number && <> · <span style={{ color: '#4080c8' }}>Tracking: {item.tracking_number}</span></>}
                                  </div>
                                </div>
                                {fs && <span style={{ ...s.badge, background: fsc.bg, color: fsc.text, flexShrink: 0 }}>{fs}</span>}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function styles(t) {
  return {
    title:         { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 20 },
    tabs:          { display: 'flex', gap: 4, flexWrap: 'wrap' },
    search:        { padding: '9px 14px', fontSize: 13, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit', minWidth: 260 },
    tab:           { padding: '8px 16px', fontSize: 13, fontWeight: 600, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    tabActive:     { background: `${t.accent}18`, borderColor: t.accent, color: t.accent },
    muted:         { fontSize: 13, color: t.textSoft },

    // Seller level
    sellerCard:    { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, marginBottom: 14, overflow: 'hidden' },
    sellerHeader:  { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', cursor: 'pointer', gap: 16 },
    sellerAvatar:  { width: 36, height: 36, borderRadius: '50%', background: `linear-gradient(135deg, ${t.accent}, #c084fc)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: '#fff', flexShrink: 0 },
    sellerName:    { fontSize: 15, fontWeight: 700, color: t.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
    sellerLocation:{ fontSize: 11, color: t.textSoft, marginTop: 1 },
    sellerStats:   { display: 'flex', alignItems: 'center', gap: 20, flexShrink: 0 },
    sellerStat:    { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 },
    statValue:     { fontSize: 16, fontWeight: 700, color: t.text },
    statLabel:     { fontSize: 10, color: t.textSoft },
    sellerBody:    { padding: '0 14px 14px', borderTop: `1px solid ${t.surfaceBorder}` },

    // Order level
    orderCard:     { background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 10, marginTop: 10, overflow: 'hidden' },
    orderRow:      { display: 'grid', gridTemplateColumns: '80px 1fr 1fr 90px 80px 24px', gap: 10, padding: '12px 16px', cursor: 'pointer', alignItems: 'center' },
    orderDate:     { fontSize: 12, color: t.textSoft },
    orderBuyer:    { fontSize: 13, fontWeight: 600, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    orderLocation: { fontSize: 12, color: t.textSoft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    orderTotal:    { fontSize: 13, fontWeight: 600, color: t.text },
    badge:         { display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600, textAlign: 'center' },

    // Order detail
    orderDetail:   { padding: '12px 16px 14px', borderTop: `1px solid ${t.surfaceBorder}`, background: `${t.accent}05` },
    detailMeta:    { display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 11, color: t.textSoft, marginBottom: 12 },
    itemRow:       { display: 'flex', alignItems: 'center', gap: 12, padding: '8px 10px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, marginBottom: 4 },
  }
}

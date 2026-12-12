import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '@shared/auth/AuthContext'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import useMessageThread from '@shared/useMessageThread'
import useSignedOrderPhoto from '@shared/useSignedOrderPhoto'
import { detectCarrier } from '../utils/carrierDetect'
import OrderActivityLog from '../components/OrderActivityLog'
import QuickReplyTemplates from '../components/QuickReplyTemplates'
import { ORDER_ITEM_MONEY_COLS, normalizeOrderItems } from '@shared/orderItems'

const PAYMENT_COLORS = { paid: ['#88d8b0', '#eeffF6'], pending: ['#ffc87a', '#fff8ee'], cancelled: ['#f09090', '#fff0f0'] }
const FULFILLMENT_STEPS = ['packed', 'shipped', 'delivered']

// supabase-js wraps non-2xx edge function responses in `fnErr` but doesn't
// parse the JSON body, so sellers were getting "Edge Function returned a
// non-2xx status code" instead of e.g. "No shipping address on order". This
// pulls the real { error: '...' } out of fnErr.context for the toast.
async function readEdgeError(fnErr, data) {
  if (data?.error) return data.error
  try {
    const ctx = fnErr?.context
    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.json()
      if (body?.error) return body.error
    }
  } catch { /* fall through */ }
  return fnErr?.message || 'unknown error'
}

// Pull a usable contact email out of an order. The buyer can be:
//   - A guest (orders.guest_email is set)
//   - A logged-in user who entered their email at checkout (often stashed in
//     shipping_address.email by the checkout flow)
// Returns null if neither is present.
function contactEmailFor(order) {
  if (!order) return null
  if (order.guest_email) return order.guest_email
  const addr = order.shipping_address
  if (addr && typeof addr === 'object' && addr.email) return addr.email
  return null
}

// Customer display name. Falls back to profile display_name, then a shipping
// address name field, then "Guest" / "—".
function customerNameFor(order) {
  if (!order) return '—'
  if (order.customer?.display_name) return order.customer.display_name
  const addr = order.shipping_address
  if (addr && typeof addr === 'object') {
    if (addr.name) return addr.name
    if (addr.full_name) return addr.full_name
    if (addr.first_name || addr.last_name) return [addr.first_name, addr.last_name].filter(Boolean).join(' ')
  }
  return order.guest_email ? 'Guest' : '—'
}

// Render a shipping_address jsonb in a human-readable way. Supports a few
// common shapes (Stripe-style, plain object).
function formatAddress(addr) {
  if (!addr || typeof addr !== 'object') return null
  const line1 = addr.line1 || addr.address_line1 || addr.street1
  const line2 = addr.line2 || addr.address_line2 || addr.street2
  const city = addr.city || addr.town
  const state = addr.state || addr.region || addr.province
  const postal = addr.postal_code || addr.zip || addr.postcode
  const country = addr.country
  const lines = []
  if (line1) lines.push(line1)
  if (line2) lines.push(line2)
  const cityLine = [city, state, postal].filter(Boolean).join(', ')
  if (cityLine) lines.push(cityLine)
  if (country) lines.push(country)
  return lines.length ? lines : null
}

function toIsoDate(d) {
  if (!d) return ''
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toISOString().slice(0, 10)
}

// Build a CSV string from the visible rows. Quotes fields containing commas,
// quotes, or newlines per RFC 4180.
function rowsToCsv(items) {
  const headers = ['Order ID', 'Date', 'Product', 'Variant', 'Qty', 'Unit Price', 'Amount', 'Payment Status', 'Fulfillment', 'Tracking', 'Customer', 'Email', 'Shipping Address']
  const escape = (v) => {
    if (v == null) return ''
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [headers.map(escape).join(',')]
  for (const it of items) {
    const order = it.orders
    const amount = (it.quantity * it.unit_price).toFixed(2)
    const variant = [it.size_label, it.swatch_name].filter(Boolean).join(' · ')
    const date = order?.created_at ? new Date(order.created_at).toISOString().slice(0, 10) : ''
    const addr = order?.shipping_address
    const addrStr = formatAddress(addr)?.join(' / ') ?? ''
    const email = contactEmailFor(order) ?? ''
    const customer = customerNameFor(order)
    lines.push([
      order?.id ?? '', date, it.products?.label ?? '', variant, it.quantity, it.unit_price, amount,
      order?.status ?? '', it.fulfillment_status ?? 'unfulfilled', it.tracking_number ?? '',
      customer, email, addrStr,
    ].map(escape).join(','))
  }
  return lines.join('\n')
}

function downloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export default function OrdersPage({ onNavigate }) {
  const { user }  = useAuth()
  const t         = useTheme()
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState('all')
  const [search,  setSearch]  = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [expanded, setExpanded] = useState(null)
  const [tracking, setTracking] = useState({}) // orderId → tracking number input
  const [notes,    setNotes]    = useState({}) // itemId → in-progress note draft
  const [noteSaved, setNoteSaved] = useState({}) // itemId → transient "Saved" flash
  const [uploading, setUploading] = useState({}) // itemId → currently uploading
  const [sellerName, setSellerName] = useState('')
  const [labelPrinter, setLabelPrinter] = useState('')
  const [docPrinter,   setDocPrinter]   = useState('')
  const [selected, setSelected]     = useState(() => new Set())
  const [bulkTracking, setBulkTracking] = useState('')
  const [bulkBusy,     setBulkBusy]     = useState(false)
  const [bulkCombine,  setBulkCombine]  = useState(false)
  // Session tracking: order_item ids whose label was generated/applied during
  // the current page session. Counter ticks up on every label; click the
  // session bar buttons to print all session labels/slips at once.
  const [sessionItemIds, setSessionItemIds] = useState(() => new Set())
  const [sessionPrintedIds, setSessionPrintedIds] = useState(() => new Set())
  // One uuid per page session — stamped onto every order_item this session
  // labels. Powers the 'Past sessions' history view across page reloads.
  // useState so 'Clear session' can rotate to a fresh uuid for new labels.
  const [sessionUuid, setSessionUuid] = useState(() => crypto.randomUUID())

  async function markSessionItem(itemId) {
    setSessionItemIds(prev => {
      const next = new Set(prev)
      next.add(itemId)
      return next
    })
    // Stamp the session id on the row (persists across reloads via the
    // existing seller-update RLS policy) AND update the local row state
    // so the History panel reflects the current session immediately.
    setRows(prev => prev.map(r => r.id === itemId ? { ...r, label_session_id: sessionUuid } : r))
    supabase.from('order_items').update({ label_session_id: sessionUuid }).eq('id', itemId)
      .then(({ error }) => { if (error) console.warn('[session stamp]', error.message) })
  }

  function rotateSession() {
    // 'Clear session' starts a new session for future labels. Past sessions in
    // the DB are unchanged — they still appear in the history panel.
    setSessionUuid(crypto.randomUUID())
    setSessionItemIds(new Set())
    setSessionPrintedIds(new Set())
    showToast('info', 'Session reset — next label starts a new session')
  }

  // Warn the seller if they try to leave the page with unprinted session
  // labels. Triggered by the browser-native beforeunload prompt (text is
  // ignored by modern browsers; presence of a returnValue is enough to
  // make the browser show its own confirmation).
  useEffect(() => {
    const unprinted = [...sessionItemIds].filter(id => !sessionPrintedIds.has(id))
    if (!unprinted.length) return undefined
    const handler = e => {
      e.preventDefault()
      e.returnValue = ''
      return ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [sessionItemIds, sessionPrintedIds])
  const [actionPrompt, setActionPrompt] = useState(null) // { type: 'cancel'|'escalate', orderId, reason }
  // Column sort: default by date desc. Click a header to switch column /
  // flip direction. 'date' uses label_purchased_at when available (ship
  // date) and falls back to order created_at.
  const [sort, setSort] = useState({ col: 'date', dir: 'desc' })

  function toggleSort(col) {
    setSort(prev => prev.col === col
      ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { col, dir: 'desc' })
  }
  const [toast, setToast] = useState(null) // { kind: 'success'|'error'|'info', message }

  function showToast(kind, message) {
    setToast({ kind, message, id: Date.now() })
    setTimeout(() => setToast(t => (t && t.message === message) ? null : t), 4500)
  }

  useEffect(() => {
    if (!user) { setSellerName(''); return }
    supabase.from('profiles').select('display_name, label_printer_name, document_printer_name').eq('id', user.id).single()
      .then(({ data }) => {
        setSellerName(data?.display_name || user.email || '')
        setLabelPrinter(data?.label_printer_name || '')
        setDocPrinter(data?.document_printer_name || '')
      })
  }, [user])

  useEffect(() => {
    if (!user) return
    async function load() {
      setLoading(true)
      const { data: products } = await supabase
        .from('products').select('id').eq('seller_id', user.id)
      const productIds = (products || []).map(p => p.id)
      if (!productIds.length) { setRows([]); setLoading(false); return }

      const { data } = await supabase
        .from('order_items')
        .select(`
          id, ${ORDER_ITEM_MONEY_COLS}, size_label, swatch_name, created_at,
          fulfillment_status, tracking_number, seller_note,
          pre_ship_photo_path, pre_ship_photo_uploaded_at,
          label_url, shipping_carrier, shipping_service, shipping_cost_cents, label_purchased_at, label_session_id,
          products(label, weight_oz, length_in, width_in, height_in, product_images(storage_path, is_primary)),
          orders(id, status, total_cents, created_at, shipping_address, guest_email, user_id,
                 buyer_mood, buyer_room_name, estimated_delivery_days,
                 escalated_at, escalation_note, cancelled_at, cancellation_reason,
                 refunded_at, refund_amount_cents, stripe_refund_id, refund_reason,
                 customer:profiles!orders_user_id_fkey(display_name))
        `)
        .in('product_id', productIds)
        .order('created_at', { ascending: false })

      setRows(normalizeOrderItems(data || []))
      setLoading(false)
    }
    load()
  }, [user])

  const [labelBusy, setLabelBusy] = useState({})
  const [fulfillBusy, setFulfillBusy] = useState({})
  const [actionBusy, setActionBusy] = useState(false)

  // Ship all unshipped items for a given buyer (the cluster) under one label.
  // Generates a label on the first item, then copies tracking + label_url to
  // every other item in the cluster and marks them all shipped. The seller
  // physically pays for ONE Shippo label and ships ONE box.
  async function shipClusterTogether(buyerKey) {
    const clusterItems = rows.filter(r => {
      const o = r.orders
      if (!o || o.status !== 'paid') return false
      if (r.fulfillment_status === 'shipped' || r.fulfillment_status === 'delivered') return false
      if (r.label_url) return false
      return buyerKeyFor(o) === buyerKey
    })
    if (clusterItems.length < 2) {
      showToast('error', 'Not enough unshipped orders in this cluster.')
      return
    }

    const firstItem = clusterItems[0]
    setLabelBusy(prev => ({ ...prev, [firstItem.id]: true }))

    const { data, error } = await supabase.functions.invoke('create-shipping-label', {
      body: { orderItemId: firstItem.id },
    })
    setLabelBusy(prev => { const { [firstItem.id]: _, ...rest } = prev; return rest })
    if (error || data?.error) {
      const real = await readEdgeError(error, data)
      showToast('error', `Bundle label failed: ${real}`)
      return
    }

    const restIds = clusterItems.slice(1).map(r => r.id)
    if (restIds.length) {
      const { error: bulkErr } = await supabase.from('order_items')
        .update({
          tracking_number:       data.trackingNumber,
          label_url:             data.labelUrl,
          shipping_carrier:      data.carrier,
          shipping_service:      data.service,
          shipping_cost_cents:   Math.round(parseFloat(data.cost) * 100),
          fulfillment_status:    'shipped',
          label_purchased_at:    new Date().toISOString(),
        })
        .in('id', restIds)
      if (bulkErr) {
        showToast('error', `Label printed for first order but couldn't propagate. Reconcile manually.`)
        return
      }
    }

    const updatedAt = new Date().toISOString()
    setRows(prev => prev.map(r => clusterItems.some(ci => ci.id === r.id)
      ? {
          ...r,
          tracking_number: data.trackingNumber,
          label_url: data.labelUrl,
          shipping_carrier: data.carrier,
          shipping_service: data.service,
          shipping_cost_cents: Math.round(parseFloat(data.cost) * 100),
          fulfillment_status: 'shipped',
          label_purchased_at: updatedAt,
        }
      : r))
    if (data.labelUrl) window.open(data.labelUrl, '_blank', 'noopener')
    showToast('success', `Bundled ${clusterItems.length} orders · ${data.carrier} · $${parseFloat(data.cost).toFixed(2)}`)
  }

  async function generateLabel(itemId) {
    setLabelBusy(prev => ({ ...prev, [itemId]: true }))
    const r = rows.find(row => row.id === itemId)
    const p = r?.products
    const qty = r?.quantity ?? 1
    const parcel = p ? {
      length: p.length_in ? String(p.length_in) : '12',
      width:  p.width_in  ? String(p.width_in)  : '9',
      height: p.height_in ? String(p.height_in) : '3',
      distance_unit: 'in',
      weight: String(Math.max((p.weight_oz ?? 16) * qty, 1)),
      mass_unit: 'oz',
    } : undefined
    const { data, error } = await supabase.functions.invoke('create-shipping-label', {
      body: { orderItemId: itemId, parcel },
    })
    setLabelBusy(prev => { const { [itemId]: _, ...rest } = prev; return rest })
    if (error || data?.error) {
      const real = await readEdgeError(error, data)
      showToast('error', `Label failed: ${real}`)
      return
    }
    markSessionItem(itemId)
    if (data.labelUrl) window.open(data.labelUrl, '_blank', 'noopener')
    showToast('success', `Label printed · ${data.carrier} · $${parseFloat(data.cost).toFixed(2)}`)
    setRows(prev => prev.map(r => r.id === itemId
      ? {
          ...r,
          tracking_number: data.trackingNumber,
          label_url: data.labelUrl,
          shipping_carrier: data.carrier,
          shipping_service: data.service,
          shipping_cost_cents: Math.round(parseFloat(data.cost) * 100),
          fulfillment_status: 'shipped',
        }
      : r))
  }

  async function markFulfillment(itemId, status) {
    if (fulfillBusy[itemId]) return
    setFulfillBusy(prev => ({ ...prev, [itemId]: true }))
    try {
      // Mark Delivered fires the buyer's "It made it." email as a side
      // effect, so route through the mark-delivered edge function instead
      // of a direct UPDATE. Other fulfillment_status transitions stay on
      // the direct-update path — they don't trigger any email.
      if (status === 'delivered') {
        const { data, error } = await supabase.functions.invoke('mark-delivered', {
          body: { orderItemId: itemId },
        })
        if (error || data?.error) {
          const real = await readEdgeError(error, data)
          showToast('error', `Couldn't mark delivered: ${real}`)
          return
        }
      } else {
        const { error } = await supabase.from('order_items').update({ fulfillment_status: status }).eq('id', itemId)
        if (error) {
          showToast('error', `Couldn't update status: ${error.message}`)
          return
        }
      }
      setRows(prev => prev.map(r => r.id === itemId ? { ...r, fulfillment_status: status } : r))
    } finally {
      setFulfillBusy(prev => ({ ...prev, [itemId]: false }))
    }
  }

  async function uploadPreShipPhoto(itemId, file) {
    if (!file || !user) return
    setUploading(prev => ({ ...prev, [itemId]: true }))
    const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase()
    const path = `${user.id}/${itemId}.${ext}`
    const { error: upErr } = await supabase.storage.from('order-photos').upload(path, file, { upsert: true, contentType: file.type })
    if (upErr) {
      console.warn('[pre-ship upload]', upErr.message)
      setUploading(prev => { const { [itemId]: _, ...rest } = prev; return rest })
      return
    }
    await supabase.from('order_items')
      .update({ pre_ship_photo_path: path, pre_ship_photo_uploaded_at: new Date().toISOString() })
      .eq('id', itemId)
    setRows(prev => prev.map(r => r.id === itemId
      ? { ...r, pre_ship_photo_path: path, pre_ship_photo_uploaded_at: new Date().toISOString() }
      : r))
    setUploading(prev => { const { [itemId]: _, ...rest } = prev; return rest })
  }

  async function removePreShipPhoto(itemId, currentPath) {
    if (!user) return
    if (currentPath) {
      await supabase.storage.from('order-photos').remove([currentPath])
    }
    await supabase.from('order_items')
      .update({ pre_ship_photo_path: null, pre_ship_photo_uploaded_at: null })
      .eq('id', itemId)
    setRows(prev => prev.map(r => r.id === itemId
      ? { ...r, pre_ship_photo_path: null, pre_ship_photo_uploaded_at: null }
      : r))
  }

  // Pre-ship photo URLs come from the now-private order-photos bucket.
  // Each PreShipPhoto component calls useSignedOrderPhoto with its row's
  // path so RLS gates whether the buyer/seller can read it.

  function toggleSelect(itemId, checked) {
    setSelected(prev => {
      const next = new Set(prev)
      if (checked) next.add(itemId)
      else next.delete(itemId)
      return next
    })
  }

  function toggleSelectAll(visibleIds, checked) {
    setSelected(prev => {
      const next = new Set(prev)
      for (const id of visibleIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function clearSelection() { setSelected(new Set()) }

  async function bulkMarkShipped() {
    const trimmed = bulkTracking.trim()
    if (!selected.size) { showToast('error', 'Nothing selected'); return }
    const ids = [...selected]
    setBulkBusy(true)

    // Manual-tracking path: stamp the same tracking + shipped status on all
    // selected. Used when sellers ship outside Shippo (e.g. carried tracking).
    if (trimmed) {
      const { error } = await supabase.from('order_items')
        .update({ tracking_number: trimmed, fulfillment_status: 'shipped' })
        .in('id', ids)
      setBulkBusy(false)
      if (error) { showToast('error', `Bulk ship failed: ${error.message}`); return }
      setRows(prev => prev.map(r => ids.includes(r.id)
        ? { ...r, tracking_number: trimmed, fulfillment_status: 'shipped' }
        : r))
      setBulkTracking('')
      clearSelection()
      showToast('success', `Shipped ${ids.length} item${ids.length === 1 ? '' : 's'} with tracking ${trimmed}`)
      return
    }

    const targetIds = ids.filter(id => !rows.find(r => r.id === id)?.label_url)
    const skipped = ids.length - targetIds.length

    // COMBINE path: generate ONE Shippo label, apply to every selected item.
    // The seller physically packs everything into one box, prints one label.
    if (bulkCombine) {
      if (targetIds.length < 1) {
        setBulkBusy(false)
        showToast('info', 'All selected items already have labels')
        return
      }

      // Same-address guard: if items are going to different addresses, ONE
      // label doesn't make sense (you can't ship to two places in one box).
      // Warn before proceeding so the seller doesn't accidentally label and
      // pay for the wrong destination.
      const addrKeys = new Set(targetIds.map(id => {
        const o = rows.find(r => r.id === id)?.orders
        const a = o?.shipping_address
        if (!a) return null
        return `${a.line1 ?? ''}|${a.city ?? ''}|${a.state ?? ''}|${a.postal_code ?? ''}`.toLowerCase()
      }).filter(Boolean))
      if (addrKeys.size > 1) {
        setBulkBusy(false)
        const proceed = confirm(
          `⚠️ The selected orders ship to ${addrKeys.size} different addresses.\n\n` +
          `'One box' bundles them all under a single label going to ONE address — the first selected order's destination. ` +
          `The other recipients will not receive their items.\n\n` +
          `If they actually go to different places, uncheck 'One box' so each gets its own label.\n\n` +
          `Continue anyway?`
        )
        if (!proceed) return
        setBulkBusy(true)
      }

      // Sum the parcel for the whole bundle. Each item's weight is multiplied
      // by quantity. Box dimensions take the max of each dimension across all
      // items — rough but reasonable; the seller knows the actual box size.
      let totalOz = 0
      let maxL = 0, maxW = 0, maxH = 0
      let hasAnyDims = false
      for (const id of targetIds) {
        const r = rows.find(row => row.id === id)
        const p = r?.products
        if (!p) continue
        const qty = r.quantity ?? 1
        if (p.weight_oz)  totalOz += p.weight_oz * qty
        if (p.length_in)  { maxL = Math.max(maxL, parseFloat(p.length_in));  hasAnyDims = true }
        if (p.width_in)   { maxW = Math.max(maxW, parseFloat(p.width_in));   hasAnyDims = true }
        if (p.height_in)  { maxH = Math.max(maxH, parseFloat(p.height_in));  hasAnyDims = true }
      }
      const parcel = {
        length: hasAnyDims && maxL ? String(maxL) : '12',
        width:  hasAnyDims && maxW ? String(maxW) : '9',
        height: hasAnyDims && maxH ? String(maxH) : '3',
        distance_unit: 'in',
        weight: String(Math.max(totalOz || 16, 1)),
        mass_unit: 'oz',
      }

      const firstId = targetIds[0]
      const { data, error: fnErr } = await supabase.functions.invoke('create-shipping-label', {
        body: { orderItemId: firstId, parcel },
      })
      if (fnErr || data?.error) {
        setBulkBusy(false)
        showToast('error', `Combined label failed: ${data?.error || fnErr?.message || 'unknown'}`)
        return
      }
      // Propagate the same tracking + label to every other selected item.
      const restIds = targetIds.slice(1)
      if (restIds.length) {
        const { error: bulkErr } = await supabase.from('order_items')
          .update({
            tracking_number:     data.trackingNumber,
            label_url:           data.labelUrl,
            shipping_carrier:    data.carrier,
            shipping_service:    data.service,
            shipping_cost_cents: Math.round(parseFloat(data.cost) * 100),
            fulfillment_status:  'shipped',
            label_purchased_at:  new Date().toISOString(),
          })
          .in('id', restIds)
        if (bulkErr) {
          setBulkBusy(false)
          showToast('error', `Label bought but couldn't propagate. Reconcile manually.`)
          return
        }
      }
      setRows(prev => prev.map(r => targetIds.includes(r.id)
        ? {
            ...r,
            tracking_number: data.trackingNumber,
            label_url: data.labelUrl,
            shipping_carrier: data.carrier,
            shipping_service: data.service,
            shipping_cost_cents: Math.round(parseFloat(data.cost) * 100),
            fulfillment_status: 'shipped',
            label_purchased_at: new Date().toISOString(),
          }
        : r))
      targetIds.forEach(markSessionItem)
      if (data.labelUrl) window.open(data.labelUrl, '_blank', 'noopener')
      setBulkBusy(false)
      setBulkCombine(false)
      clearSelection()
      showToast('success', `Bundled ${targetIds.length} orders · ${data.carrier} · $${parseFloat(data.cost).toFixed(2)}`)
      return
    }

    // SEPARATE path: per-item label via Shippo (in parallel). Each gets its
    // own tracking and PDF. First label PDF opens automatically. Each parcel
    // is sized to that item's product (weight × qty), so postage is accurate
    // for heavier items.
    const results = await Promise.all(targetIds.map(itemId => {
      const r = rows.find(row => row.id === itemId)
      const p = r?.products
      const qty = r?.quantity ?? 1
      const parcel = p ? {
        length: p.length_in ? String(p.length_in) : '12',
        width:  p.width_in  ? String(p.width_in)  : '9',
        height: p.height_in ? String(p.height_in) : '3',
        distance_unit: 'in',
        weight: String(Math.max((p.weight_oz ?? 16) * qty, 1)),
        mass_unit: 'oz',
      } : undefined
      return supabase.functions.invoke('create-shipping-label', { body: { orderItemId: itemId, parcel } })
        .then(res => ({ itemId, data: res.data, error: res.error }))
    }))

    const succeeded = results.filter(r => r.data && !r.data.error && !r.error)
    const failed    = results.filter(r => !r.data || r.data?.error || r.error)

    if (succeeded.length) {
      const updateMap = new Map(succeeded.map(r => [r.itemId, r.data]))
      setRows(prev => prev.map(row => {
        const data = updateMap.get(row.id)
        if (!data) return row
        return {
          ...row,
          tracking_number: data.trackingNumber,
          label_url: data.labelUrl,
          shipping_carrier: data.carrier,
          shipping_service: data.service,
          shipping_cost_cents: Math.round(parseFloat(data.cost) * 100),
          fulfillment_status: 'shipped',
          label_purchased_at: new Date().toISOString(),
        }
      }))
      succeeded.forEach(r => markSessionItem(r.itemId))
      const firstUrl = succeeded[0]?.data?.labelUrl
      if (firstUrl) window.open(firstUrl, '_blank', 'noopener')
    }

    setBulkBusy(false)
    clearSelection()

    const bits = []
    if (succeeded.length) bits.push(`${succeeded.length} label${succeeded.length === 1 ? '' : 's'} generated`)
    if (failed.length)    bits.push(`${failed.length} failed`)
    if (skipped)          bits.push(`${skipped} already labeled`)
    if (succeeded.length && !failed.length) showToast('success', bits.join(' · '))
    else if (succeeded.length) showToast('info', bits.join(' · '))
    else showToast('error', failed[0]?.data?.error || failed[0]?.error?.message || 'All labels failed')
  }

  async function bulkMarkStatus(status) {
    if (!selected.size) { showToast('error', 'Nothing selected'); return }
    setBulkBusy(true)
    const ids = [...selected]
    const { error } = await supabase.from('order_items').update({ fulfillment_status: status }).in('id', ids)
    setBulkBusy(false)
    if (error) { showToast('error', `Update failed: ${error.message}`); return }
    setRows(prev => prev.map(r => ids.includes(r.id) ? { ...r, fulfillment_status: status } : r))
    clearSelection()
    showToast('success', `Marked ${ids.length} as ${status}`)
  }

  async function confirmCancelOrder(orderId, reason) {
    setActionBusy(true)
    try {
      const { error } = await supabase.rpc('seller_cancel_order', { p_order_id: orderId, p_reason: reason || null })
      if (error) { console.warn('[cancel]', error.message); return }
      const now = new Date().toISOString()
      setRows(prev => prev.map(r => r.orders?.id === orderId
        ? { ...r, orders: { ...r.orders, status: 'cancelled', cancelled_at: now, cancellation_reason: reason || null } }
        : r))
      setActionPrompt(null)
    } finally { setActionBusy(false) }
  }

  async function confirmEscalateOrder(orderId, note) {
    setActionBusy(true)
    try {
      const { error } = await supabase.rpc('seller_escalate_order', { p_order_id: orderId, p_note: note || null })
      if (error) { console.warn('[escalate]', error.message); return }
      const now = new Date().toISOString()
      setRows(prev => prev.map(r => r.orders?.id === orderId
        ? { ...r, orders: { ...r.orders, escalated_at: now, escalation_note: note || null } }
        : r))
      setActionPrompt(null)
    } finally { setActionBusy(false) }
  }

  async function confirmRefundOrder(orderId, reason) {
    setActionBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('refund-order', {
        body: { orderId, reason: reason || null },
      })
      if (error || data?.error) {
        const msg = data?.error || error?.message || 'Refund failed'
        console.warn('[refund]', msg)
        alert(`Refund failed: ${msg}`)
        return
      }
      const now = new Date().toISOString()
      setRows(prev => prev.map(r => r.orders?.id === orderId
        ? { ...r, orders: { ...r.orders, status: 'refunded', refunded_at: now, refund_amount_cents: data.amountCents, stripe_refund_id: data.refundId, refund_reason: reason || null } }
        : r))
      setActionPrompt(null)
    } finally { setActionBusy(false) }
  }

  async function clearEscalation(orderId) {
    const { error } = await supabase.rpc('seller_clear_escalation', { p_order_id: orderId })
    if (error) { console.warn('[clear-escalation]', error.message); return }
    setRows(prev => prev.map(r => r.orders?.id === orderId
      ? { ...r, orders: { ...r.orders, escalated_at: null, escalation_note: null } }
      : r))
  }

  function bulkPrintSlips() {
    if (!selected.size) { showToast('error', 'Nothing selected'); return }
    // Group by tracking_number so bundled orders (sharing one tracking) print
    // as ONE consolidated slip. Items without tracking fall back to their
    // own order grouping.
    const groups = new Map() // groupKey -> array of order_item rows
    for (const id of selected) {
      const r = rows.find(row => row.id === id)
      if (!r) continue
      const key = r.tracking_number ? `trk:${r.tracking_number}` : `ord:${r.orders?.id ?? id}`
      const list = groups.get(key) || []
      list.push(r)
      groups.set(key, list)
    }
    const opened = printConsolidatedSlips([...groups.values()])
    if (opened === false) {
      showToast('error', 'Popup blocked — allow popups for this site')
    }
  }

  // Open a print-window of N label PDFs, each on its own 4x6 page. Auto-fires
  // window.print() once all iframes load.
  function printLabelsByUrls(labelUrls) {
    if (!labelUrls?.length) {
      showToast('error', 'No labels to print')
      return
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Labels — ${labelUrls.length} of them</title>
      <style>
        body { margin: 0; padding: 0; font-family: system-ui, sans-serif; background: #fff; }
        .printer-hint { position: sticky; top: 0; background: #ece4ff; border-bottom: 1px solid #b4a0e0; padding: 10px 16px; font-size: 13px; color: #4a3a7a; }
        .printer-hint strong { color: #2a1a5a; }
        .label-page { width: 4in; height: 6in; page-break-after: always; overflow: hidden; }
        .label-page:last-child { page-break-after: auto; }
        iframe { width: 100%; height: 100%; border: 0; }
        @media print {
          body { margin: 0; padding: 0; }
          .printer-hint { display: none; }
          @page { size: 4in 6in; margin: 0; }
        }
      </style></head><body>
      ${labelPrinter ? `<div class="printer-hint">🏷️ Print to: <strong>${escapeHtml(labelPrinter)}</strong> · Page size 4×6in. Your browser remembers the last printer per page size — pick this one once and it sticks.</div>` : ''}
      ${labelUrls.map(u => `<div class="label-page"><iframe src="${escapeHtml(u)}"></iframe></div>`).join('')}
      <script>
        let loaded = 0
        const frames = document.querySelectorAll('iframe')
        frames.forEach(f => f.addEventListener('load', () => {
          loaded += 1
          if (loaded === frames.length) {
            setTimeout(() => window.print(), 600)
          }
        }))
      </script>
      </body></html>`
    const w = window.open('', '_blank', 'width=820,height=900')
    if (!w) { showToast('error', 'Popup blocked — allow popups for this site'); return }
    w.document.write(html)
    w.document.close()
    showToast('success', `Opened ${labelUrls.length} label${labelUrls.length === 1 ? '' : 's'} for printing`)
  }

  function bulkPrintLabels() {
    if (!selected.size) { showToast('error', 'Nothing selected'); return }
    const urls = [...new Set([...selected].map(id => rows.find(r => r.id === id)?.label_url).filter(Boolean))]
    if (!urls.length) { showToast('error', 'None of the selected items have labels yet — Ship All first'); return }
    printLabelsByUrls(urls)
  }

  function printSessionLabels() {
    const items = [...sessionItemIds].map(id => rows.find(r => r.id === id)).filter(Boolean)
    const urls = [...new Set(items.map(r => r.label_url).filter(Boolean))]
    if (!urls.length) { showToast('info', 'No labels generated this session yet'); return }
    printLabelsByUrls(urls)
    // Mark these as printed — the beforeunload warning will stop firing once
    // every session item has been opened for print at least once.
    setSessionPrintedIds(prev => {
      const next = new Set(prev)
      items.forEach(r => next.add(r.id))
      return next
    })
  }

  function printSessionSlips() {
    const items = [...sessionItemIds].map(id => rows.find(r => r.id === id)).filter(Boolean)
    if (!items.length) { showToast('info', 'Nothing in this session yet'); return }
    const groups = new Map()
    for (const r of items) {
      const key = r.tracking_number ? `trk:${r.tracking_number}` : `ord:${r.orders?.id ?? r.id}`
      const list = groups.get(key) || []
      list.push(r)
      groups.set(key, list)
    }
    const opened = printConsolidatedSlips([...groups.values()])
    if (opened === false) showToast('error', 'Popup blocked — allow popups for this site')
  }

  // Render the inner body of a single slip — no doctype/head/script. Used to
  // assemble multi-slip print docs by concatenating with a page-break div
  // between each entry.
  function renderSlipBody(orderId) {
    const orderRows = rows.filter(r => r.orders?.id === orderId)
    if (!orderRows.length) return ''
    const order = orderRows[0].orders
    const customer = customerNameFor(order)
    const addr = formatAddress(order?.shipping_address) ?? []
    const created = order?.created_at ? new Date(order.created_at).toLocaleDateString() : ''
    const itemsHtml = orderRows.map(r => {
      const label = r.products?.label ?? '—'
      const variant = [r.size_label, r.swatch_name].filter(Boolean).join(' · ')
      const lineTotal = ((r.quantity ?? 0) * (r.unit_price ?? 0)).toFixed(2)
      return `
        <tr>
          <td>${escapeHtml(label)}${variant ? `<br><span class="dim">${escapeHtml(variant)}</span>` : ''}</td>
          <td class="num">${r.quantity ?? 0}</td>
          <td class="num">$${(r.unit_price ?? 0).toFixed(2)}</td>
          <td class="num">$${lineTotal}</td>
        </tr>`
    }).join('')
    const total = orderRows.reduce((sum, r) => sum + (r.quantity ?? 0) * (r.unit_price ?? 0), 0).toFixed(2)
    return `
      <section class="slip">
        <div class="brand">DaydreamDwelling</div>
        <h1>Packing Slip</h1>
        <div class="row">
          <div class="col">
            <div class="label">Order ID</div>
            <div class="value" style="font-family:ui-monospace,monospace;font-size:12px">${escapeHtml(orderId)}</div>
            <div class="label" style="margin-top:10px">Date</div>
            <div class="value">${escapeHtml(created)}</div>
          </div>
          <div class="col">
            <div class="label">Ship To</div>
            <div class="value">${escapeHtml(customer)}<br>${addr.map(escapeHtml).join('<br>')}</div>
          </div>
        </div>
        <table>
          <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th></tr></thead>
          <tbody>
            ${itemsHtml}
            <tr class="total-row"><td colspan="3" class="num">Subtotal</td><td class="num">$${total}</td></tr>
          </tbody>
        </table>
        <div class="footer">
          ${sellerName ? `Packed with care by <strong>${escapeHtml(sellerName)}</strong><br>` : ''}
          daydreamdwelling.com · Questions? Reply to your order confirmation email.
        </div>
      </section>`
  }

  // Open one printable window containing any number of packing slips, each
  // on its own page via CSS page-break-after. Browsers only honor one
  // window.open() per click, so bulk printing must stay in a single doc.
  function printPackingSlips(orderIds) {
    if (!orderIds?.length) return
    const bodies = orderIds.map(renderSlipBody).filter(Boolean).join(
      '<div class="page-break"></div>'
    )
    const title = orderIds.length === 1
      ? `Packing Slip — ${escapeHtml(orderIds[0].slice(0, 8))}`
      : `Packing Slips — ${orderIds.length} orders`
    const hintBanner = docPrinter
      ? `<div class="printer-hint">🖨 Print to: <strong>${escapeHtml(docPrinter)}</strong> · Letter size paper.</div>`
      : ''
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>
        body { font-family: system-ui, sans-serif; color: #1a1a2e; padding: 32px 40px; max-width: 720px; margin: 0 auto; }
        h1 { font-size: 24px; margin: 0 0 4px; }
        .brand { font-size: 12px; color: #7a6ca6; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 24px; }
        .row { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
        .col { flex: 1; }
        .label { font-size: 10px; color: #9a8fb0; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 2px; }
        .value { font-size: 13px; line-height: 1.5; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0 18px; }
        th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #e4e0ec; font-size: 13px; }
        th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.6px; color: #9a8fb0; }
        .num { text-align: right; }
        .total-row td { border-bottom: none; font-weight: 700; padding-top: 14px; }
        .dim { color: #9a8fb0; font-size: 11px; }
        .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e4e0ec; font-size: 11px; color: #7a6ca6; text-align: center; line-height: 1.6; }
        .slip { page-break-inside: avoid; }
        .page-break { page-break-after: always; height: 0; }
        .printer-hint { background: #ece4ff; border: 1px solid #b4a0e0; border-radius: 8px; padding: 10px 16px; font-size: 13px; color: #4a3a7a; margin-bottom: 24px; }
        .printer-hint strong { color: #2a1a5a; }
        @media screen { .page-break { border-top: 2px dashed #d4ccea; margin: 40px 0; } }
        @media print {
          body { padding: 12px 20px; }
          .page-break { border: none; margin: 0; }
          .printer-hint { display: none; }
          @page { size: letter; margin: 0.5in; }
        }
      </style></head><body>
      ${hintBanner}
      ${bodies}
      <script>window.onload = () => { window.print(); };</script>
      </body></html>`
    const w = window.open('', '_blank', 'width=820,height=900')
    if (!w) return false
    w.document.write(html)
    w.document.close()
    return true
  }

  // Single-order entry point (kept for the per-order "🖨 Print Packing Slip"
  // button in the expanded detail view).
  function printPackingSlip(orderId) {
    printPackingSlips([orderId])
  }

  // ── Combined slip + label print ──────────────────────────────────────
  // Opens one window with the packing slip on letter paper, then the
  // shipping label on 4×6. The browser print dialog handles page breaks.
  function printSlipAndLabel(orderId, labelUrl) {
    if (!orderId || !labelUrl) { showToast('error', 'Need both a packing slip and a label'); return }
    const slipBody = renderSlipBody(orderId)
    if (!slipBody) { showToast('error', 'Could not render packing slip'); return }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Slip + Label</title>
      <style>
        body { font-family: system-ui, sans-serif; color: #1a1a2e; padding: 32px 40px; max-width: 720px; margin: 0 auto; }
        h1 { font-size: 24px; margin: 0 0 4px; }
        .brand { font-size: 12px; color: #7a6ca6; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 24px; }
        .row { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
        .col { flex: 1; }
        .label { font-size: 10px; color: #9a8fb0; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 2px; }
        .value { font-size: 13px; line-height: 1.5; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0 18px; }
        th, td { padding: 8px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #e8e4f0; }
        th { font-size: 10px; color: #7a6ca6; text-transform: uppercase; letter-spacing: 0.6px; }
        .num { text-align: right; }
        .dim { color: #9a8fb0; font-size: 11px; }
        .total-row td { border-top: 2px solid #c8b8ee; font-weight: 700; }
        .footer { margin-top: 18px; font-size: 11px; color: #7a6ca6; line-height: 1.6; }
        .slip { margin-bottom: 24px; }
        .label-section { page-break-before: always; text-align: center; padding: 16px 0; }
        .label-section iframe { width: 4in; height: 6in; border: 1px solid #ccc; }
        .printer-hint { position: sticky; top: 0; background: #ece4ff; border-bottom: 1px solid #b4a0e0; padding: 10px 16px; font-size: 13px; color: #4a3a7a; }
        .printer-hint strong { color: #2a1a5a; }
        @media print { .printer-hint { display: none; } @page { margin: 0.5in; } .label-section { page-break-before: always; } .label-section iframe { width: 4in; height: 6in; } }
      </style></head><body>
      <div class="printer-hint">📋 Page 1: Packing Slip (letter paper) · Page 2: Shipping Label (4×6). Print both, then pack.</div>
      ${slipBody}
      <div class="label-section">
        <p style="font-size:12px;color:#7a6ca6;margin:0 0 8px;">Shipping Label — print on 4×6 label paper</p>
        <iframe src="${escapeHtml(labelUrl)}"></iframe>
      </div>
      <script>
        const frame = document.querySelector('.label-section iframe')
        frame.addEventListener('load', () => setTimeout(() => window.print(), 600))
      </script>
      </body></html>`
    const w = window.open('', '_blank', 'width=820,height=900')
    if (!w) { showToast('error', 'Popup blocked — allow popups for this site'); return }
    w.document.write(html)
    w.document.close()
    showToast('success', 'Opened slip + label for printing')
  }

  // Render a packing slip body from a list of order_item rows (instead of by
  // order_id). Used when we want to consolidate items across orders that
  // share a tracking number into one slip.
  function renderSlipBodyFromItems(itemRows) {
    if (!itemRows?.length) return ''
    // All items in the group share the destination (validated by caller via
    // tracking_number grouping), so use the first item's order for context.
    const order = itemRows[0].orders
    const orderId = order?.id ?? ''
    const tracking = itemRows[0].tracking_number || null
    const customer = customerNameFor(order)
    const addr = formatAddress(order?.shipping_address) ?? []
    const created = order?.created_at ? new Date(order.created_at).toLocaleDateString() : ''
    const itemsHtml = itemRows.map(r => {
      const label = r.products?.label ?? '—'
      const variant = [r.size_label, r.swatch_name].filter(Boolean).join(' · ')
      const lineTotal = ((r.quantity ?? 0) * (r.unit_price ?? 0)).toFixed(2)
      return `
        <tr>
          <td>${escapeHtml(label)}${variant ? `<br><span class="dim">${escapeHtml(variant)}</span>` : ''}</td>
          <td class="num">${r.quantity ?? 0}</td>
          <td class="num">$${(r.unit_price ?? 0).toFixed(2)}</td>
          <td class="num">$${lineTotal}</td>
        </tr>`
    }).join('')
    const total = itemRows.reduce((sum, r) => sum + (r.quantity ?? 0) * (r.unit_price ?? 0), 0).toFixed(2)
    return `
      <section class="slip">
        <div class="brand">DaydreamDwelling</div>
        <h1>Packing Slip${itemRows.length > 1 ? ` · ${itemRows.length} items in one box` : ''}</h1>
        <div class="row">
          <div class="col">
            <div class="label">${tracking ? 'Tracking' : 'Order ID'}</div>
            <div class="value" style="font-family:ui-monospace,monospace;font-size:12px">${escapeHtml(tracking || orderId)}</div>
            <div class="label" style="margin-top:10px">Date</div>
            <div class="value">${escapeHtml(created)}</div>
          </div>
          <div class="col">
            <div class="label">Ship To</div>
            <div class="value">${escapeHtml(customer)}<br>${addr.map(escapeHtml).join('<br>')}</div>
          </div>
        </div>
        <table>
          <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th></tr></thead>
          <tbody>
            ${itemsHtml}
            <tr class="total-row"><td colspan="3" class="num">Subtotal</td><td class="num">$${total}</td></tr>
          </tbody>
        </table>
        <div class="footer">
          ${sellerName ? `Packed with care by <strong>${escapeHtml(sellerName)}</strong><br>` : ''}
          daydreamdwelling.com · Questions? Reply to your order confirmation email.
        </div>
      </section>`
  }

  // Open one printable window for a list of item-groups. Each group becomes
  // one consolidated slip. Items within a group are listed as line items on
  // the same slip (use case: bundled orders shipped in one box).
  function printConsolidatedSlips(groups) {
    if (!groups?.length) return
    const bodies = groups.map(renderSlipBodyFromItems).filter(Boolean).join(
      '<div class="page-break"></div>'
    )
    const title = groups.length === 1 ? 'Packing Slip' : `Packing Slips — ${groups.length} shipments`
    const hintBanner = docPrinter
      ? `<div class="printer-hint">🖨 Print to: <strong>${escapeHtml(docPrinter)}</strong> · Letter size paper. First-time pick sticks for next slips.</div>`
      : ''
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>
        body { font-family: system-ui, sans-serif; color: #1a1a2e; padding: 32px 40px; max-width: 720px; margin: 0 auto; }
        .printer-hint { background: #ece4ff; border: 1px solid #b4a0e0; border-radius: 8px; padding: 10px 16px; font-size: 13px; color: #4a3a7a; margin-bottom: 24px; }
        .printer-hint strong { color: #2a1a5a; }
        @media print { .printer-hint { display: none; } @page { size: letter; margin: 0.5in; } }
        h1 { font-size: 22px; margin: 0 0 4px; }
        .brand { font-size: 12px; color: #7a6ca6; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 24px; }
        .row { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 20px; }
        .col { flex: 1; }
        .label { font-size: 10px; color: #9a8fb0; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 2px; }
        .value { font-size: 13px; line-height: 1.5; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0 18px; }
        th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #e4e0ec; font-size: 13px; }
        th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.6px; color: #9a8fb0; }
        .num { text-align: right; }
        .total-row td { border-bottom: none; font-weight: 700; padding-top: 14px; }
        .dim { color: #9a8fb0; font-size: 11px; }
        .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e4e0ec; font-size: 11px; color: #7a6ca6; text-align: center; line-height: 1.6; }
        .slip { page-break-inside: avoid; }
        .page-break { page-break-after: always; height: 0; }
        @media screen { .page-break { border-top: 2px dashed #d4ccea; margin: 40px 0; } }
        @media print { body { padding: 12px 20px; } .page-break { border: none; margin: 0; } }
      </style></head><body>
      ${bodies}
      <script>window.onload = () => { window.print(); };</script>
      </body></html>`
    const w = window.open('', '_blank', 'width=820,height=900')
    if (!w) return false
    w.document.write(html)
    w.document.close()
    return true
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])
  }

  async function saveNote(itemId, text) {
    const trimmed = text.trim()
    const value = trimmed.length ? trimmed : null
    await supabase.from('order_items').update({ seller_note: value }).eq('id', itemId)
    setRows(prev => prev.map(r => r.id === itemId ? { ...r, seller_note: value } : r))
    setNotes(prev => { const { [itemId]: _, ...rest } = prev; return rest })
    setNoteSaved(prev => ({ ...prev, [itemId]: true }))
    setTimeout(() => setNoteSaved(prev => { const { [itemId]: _, ...rest } = prev; return rest }), 2000)
  }

  async function saveTracking(itemId, number) {
    // Entering tracking auto-advances to 'shipped' so sellers never have to
    // tap separate fulfillment buttons. "Delivered" is a separate single-tap
    // confirm later (true automation would need carrier APIs).
    await supabase.from('order_items').update({ tracking_number: number, fulfillment_status: 'shipped' }).eq('id', itemId)
    setRows(prev => prev.map(r => r.id === itemId ? { ...r, tracking_number: number, fulfillment_status: 'shipped' } : r))
    setTracking(prev => ({ ...prev, [itemId]: '' }))
  }

  // Resolve the primary product image's public URL (or null if none uploaded).
  function imageUrlFor(item) {
    const imgs = item.products?.product_images
    if (!imgs || !imgs.length) return null
    const primary = imgs.find(im => im.is_primary) ?? imgs[0]
    if (!primary?.storage_path) return null
    return supabase.storage.from('product-images').getPublicUrl(primary.storage_path).data.publicUrl
  }

  // Per-buyer lifetime stats (this seller only). Buyer key falls back to
  // guest_email for non-logged-in checkouts so repeat guests still count.
  // Past sessions: group all rows with label_session_id by their session id.
  // For each session, capture the earliest label_purchased_at as the session
  // start, the count of items, total cost, and the list of label urls so we
  // can reprint the whole batch. Sorted newest-first.
  const pastSessions = useMemo(() => {
    const groups = new Map()
    for (const r of rows) {
      if (!r.label_session_id) continue
      const sid = r.label_session_id
      const list = groups.get(sid) || { id: sid, items: [], earliest: null, totalCents: 0 }
      list.items.push(r)
      const t = r.label_purchased_at ? new Date(r.label_purchased_at).getTime() : null
      if (t && (!list.earliest || t < list.earliest)) list.earliest = t
      list.totalCents += r.shipping_cost_cents || 0
      groups.set(sid, list)
    }
    return [...groups.values()].sort((a, b) => (b.earliest ?? 0) - (a.earliest ?? 0))
  }, [rows])

  // Distinct order ids per buyer across all rows — drives the "Same buyer,
  // N orders" badge so sellers can spot bundles to ship together. Computed
  // against the full row set (not the filtered view) so the count stays
  // stable regardless of date/status filters.
  const buyerOrdersInView = useMemo(() => {
    const map = new Map()
    for (const r of rows) {
      const o = r.orders
      if (!o) continue
      const key = o.user_id || o.guest_email || (o.shipping_address && (o.shipping_address.name || o.shipping_address.email))
      if (!key) continue
      const entry = map.get(key) || new Set()
      entry.add(o.id)
      map.set(key, entry)
    }
    return map
  }, [rows])

  function buyerKeyFor(order) {
    if (!order) return null
    return order.user_id || order.guest_email || (order.shipping_address && (order.shipping_address.name || order.shipping_address.email)) || null
  }

  const buyerStats = useMemo(() => {
    const map = new Map()
    for (const r of rows) {
      const o = r.orders
      if (!o) continue
      if (o.status !== 'paid' && o.status !== 'fulfilled') continue
      const key = o.user_id || o.guest_email
      if (!key) continue
      const entry = map.get(key) || { orderIds: new Set(), lifetime: 0, first: null }
      entry.orderIds.add(o.id)
      entry.lifetime += (r.quantity ?? 0) * (r.unit_price ?? 0)
      const createdAt = o.created_at ? new Date(o.created_at).getTime() : null
      if (createdAt && (!entry.first || createdAt < entry.first)) entry.first = createdAt
      map.set(key, entry)
    }
    return map
  }, [rows])

  function statsForOrder(order) {
    if (!order) return null
    const key = order.user_id || order.guest_email
    if (!key) return null
    const entry = buyerStats.get(key)
    if (!entry) return null
    return { count: entry.orderIds.size, lifetime: entry.lifetime, first: entry.first }
  }

  const s = makeStyles(t)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const fromMs = dateFrom ? new Date(dateFrom).getTime() : null
    // Date "to" is inclusive of that whole day.
    const toMs   = dateTo   ? new Date(dateTo).getTime() + 86_400_000 : null
    return rows.filter(r => {
      if (filter === 'escalated') {
        if (!r.orders?.escalated_at) return false
      } else if (filter !== 'all' && r.orders?.status !== filter) return false
      if (q) {
        const productMatch = (r.products?.label ?? '').toLowerCase().includes(q)
        const orderIdMatch = (r.orders?.id ?? '').toLowerCase().includes(q)
        const customerMatch = customerNameFor(r.orders).toLowerCase().includes(q)
        if (!productMatch && !orderIdMatch && !customerMatch) return false
      }
      const created = r.orders?.created_at ? new Date(r.orders.created_at).getTime() : 0
      if (fromMs != null && created < fromMs) return false
      if (toMs   != null && created >= toMs) return false
      return true
    }).sort((a, b) => {
      // Sort comparator — default 'date' uses ship date when available
      // (label_purchased_at), falls back to order created_at otherwise.
      const dir = sort.dir === 'asc' ? 1 : -1
      const get = (r) => {
        switch (sort.col) {
          case 'product':    return (r.products?.label ?? '').toLowerCase()
          case 'customer':   return customerNameFor(r.orders).toLowerCase()
          case 'qty':        return r.quantity ?? 0
          case 'amount':     return (r.quantity ?? 0) * (r.unit_price ?? 0)
          case 'payment':    return r.orders?.status ?? ''
          case 'fulfillment':return r.fulfillment_status ?? ''
          case 'date':
          default:
            return r.label_purchased_at
              ? new Date(r.label_purchased_at).getTime()
              : new Date(r.orders?.created_at ?? 0).getTime()
        }
      }
      const av = get(a), bv = get(b)
      if (av < bv) return -1 * dir
      if (av > bv) return 1 * dir
      return 0
    })
  }, [rows, filter, search, dateFrom, dateTo, sort])

  // Buyers with 2+ paid-but-unshipped orders need to be grouped so the seller
  // can see "combine these into one box." Anything already shipped/delivered/
  // cancelled/refunded doesn't count — only the active fulfillment queue.
  const shipTogetherClusters = useMemo(() => {
    const byBuyer = new Map()
    for (const r of filtered) {
      const o = r.orders
      if (!o) continue
      if (o.status !== 'paid') continue
      if (r.fulfillment_status === 'shipped' || r.fulfillment_status === 'delivered') continue
      const key = buyerKeyFor(o)
      if (!key) continue
      const s = byBuyer.get(key) || new Set()
      s.add(o.id)
      byBuyer.set(key, s)
    }
    // Only keep buyers with 2+ orders that need shipping
    const map = new Map()
    for (const [key, set] of byBuyer) {
      if (set.size >= 2) map.set(key, set)
    }
    return map
  }, [filtered])

  // When user is on the default date sort, cluster rows from the same
  // ship-together buyer adjacent. When user clicks any other column header,
  // honor that sort verbatim — clusters break (items intermix by amount/qty/
  // whatever they sorted by).
  const sortedFiltered = useMemo(() => {
    if (sort.col !== 'date') return filtered
    const arr = [...filtered]
    arr.sort((a, b) => {
      const ka = shipTogetherClusters.has(buyerKeyFor(a.orders) ?? '') ? (buyerKeyFor(a.orders) ?? '') : null
      const kb = shipTogetherClusters.has(buyerKeyFor(b.orders) ?? '') ? (buyerKeyFor(b.orders) ?? '') : null
      if (ka && kb && ka !== kb) return ka.localeCompare(kb)
      if (ka && !kb) return -1
      if (!ka && kb) return 1
      const ta = a.orders?.created_at ? new Date(a.orders.created_at).getTime() : 0
      const tb = b.orders?.created_at ? new Date(b.orders.created_at).getTime() : 0
      return sort.dir === 'asc' ? ta - tb : tb - ta
    })
    return arr
  }, [filtered, shipTogetherClusters, sort])

  // Map each visible order_id to a zebra band (0 or 1) so multi-item orders
  // share one tint and adjacent orders alternate. Order encountered first in
  // the filtered list gets band 0.
  const orderBands = useMemo(() => {
    const bands = new Map()
    let next = 0
    for (const r of filtered) {
      const oid = r.orders?.id
      if (!oid || bands.has(oid)) continue
      bands.set(oid, next)
      next = 1 - next
    }
    return bands
  }, [filtered])

  function exportCsv() {
    if (!filtered.length) return
    const stamp = new Date().toISOString().slice(0, 10)
    downloadCsv(`daydreamdwelling-orders-${stamp}.csv`, rowsToCsv(filtered))
  }

  return (
    <div className="ddd-orders-page">
      <style>{`
        @media (max-width: 768px) {
          .ddd-orders-page { padding: 0 !important; }
          .ddd-orders-page h1 { font-size: 20px !important; }
          .ddd-orders-head {
            display: none !important;
          }
          .ddd-orders-row {
            display: flex !important;
            flex-wrap: wrap !important;
            gap: 6px !important;
            padding: 12px 14px !important;
            align-items: flex-start !important;
          }
          .ddd-orders-row > span:nth-child(1) { order: 0; flex: 0 0 24px; }
          .ddd-orders-row > span:nth-child(2) { order: 1; flex: 1 1 55%; min-width: 0; }
          .ddd-orders-row > span:nth-child(3) { display: none !important; }
          .ddd-orders-row > span:nth-child(4) { display: none !important; }
          .ddd-orders-row > span:nth-child(5) { display: none !important; }
          .ddd-orders-row > span:nth-child(6) { order: 2; flex: 0 0 auto; }
          .ddd-orders-row > span:nth-child(7) { order: 3; flex: 0 0 auto; }
          .ddd-orders-row > span:nth-child(8) { order: 4; flex: 1 0 100%; font-size: 10px !important; margin-top: 2px; }
          .ddd-orders-detail { padding: 12px !important; }
          .ddd-orders-detail-grid { grid-template-columns: 1fr !important; }
          .ddd-orders-toolbar { flex-direction: column !important; align-items: stretch !important; }
          .ddd-orders-toolbar-right { flex-direction: column !important; align-items: stretch !important; }
          .ddd-orders-search { min-width: 0 !important; width: 100% !important; }
          .ddd-orders-tabs { flex-wrap: wrap !important; }
          .ddd-orders-tab { padding: 5px 10px !important; font-size: 11px !important; }
          .ddd-orders-bulk { flex-direction: column !important; align-items: stretch !important; gap: 10px !important; padding: 12px 14px !important; left: 8px !important; right: 8px !important; transform: none !important; width: auto !important; }
          .ddd-orders-bulk-actions { flex-wrap: wrap !important; }
          .ddd-orders-bulk-input { width: 100% !important; }
        }
      `}</style>
      <h1 style={s.pageTitle}>Orders</h1>
      <p style={s.pageSubtitle}>
        {rows.length} total order item{rows.length !== 1 ? 's' : ''}
        {filtered.length !== rows.length && ` · ${filtered.length} matching filters`}
      </p>

      {false && pastSessions.length > 0 && (
        <div style={s.sessionsPanel}>
          <div style={s.sessionsHeader}>Shipping sessions ({pastSessions.length})</div>
          <div style={s.sessionsList}>
            {pastSessions.map(sess => {
              const date = sess.earliest ? new Date(sess.earliest).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
              const urls = [...new Set(sess.items.map(r => r.label_url).filter(Boolean))]
              const isCurrent = sess.id === sessionUuid
              const slipsGroups = () => {
                const groups = new Map()
                for (const r of sess.items) {
                  const key = r.tracking_number ? `trk:${r.tracking_number}` : `ord:${r.orders?.id ?? r.id}`
                  const list = groups.get(key) || []
                  list.push(r)
                  groups.set(key, list)
                }
                return [...groups.values()]
              }
              return (
                <div key={sess.id} style={{ ...s.sessionRow, ...(isCurrent ? s.sessionRowCurrent : {}) }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={s.sessionRowTitle}>
                      {date}
                      {isCurrent && <span style={s.sessionCurrentTag}>this session</span>}
                    </div>
                    <div style={s.sessionRowMeta}>
                      {sess.items.length} label{sess.items.length === 1 ? '' : 's'}
                      {sess.totalCents > 0 && ` · $${(sess.totalCents / 100).toFixed(2)} postage`}
                    </div>
                  </div>
                  <button
                    style={urls.length ? s.sessionRowBtn : s.sessionBtnMuted}
                    onClick={() => {
                      printLabelsByUrls(urls)
                      if (isCurrent) {
                        setSessionPrintedIds(prev => {
                          const next = new Set(prev)
                          sess.items.forEach(r => next.add(r.id))
                          return next
                        })
                      }
                    }}
                    disabled={!urls.length}
                    title="Reprint all labels from this session"
                  >
                    🏷️ Print Labels ({urls.length})
                  </button>
                  <button
                    style={s.sessionRowBtn}
                    onClick={() => printConsolidatedSlips(slipsGroups())}
                    title="Print consolidated packing slips for this session"
                  >
                    🖨 Print Slips ({slipsGroups().length})
                  </button>
                  {isCurrent && (
                    <button
                      style={s.sessionClear}
                      onClick={rotateSession}
                      title="Start a new session for future labels (past labels stay in history)"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {sessionItemIds.size > 0 && (
        <div style={s.sessionStrip}>
          <span style={s.sessionStripText}>
            <strong>{sessionItemIds.size}</strong> label{sessionItemIds.size === 1 ? '' : 's'} this session
          </span>
          <button style={s.sessionStripBtn} onClick={printSessionLabels} title="Print all labels generated this session">
            🏷️ Print Labels ({sessionItemIds.size})
          </button>
          <button style={s.sessionStripBtn} onClick={printSessionSlips} title="Print packing slips for everything this session">
            🖨 Print Slips ({sessionItemIds.size})
          </button>
          <button style={s.sessionStripLink} onClick={rotateSession} title="Start a new session (past labels stay in Shipping history)">
            Clear
          </button>
          <span style={s.sessionStripDivider}>·</span>
          <button
            style={s.sessionStripLink}
            onClick={() => onNavigate && onNavigate('shipping')}
            title="View full shipping history with past sessions and reprint options"
          >
            See all shipping →
          </button>
        </div>
      )}

      <div className="ddd-orders-toolbar" style={s.toolbar}>
        <div className="ddd-orders-tabs" style={s.tabs}>
          {['all', 'paid', 'pending', 'cancelled', 'refunded', 'escalated'].map(f => {
            const count = f === 'escalated'
              ? new Set(rows.filter(r => r.orders?.escalated_at).map(r => r.orders.id)).size
              : f !== 'all' ? rows.filter(r => r.orders?.status === f).length : 0
            const label = f === 'escalated' ? '🚩 Escalated' : f.charAt(0).toUpperCase() + f.slice(1)
            return (
              <button key={f} className="ddd-orders-tab" style={{ ...s.tab, ...(filter === f ? s.tabActive : {}) }} onClick={() => setFilter(f)}>
                {label}
                {f !== 'all' && <span style={s.tabCount}>{count}</span>}
              </button>
            )
          })}
        </div>
        <div className="ddd-orders-toolbar-right" style={s.toolbarRight}>
          <input
            className="ddd-orders-search"
            style={s.search}
            placeholder="Search by product, customer, or order ID…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <div style={s.dateGroup} title="Filter by order date">
            <input type="date" style={s.dateInput} value={dateFrom} max={dateTo || undefined} onChange={e => setDateFrom(e.target.value)} />
            <span style={s.dateSep}>→</span>
            <input type="date" style={s.dateInput} value={dateTo} min={dateFrom || undefined} onChange={e => setDateTo(e.target.value)} />
            {(dateFrom || dateTo) && (
              <button style={s.dateClear} onClick={() => { setDateFrom(''); setDateTo('') }} title="Clear date filter">✕</button>
            )}
          </div>
          <button
            style={{ ...s.exportBtn, opacity: filtered.length ? 1 : 0.4, cursor: filtered.length ? 'pointer' : 'not-allowed' }}
            onClick={exportCsv}
            disabled={!filtered.length}
            title="Export current rows as CSV"
          >
            Export CSV
          </button>
        </div>
      </div>

      {loading ? (
        <p style={s.dimText}>Loading…</p>
      ) : filtered.length === 0 ? (
        <div style={s.empty}>
          <p style={s.emptyTitle}>No {filter !== 'all' ? filter : ''} orders {dateFrom || dateTo ? 'in this range' : 'yet'}</p>
          <p style={s.dimText}>Orders will appear here after customers checkout.</p>
        </div>
      ) : (
        <div style={s.tableWrap}>
          <div className="ddd-orders-head" style={s.tableHead}>
            <span>
              <input
                type="checkbox"
                checked={filtered.length > 0 && filtered.every(r => selected.has(r.id))}
                ref={el => { if (el) el.indeterminate = filtered.some(r => selected.has(r.id)) && !filtered.every(r => selected.has(r.id)) }}
                onChange={e => toggleSelectAll(filtered.map(r => r.id), e.target.checked)}
                title={filtered.every(r => selected.has(r.id)) ? 'Deselect all' : 'Select all'}
              />
            </span>
            {[
              { col: 'product',     label: 'Product' },
              { col: 'customer',    label: 'Customer' },
              { col: 'qty',         label: 'Qty' },
              { col: 'amount',      label: 'Amount' },
              { col: 'payment',     label: 'Payment' },
              { col: 'fulfillment', label: 'Fulfillment' },
              { col: 'date',        label: 'Date' },
            ].map(({ col, label }) => {
              const active = sort.col === col
              const arrow = active ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''
              return (
                <span
                  key={col}
                  onClick={() => toggleSort(col)}
                  style={{ ...s.tableHeadCell, ...(active ? s.tableHeadCellActive : {}) }}
                  title={`Sort by ${label}`}
                >
                  {label}{arrow}
                </span>
              )
            })}
          </div>
          {sortedFiltered.map((item, idx) => {
            const order = item.orders
            const email = contactEmailFor(order)
            const customer = customerNameFor(order)
            const addressLines = formatAddress(order?.shipping_address)
            const variant = [item.size_label, item.swatch_name].filter(Boolean).join(' · ')
            const imgUrl = imageUrlFor(item)
            const productLabel = item.products?.label ?? item.product_name ?? '—'
            const band = orderBands.get(order?.id) ?? 0
            const zebraBg = band === 0 ? `${t.accent}0d` : 'transparent'
            const rowBg = expanded === item.id ? `${t.accent}10` : selected.has(item.id) ? `${t.accent}1a` : zebraBg
            const isEscalated = !!order?.escalated_at
            const isCancelled = order?.status === 'cancelled'
            const isRefunded  = order?.status === 'refunded'
            // Ship-together cluster: same buyer has 2+ unshipped paid orders.
            // We mark every row in the cluster so the seller sees them as a
            // group, but the labels still generate independently per order.
            const buyerKey = buyerKeyFor(order)
            const clusterSet = buyerKey ? shipTogetherClusters.get(buyerKey) : null
            const inCluster = !!clusterSet
            const prevBuyerKey = idx > 0 ? buyerKeyFor(sortedFiltered[idx - 1]?.orders) : null
            const isClusterStart = inCluster && prevBuyerKey !== buyerKey
            const isClusterCont  = inCluster && prevBuyerKey === buyerKey
            return (
              <div key={item.id}>
                <div
                  className="ddd-orders-row"
                  style={{
                    ...s.tableRow,
                    background: rowBg,
                    cursor: 'pointer',
                    ...(isEscalated ? s.escalatedRowEdge : {}),
                    ...(isCancelled || isRefunded ? s.cancelledRow : {}),
                  }}
                  onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                >
                  <span style={s.cell} onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(item.id)}
                      onChange={e => toggleSelect(item.id, e.target.checked)}
                    />
                  </span>
                  <span style={{ ...s.cell, display: 'flex', alignItems: 'center', gap: 10 }}>
                    <ProductThumb url={imgUrl} label={productLabel} size={42} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{productLabel}</div>
                      {variant && <div style={s.variantSub}>{variant}</div>}
                    </div>
                  </span>
                  <span style={s.cell}>
                    {isEscalated && <span style={s.escalatedFlag} title={order.escalation_note || 'Escalated'}>🚩</span>}
                    {item.label_url && (
                      <a
                        href={item.label_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={s.labelReadyPill}
                        onClick={e => e.stopPropagation()}
                        title={`${item.shipping_carrier || ''} ${item.shipping_service || ''} · $${typeof item.shipping_cost_cents === 'number' ? (item.shipping_cost_cents / 100).toFixed(2) : '?'} · Click to open label PDF`}
                      >
                        🏷️ Label
                      </a>
                    )}
                    {isClusterCont ? <span style={s.clusterContName}>↪ {customer}</span> : customer}
                    {isClusterStart && (
                      <span
                        style={s.shipTogetherBadge}
                        title={`This buyer has ${clusterSet.size} open (unshipped) orders. Select them all + Ship All in the bottom bar to label them together.`}
                      >
                        📦 {clusterSet.size} Open Orders
                      </span>
                    )}
                  </span>
                  <span style={s.cell}>×{item.quantity}</span>
                  <span style={{ ...s.cell, fontWeight: 600, color: '#4a3a6a' }}>${(item.quantity * item.unit_price).toLocaleString()}</span>
                  <span style={s.cell}><PayBadge status={order?.status} /></span>
                  <span style={s.cell}><FulfillBadge status={item.fulfillment_status} orderStatus={order?.status} /></span>
                  <span style={{ ...s.cell, color: '#9a88bb', fontSize: 11 }}>{order?.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</span>
                </div>

                {expanded === item.id && (
                  <div className="ddd-orders-detail" style={s.detail}>
                    <div className="ddd-orders-detail-grid" style={s.detailGrid}>
                      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                        <ProductThumb url={imgUrl} label={productLabel} size={88} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={s.detailLabel}>Product</p>
                          <p style={s.detailValue}>{productLabel}</p>
                          {variant && <p style={{ ...s.dimMicro, fontStyle: 'normal', marginTop: 2 }}>{variant}</p>}
                          <p style={{ ...s.detailLabel, marginTop: 10 }}>Order ID</p>
                          <p style={{ ...s.detailValue, fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>{order?.id ?? '—'}</p>
                          {order?.id && (
                            <button
                              style={s.printBtn}
                              onClick={e => { e.stopPropagation(); printPackingSlip(order.id) }}
                              title="Open a printable packing slip for this order"
                            >
                              🖨 Print Packing Slip
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <p style={s.detailLabel}>Customer</p>
                        <p style={s.detailValue}>{customer}</p>
                        {email ? (
                          <a href={`mailto:${email}?subject=${encodeURIComponent('Your DaydreamDwelling order')}`} style={s.contactEmail} onClick={e => e.stopPropagation()}>
                            ✉ {email}
                          </a>
                        ) : (
                          <p style={s.dimMicro}>No contact email on file</p>
                        )}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                          {(() => {
                            const stats = statsForOrder(order)
                            if (!stats || stats.count < 2) return null
                            return (
                              <div style={s.ltvBadge} title={stats.first ? `First order: ${new Date(stats.first).toLocaleDateString()}` : undefined}>
                                ⭐ Repeat customer · {stats.count} paid orders · ${stats.lifetime.toFixed(2)} lifetime
                              </div>
                            )
                          })()}
                          {order?.buyer_mood && (
                            <div style={s.moodBadge}>
                              ✨ Ordered for their <strong>{order.buyer_mood}</strong>
                              {order.buyer_room_name ? <> <em>{order.buyer_room_name}</em></> : ' room'}
                            </div>
                          )}
                        </div>
                      </div>
                      <div>
                        <p style={s.detailLabel}>Shipping Address</p>
                        {addressLines ? (
                          <div style={s.addressBlock}>
                            {addressLines.map((line, i) => <div key={i}>{line}</div>)}
                          </div>
                        ) : (
                          <p style={s.dimMicro}>No shipping address on this order</p>
                        )}
                      </div>
                      <div>
                        <p style={s.detailLabel}>Tracking Number</p>
                        {item.tracking_number ? (() => {
                          const cd = detectCarrier(item.tracking_number, item.shipping_carrier)
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {cd?.carrier && <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: `${t.accent}20`, color: t.accent }}>{cd.carrier}</span>}
                              <a href={cd?.url} target="_blank" rel="noopener noreferrer" style={{ ...s.detailValue, color: t.accent, textDecoration: 'underline', fontFamily: 'monospace', fontSize: 12 }}>{item.tracking_number}</a>
                            </div>
                          )
                        })() : <p style={s.detailValue}>Not entered yet</p>}
                        {order?.estimated_delivery_days && item.fulfillment_status !== 'delivered' && (
                          <p style={{ margin: '4px 0 0', fontSize: 11, color: t.textSoft }}>Est. delivery: {order.estimated_delivery_days} day{order.estimated_delivery_days === 1 ? '' : 's'}</p>
                        )}
                      </div>
                      <div onClick={e => e.stopPropagation()}>
                        <p style={s.detailLabel}>
                          Private Note <span style={s.dimMicro}>(only you see this)</span>
                        </p>
                        <textarea
                          style={s.noteInput}
                          placeholder="Reminders for yourself — e.g. waiting on ribbon resupply, custom engraving requested, etc."
                          value={notes[item.id] ?? item.seller_note ?? ''}
                          onChange={e => setNotes(prev => ({ ...prev, [item.id]: e.target.value }))}
                          rows={2}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                          <button
                            style={s.noteSaveBtn}
                            onClick={() => saveNote(item.id, notes[item.id] ?? item.seller_note ?? '')}
                            disabled={(notes[item.id] ?? item.seller_note ?? '') === (item.seller_note ?? '')}
                          >
                            Save Note
                          </button>
                          {noteSaved[item.id] && <span style={s.noteSavedFlash}>✓ Saved</span>}
                        </div>
                      </div>
                    </div>

                    {order?.status === 'paid' && item.fulfillment_status !== 'delivered' && (
                      <div style={s.fulfillmentPanel} onClick={e => e.stopPropagation()}>
                        <p style={s.detailLabel}>
                          {item.fulfillment_status === 'shipped' ? 'In Transit' : 'Ready to Ship'}
                        </p>
                        {!item.label_url && (
                          <div style={s.labelGenerateRow}>
                            <button
                              style={s.generateLabelBtn}
                              onClick={() => generateLabel(item.id)}
                              disabled={!!labelBusy[item.id]}
                              title="Buy cheapest USPS label via Shippo using your ship-from address from Settings"
                            >
                              {labelBusy[item.id] ? 'Generating…' : '📦 Generate Shipping Label'}
                            </button>
                            <span style={s.dimMicro}>· or enter tracking manually below</span>
                          </div>
                        )}
                        {item.label_url && (
                          <div style={s.labelInfoBlock}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                              <a href={item.label_url} target="_blank" rel="noopener noreferrer" style={s.labelDownloadBtn}>
                                ⬇ Download Label PDF
                              </a>
                              <button
                                style={{ ...s.labelDownloadBtn, background: `${t.accent}15`, cursor: 'pointer', border: `1px solid ${t.accent}40` }}
                                onClick={e => { e.stopPropagation(); printSlipAndLabel(order?.id, item.label_url) }}
                                title="Print packing slip + label in one window"
                              >
                                📋 Print Slip + Label
                              </button>
                              <span style={s.dimMicro}>
                                {item.shipping_carrier} {item.shipping_service}
                                {typeof item.shipping_cost_cents === 'number' && ` · $${(item.shipping_cost_cents / 100).toFixed(2)}`}
                              </span>
                            </div>
                          </div>
                        )}
                        <div style={s.trackingRow}>
                          <input
                            style={s.trackingInput}
                            placeholder={item.fulfillment_status === 'shipped' ? 'Update tracking…' : 'Enter tracking number to mark shipped…'}
                            value={tracking[item.id] ?? item.tracking_number ?? ''}
                            onChange={e => setTracking(prev => ({ ...prev, [item.id]: e.target.value }))}
                          />
                          <button
                            style={s.trackingBtn}
                            onClick={() => saveTracking(item.id, tracking[item.id] ?? item.tracking_number ?? '')}
                            disabled={!(tracking[item.id] ?? item.tracking_number ?? '').trim()}
                          >
                            {item.fulfillment_status === 'shipped' ? 'Update' : 'Save & Ship'}
                          </button>
                          {item.fulfillment_status === 'shipped' && (
                            <button
                              style={s.deliveredBtn}
                              onClick={() => markFulfillment(item.id, 'delivered')}
                              disabled={!!fulfillBusy[item.id]}
                              title="Mark this item as delivered"
                            >
                              {fulfillBusy[item.id] ? 'Updating…' : '✓ Mark Delivered'}
                            </button>
                          )}
                        </div>
                        <p style={s.dimMicro}>
                          {item.fulfillment_status === 'shipped'
                            ? 'Tap "Mark Delivered" when the carrier confirms delivery, or wait for automated carrier sync (coming soon).'
                            : 'Entering a tracking number automatically marks this item as shipped — no extra clicks.'}
                        </p>

                        <div style={s.preShipBlock}>
                          <p style={s.detailLabel}>
                            Pre-Ship Photo <span style={s.dimMicro}>(buyer sees this in their order)</span>
                          </p>
                          <PreShipPhoto
                            item={item}
                            uploading={!!uploading[item.id]}
                            s={s}
                            onUpload={file => uploadPreShipPhoto(item.id, file)}
                            onRemove={() => removePreShipPhoto(item.id, item.pre_ship_photo_path)}
                          />
                        </div>
                      </div>
                    )}
                    {item.fulfillment_status === 'delivered' && (
                      <div style={s.deliveredNote}>
                        <span>✓ Delivered — no further action needed</span>
                        <button
                          style={s.undoBtn}
                          onClick={() => markFulfillment(item.id, 'shipped')}
                          disabled={!!fulfillBusy[item.id]}
                          title="Revert this item back to shipped"
                        >
                          {fulfillBusy[item.id] ? 'Updating…' : 'Undo'}
                        </button>
                      </div>
                    )}
                    {order?.user_id && (
                      <SellerMessageBlock orderId={order.id} partnerId={order.user_id} partnerName={customer} t={t} s={s} user={user} />
                    )}
                    {!order?.user_id && order?.guest_email && (
                      <div style={s.guestMsgNote}>
                        This buyer checked out as a guest — they don't have an in-app inbox.
                        Reach them via <a href={`mailto:${order.guest_email}`} style={s.contactLink}>{order.guest_email}</a>.
                      </div>
                    )}

                    {order?.id && <OrderActivityLog orderId={order.id} t={t} />}

                    {/* Order-level seller actions: escalate, cancel, refund.
                        All gate on order_items.seller_id = auth.uid(). */}
                    <div style={s.actionRow} onClick={e => e.stopPropagation()}>
                      {order?.escalated_at ? (
                        <div style={s.escalatedBanner}>
                          🚩 <strong>Escalated</strong>
                          {order.escalation_note ? <> · {order.escalation_note}</> : null}
                          <button style={s.clearEscalateBtn} onClick={() => clearEscalation(order.id)} title="Mark resolved">
                            Clear
                          </button>
                        </div>
                      ) : order?.status !== 'cancelled' && order?.status !== 'refunded' && (
                        <button
                          style={s.escalateBtn}
                          onClick={() => setActionPrompt({ type: 'escalate', orderId: order.id, reason: '' })}
                          title="Flag this order for admin attention"
                        >
                          🚩 Escalate
                        </button>
                      )}

                      {order?.refunded_at ? (
                        <div style={s.refundedBanner}>
                          💸 <strong>Refunded ${((order.refund_amount_cents ?? 0) / 100).toFixed(2)}</strong>
                          {order.refund_reason ? <> · {order.refund_reason}</> : null}
                          <span style={s.refundedMeta}>{new Date(order.refunded_at).toLocaleDateString()}</span>
                        </div>
                      ) : order?.status === 'cancelled' ? (
                        <>
                          <div style={s.cancelledBanner}>
                            ❌ <strong>Cancelled</strong>
                            {order.cancellation_reason ? <> · {order.cancellation_reason}</> : null}
                          </div>
                          {order.stripe_payment_id && (
                            <button
                              style={s.refundBtn}
                              onClick={() => setActionPrompt({ type: 'refund', orderId: order.id, reason: order.cancellation_reason || '' })}
                              title="Issue Stripe refund to buyer"
                            >
                              💸 Issue Refund
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            style={s.cancelBtn}
                            onClick={() => setActionPrompt({ type: 'cancel', orderId: order.id, reason: '' })}
                            title="Cancel this order"
                          >
                            ❌ Cancel order
                          </button>
                          {order?.status === 'paid' && order.stripe_payment_id && (
                            <button
                              style={s.refundBtn}
                              onClick={() => setActionPrompt({ type: 'refund', orderId: order.id, reason: '' })}
                              title="Issue Stripe refund to buyer (full amount)"
                            >
                              💸 Refund
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {toast && (
        <div
          key={toast.id}
          style={{
            ...s.toast,
            ...(toast.kind === 'success' ? s.toastSuccess : toast.kind === 'error' ? s.toastError : s.toastInfo),
          }}
          onClick={() => setToast(null)}
        >
          {toast.kind === 'success' ? '✓' : toast.kind === 'error' ? '!' : 'ⓘ'} {toast.message}
        </div>
      )}

      {actionPrompt && (
        <div style={s.modalBackdrop} onClick={() => setActionPrompt(null)}>
          <div style={s.modalCard} onClick={e => e.stopPropagation()}>
            <h3 style={s.modalTitle}>
              {actionPrompt.type === 'cancel'   ? 'Cancel this order?'
              : actionPrompt.type === 'refund'  ? 'Refund this order?'
              : 'Escalate this order'}
            </h3>
            <p style={s.modalBody}>
              {actionPrompt.type === 'cancel'  ? "The order status flips to cancelled. Money still sits with Stripe — to give it back, use the Refund button after cancelling (or directly from a paid order)."
              : actionPrompt.type === 'refund' ? "Issues a full Stripe refund to the buyer's original payment method. The order status becomes 'refunded' and the buyer sees the refund in their order history. This action can't be undone from here."
              : "Flags this order for admin review. Use when something is wrong that you can't resolve alone (damaged stock, suspicious address, buyer dispute)."}
            </p>
            <textarea
              style={s.modalInput}
              placeholder={actionPrompt.type === 'cancel' ? 'Reason (optional, but recommended)'
                         : actionPrompt.type === 'refund' ? 'Refund reason (shown to buyer + admin)'
                         : 'What needs admin attention?'}
              value={actionPrompt.reason}
              onChange={e => setActionPrompt(p => ({ ...p, reason: e.target.value }))}
              rows={3}
              autoFocus
            />
            <div style={s.modalActions}>
              <button style={s.modalCancel} onClick={() => setActionPrompt(null)}>Never mind</button>
              <button
                style={actionPrompt.type === 'escalate' ? s.modalConfirm : s.modalConfirmDanger}
                disabled={actionBusy}
                onClick={() => {
                  if (actionPrompt.type === 'cancel')   confirmCancelOrder(actionPrompt.orderId, actionPrompt.reason)
                  else if (actionPrompt.type === 'refund') confirmRefundOrder(actionPrompt.orderId, actionPrompt.reason)
                  else confirmEscalateOrder(actionPrompt.orderId, actionPrompt.reason)
                }}
              >
                {actionBusy ? 'Working…'
                : actionPrompt.type === 'cancel'  ? 'Cancel order'
                : actionPrompt.type === 'refund' ? 'Issue refund'
                : 'Send escalation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selected.size > 0 && (
        <div className="ddd-orders-bulk" style={s.bulkBar} onClick={e => e.stopPropagation()}>
          <div style={s.bulkInfo}>
            <strong>{selected.size}</strong> item{selected.size === 1 ? '' : 's'} selected
            <button style={s.bulkClear} onClick={clearSelection}>Clear</button>
          </div>
          <div className="ddd-orders-bulk-actions" style={s.bulkActions}>
            <label
              style={s.bulkCombineLabel}
              title="When checked: buy ONE label for everything selected and apply the same tracking to every item. Use when packing everything into one box."
            >
              <input
                type="checkbox"
                checked={bulkCombine}
                onChange={e => setBulkCombine(e.target.checked)}
                disabled={bulkBusy}
              />
              <span>📦 One box</span>
            </label>
            <button
              style={bulkBusy ? s.bulkPrimaryDisabled : s.bulkPrimary}
              disabled={bulkBusy}
              onClick={bulkMarkShipped}
              title={bulkCombine
                ? 'Buy ONE Shippo label and apply the same tracking to all selected'
                : 'Buy a Shippo label per selected item (each gets its own tracking)'}
            >
              {bulkBusy ? '…' : 'Ship All'}
            </button>
            <button style={s.bulkSecondary} disabled={bulkBusy} onClick={() => bulkMarkStatus('packed')}>
              Mark Packed
            </button>
            <button style={s.bulkSecondary} disabled={bulkBusy} onClick={() => bulkMarkStatus('delivered')}>
              Mark Delivered
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// Order-scoped buyer↔seller thread. Collapsed by default; opens to show
// conversation + send box. Only renders when the buyer is logged-in (we have
// their user_id); guests fall back to the mailto path.
function SellerMessageBlock({ orderId, partnerId, partnerName, t, s, user }) {
  const { messages, sending, send, unreadCount } = useMessageThread({ user, orderId, partnerId })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  if (!user) return null
  return (
    <div style={s.msgBlock}>
      <button
        style={s.msgToggle}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
      >
        💬 {open ? `Hide messages with ${partnerName}` : `Message ${partnerName}`}
        {messages.length > 0 && <span style={s.msgCount}>· {messages.length}</span>}
        {unreadCount > 0 && <span style={s.msgUnread}>{unreadCount} new</span>}
      </button>
      {open && (
        <div style={s.msgPanel} onClick={e => e.stopPropagation()}>
          <div style={s.msgList}>
            {messages.length === 0 ? (
              <p style={s.msgEmpty}>No messages yet — start the conversation.</p>
            ) : messages.map(m => {
              const mine = m.from_user_id === user.id
              return (
                <div key={m.id} style={{ ...s.msgBubble, ...(mine ? s.msgBubbleMine : s.msgBubbleTheirs) }}>
                  <p style={s.msgBody}>{m.body}</p>
                  <p style={s.msgTime}>{new Date(m.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
                </div>
              )
            })}
          </div>
          <QuickReplyTemplates onInsert={text => setDraft(text)} t={t} />
          <div style={s.msgInputRow}>
            <input
              style={s.msgInput}
              placeholder={`Message ${partnerName}…`}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={async e => {
                if (e.key === 'Enter' && draft.trim() && !sending) {
                  const { error } = await send(draft)
                  if (!error) setDraft('')
                }
              }}
            />
            <button
              style={s.msgSend}
              onClick={async () => {
                if (!draft.trim() || sending) return
                const { error } = await send(draft)
                if (!error) setDraft('')
              }}
              disabled={!draft.trim() || sending}
            >
              {sending ? '…' : 'Send'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function PayBadge({ status }) {
  const [color, bg] = PAYMENT_COLORS[status] ?? ['#b8a0ff', '#f0eaff']
  return <span style={{ fontSize: 10, fontWeight: 600, borderRadius: 20, padding: '3px 8px', background: bg, color, textTransform: 'capitalize' }}>{status ?? '—'}</span>
}

function FulfillBadge({ status, orderStatus }) {
  // Cancelled / refunded orders never get a fulfillment state — show N/A
  // instead of the misleading "unfulfilled."
  if (orderStatus === 'cancelled' || orderStatus === 'refunded') {
    return <span style={{ fontSize: 10, fontWeight: 600, borderRadius: 20, padding: '3px 8px', background: '#f5f0f5', color: '#a098b0' }}>N/A</span>
  }
  const map = { packed: ['#ffc87a', '#fff8ee'], shipped: ['#88c8f0', '#eef8ff'], delivered: ['#88d8b0', '#eeffF6'] }
  const [color, bg] = map[status] ?? ['#c8c0d8', '#f5f2ff']
  return <span style={{ fontSize: 10, fontWeight: 600, borderRadius: 20, padding: '3px 8px', background: bg, color, textTransform: 'capitalize' }}>{status ?? 'unfulfilled'}</span>
}

// Product thumbnail with a graceful fallback when the seller hasn't uploaded
// images yet (or the URL 404s). Uses the first letter of the label inside a
// soft pastel square so the row layout stays consistent.
function ProductThumb({ url, label, size = 42 }) {
  const initial = (label ?? '').trim().charAt(0).toUpperCase() || '?'
  const fallback = (
    <div style={{
      width: size, height: size, flexShrink: 0,
      borderRadius: size > 60 ? 10 : 8,
      background: 'linear-gradient(135deg, #e8dffc 0%, #d4c8ee 100%)',
      color: '#7a5fb8', fontWeight: 700, fontSize: size > 60 ? 28 : 16,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>{initial}</div>
  )
  if (!url) return fallback
  return (
    <img
      src={url}
      alt={label || ''}
      style={{
        width: size, height: size, flexShrink: 0,
        borderRadius: size > 60 ? 10 : 8,
        objectFit: 'cover',
        border: '1px solid rgba(180,160,220,0.18)',
      }}
      onError={(e) => { e.currentTarget.style.display = 'none' }}
    />
  )
}

function makeStyles(t) {
  return {
    pageTitle:       { fontSize: 26, fontWeight: 700, color: t.text, marginBottom: 4 },
    pageSubtitle:    { fontSize: 13, color: t.textSoft, marginBottom: 20 },
    toolbar:         { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12, flexWrap: 'wrap' },
    toolbarRight:    { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    tabs:            { display: 'flex', gap: 6 },
    tab:             { padding: '7px 14px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' },
    tabActive:       { background: `${t.accent}18`, color: t.accent, borderColor: `${t.accent}44`, fontWeight: 600 },
    tabCount:        { fontWeight: 700, fontSize: 11, color: t.accent },
    search:          { padding: '8px 14px', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, fontSize: 13, background: t.surface, color: t.text, outline: 'none', minWidth: 240 },
    dateGroup:       { display: 'flex', alignItems: 'center', gap: 4, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: '2px 6px' },
    dateInput:       { padding: '6px 8px', border: 'none', background: 'transparent', fontSize: 12, color: t.text, outline: 'none', fontFamily: 'inherit' },
    dateSep:         { fontSize: 11, color: t.textSoft },
    dateClear:       { background: 'none', border: 'none', color: t.textSoft, cursor: 'pointer', fontSize: 11, padding: '2px 4px' },
    exportBtn:       { padding: '8px 14px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 8, fontSize: 12, fontWeight: 600 },
    dimText:         { fontSize: 13, color: t.textSoft },
    dimMicro:        { fontSize: 11, color: t.textSoft, margin: 0, fontStyle: 'italic' },
    empty:           { background: t.surface, border: `1px dashed ${t.surfaceBorder}`, borderRadius: 16, padding: '40px', textAlign: 'center' },
    emptyTitle:      { fontSize: 15, fontWeight: 600, color: t.text, marginBottom: 8 },
    tableWrap:       { background: t.surface, backdropFilter: 'blur(12px)', border: `1px solid ${t.surfaceBorder}`, borderRadius: 16, overflow: 'hidden' },
    tableHead:       { display: 'grid', gridTemplateColumns: '36px 2fr 1.4fr 0.5fr 1fr 0.9fr 1fr 0.9fr', gap: 10, padding: '12px 18px', background: `${t.accent}06`, fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.7px' },
    tableHeadCell:   { cursor: 'pointer', userSelect: 'none' },
    tableHeadCellActive: { color: t.accent, fontWeight: 700 },
    tableRow:        { display: 'grid', gridTemplateColumns: '36px 2fr 1.4fr 0.5fr 1fr 0.9fr 1fr 0.9fr', gap: 10, padding: '12px 18px', borderTop: `1px solid ${t.surfaceBorder}`, alignItems: 'center' },
    cell:            { fontSize: 13, color: t.text },
    variantSub:      { fontSize: 10, color: '#9a88bb', marginTop: 2 },
    detail:          { background: `${t.accent}05`, borderTop: `1px solid ${t.surfaceBorder}`, padding: '16px 18px 18px' },
    detailGrid:      { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 },
    detailLabel:     { fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: 4 },
    detailValue:     { fontSize: 13, color: t.text, fontWeight: 500, margin: 0 },
    contactLink:     { display: 'inline-block', marginTop: 4, fontSize: 12, color: t.accent, textDecoration: 'none', fontWeight: 500 },
    contactEmail:    { display: 'inline-block', marginTop: 6, padding: '4px 10px', background: `${t.accent}14`, color: t.accent, textDecoration: 'none', fontWeight: 600, fontSize: 13, borderRadius: 6, fontFamily: 'ui-monospace, system-ui, sans-serif' },
    addressBlock:    { fontSize: 13, color: t.text, lineHeight: 1.55 },
    fulfillmentPanel:{ marginTop: 4 },
    stepRow:         { display: 'flex', gap: 8, marginTop: 8, marginBottom: 12 },
    stepBtn:         { padding: '7px 16px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    trackingRow:     { display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' },
    trackingInput:   { flex: 1, minWidth: 200, padding: '8px 12px', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, fontSize: 13, background: t.surface, color: t.text, outline: 'none' },
    trackingBtn:     { padding: '8px 16px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
    deliveredBtn:    { padding: '8px 14px', background: '#7adda0', color: '#1a4a2a', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
    noteInput:       { width: '100%', padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', border: '1px solid rgba(180,160,220,0.32)', borderRadius: 8, background: 'rgba(255,255,255,0.6)', color: 'inherit', resize: 'vertical', boxSizing: 'border-box' },
    noteSaveBtn:     { padding: '5px 12px', background: 'rgba(180,160,220,0.18)', color: '#6a4ca6', border: '1px solid rgba(180,160,220,0.32)', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    noteSavedFlash:  { fontSize: 11, color: '#3a7a4e', fontWeight: 500 },
    preShipBlock:    { marginTop: 14, paddingTop: 14, borderTop: '1px dashed rgba(180,160,220,0.25)' },
    preShipRow:      { display: 'flex', gap: 12, alignItems: 'flex-start', marginTop: 6 },
    preShipThumb:    { width: 96, height: 96, objectFit: 'cover', borderRadius: 10, border: '1px solid rgba(180,160,220,0.32)', display: 'block', cursor: 'zoom-in' },
    preShipRemoveBtn:{ padding: '5px 12px', background: 'transparent', color: '#9a6868', border: '1px solid rgba(180,120,120,0.32)', borderRadius: 6, fontSize: 12, fontWeight: 500, cursor: 'pointer' },
    ltvBadge:        { display: 'inline-block', marginTop: 6, padding: '4px 10px', background: 'linear-gradient(135deg, #fdf3d8 0%, #f5e1a8 100%)', border: '1px solid #d4b870', borderRadius: 14, fontSize: 11, fontWeight: 600, color: '#8a6a1c' },
    printBtn:        { marginTop: 8, padding: '6px 12px', background: 'transparent', color: '#6a4ca6', border: '1px solid rgba(180,160,220,0.32)', borderRadius: 6, fontSize: 12, fontWeight: 500, cursor: 'pointer' },
    moodBadge:       { display: 'inline-block', marginTop: 6, padding: '4px 10px', background: 'linear-gradient(135deg, #f0e8ff 0%, #d8c8f4 100%)', border: '1px solid #b89ce0', borderRadius: 14, fontSize: 11, color: '#5a3a8a', fontWeight: 500 },
    msgBlock:        { marginTop: 16, paddingTop: 14, borderTop: '1px dashed rgba(180,160,220,0.25)' },
    msgToggle:       { background: 'transparent', border: 'none', color: t.accent, fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', gap: 6 },
    msgCount:        { color: t.textSoft, fontWeight: 400, fontSize: 12 },
    msgUnread:       { marginLeft: 6, padding: '2px 7px', background: t.accent, color: t.accentText, borderRadius: 10, fontSize: 10, fontWeight: 700 },
    msgPanel:        { marginTop: 10, background: `${t.accent}06`, border: `1px solid ${t.surfaceBorder}`, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 },
    msgList:         { display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto', paddingRight: 4 },
    msgEmpty:        { fontSize: 12, color: t.textSoft, fontStyle: 'italic', margin: 0, padding: '8px 0', textAlign: 'center' },
    msgBubble:       { padding: '7px 11px', borderRadius: 10, maxWidth: '80%' },
    msgBubbleMine:   { background: t.accent, color: t.accentText, alignSelf: 'flex-end' },
    msgBubbleTheirs: { background: t.surface, color: t.text, alignSelf: 'flex-start', border: `1px solid ${t.surfaceBorder}` },
    msgBody:         { margin: 0, fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
    msgTime:         { margin: '3px 0 0', fontSize: 10, opacity: 0.65 },
    msgInputRow:     { display: 'flex', gap: 6 },
    msgInput:        { flex: 1, padding: '8px 11px', fontSize: 13, fontFamily: 'inherit', border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, background: t.bg, color: t.text, outline: 'none' },
    msgSend:         { padding: '8px 16px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    guestMsgNote:    { marginTop: 14, padding: '10px 14px', background: 'rgba(255,200,120,0.12)', border: '1px solid rgba(255,200,120,0.4)', borderRadius: 8, color: t.text, fontSize: 12, lineHeight: 1.5 },
    bulkBar:         { position: 'fixed', bottom: 18, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 18, padding: '14px 20px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, boxShadow: '0 10px 30px rgba(60,40,120,0.18), 0 4px 12px rgba(60,40,120,0.10)', zIndex: 50, backdropFilter: 'blur(12px)' },
    bulkInfo:        { display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, color: t.text },
    bulkClear:       { background: 'transparent', border: 'none', color: t.textSoft, fontSize: 11, cursor: 'pointer', textDecoration: 'underline' },
    bulkActions:     { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    bulkTrackingGroup: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    bulkCombineLabel:  { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', background: `${t.accent}10`, border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, fontSize: 12, color: t.text, cursor: 'pointer', whiteSpace: 'nowrap' },
    bulkInput:       { padding: '7px 10px', fontSize: 12, fontFamily: 'inherit', border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, background: t.bg, color: t.text, outline: 'none', width: 320 },
    bulkPrimary:     { padding: '7px 14px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    bulkPrimaryDisabled: { padding: '7px 14px', background: `${t.accent}40`, color: t.accentText, border: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'not-allowed', opacity: 0.6 },
    bulkSecondary:   { padding: '7px 14px', background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, color: t.text, fontSize: 12, fontWeight: 500, cursor: 'pointer' },
    escalatedFlag:   { marginRight: 6, fontSize: 13 },
    labelReadyPill:  { display: 'inline-block', marginRight: 8, padding: '2px 8px', background: '#3a9a64', color: '#fff', textDecoration: 'none', borderRadius: 10, fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer' },
    clusterContName: { color: t.textSoft, fontSize: 12, fontStyle: 'italic' },
    shipTogetherBadge: { display: 'inline-block', marginLeft: 8, padding: '2px 8px', background: `${t.accent}18`, color: t.accent, border: `1px solid ${t.accent}40`, borderRadius: 10, fontSize: 10, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'help' },
    shipAllBtn: { marginLeft: 6, padding: '3px 10px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 10, fontSize: 10, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
    toast:        { position: 'fixed', bottom: 24, right: 24, padding: '12px 18px', borderRadius: 10, fontSize: 13, fontWeight: 500, color: '#fff', boxShadow: '0 10px 30px rgba(20,16,40,0.25)', cursor: 'pointer', zIndex: 200, maxWidth: 380, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 10, animation: 'ddd-toast-in 0.2s ease' },
    sessionBar:   { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, padding: '12px 16px', marginBottom: 16, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, flexWrap: 'wrap' },
    sessionStrip: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', marginBottom: 14, background: `${t.accent}10`, border: `1px solid ${t.accent}30`, borderRadius: 10, flexWrap: 'wrap', fontSize: 12, color: t.text },
    sessionStripText: { color: t.text, fontSize: 13 },
    sessionStripBtn:  { padding: '6px 12px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 7, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
    sessionStripLink: { background: 'transparent', border: 'none', color: t.accent, fontSize: 12, fontWeight: 500, cursor: 'pointer', padding: '4px 6px', textDecoration: 'none' },
    sessionStripDivider: { color: t.textSoft, padding: '0 4px' },
    sessionInfo:  { display: 'flex', alignItems: 'baseline', gap: 8 },
    sessionCount: { fontSize: 22, fontWeight: 700, color: t.accent },
    sessionLabel: { fontSize: 12, color: t.textSoft, fontWeight: 500 },
    sessionActions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    sessionBtn:   { padding: '7px 14px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    sessionBtnMuted: { padding: '7px 14px', background: 'transparent', color: t.textSoft, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, fontSize: 12, fontWeight: 500, cursor: 'not-allowed', opacity: 0.6 },
    sessionClear: { padding: '7px 12px', background: 'transparent', color: t.textSoft, border: 'none', fontSize: 11, cursor: 'pointer', textDecoration: 'underline' },
    sessionsPanel: { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, padding: '14px 18px', marginBottom: 16 },
    sessionsHeader: { fontSize: 11, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 600, marginBottom: 10 },
    sessionsList:  { display: 'flex', flexDirection: 'column', gap: 4 },
    sessionRow:    { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 4px', borderBottom: `1px solid ${t.surfaceBorder}` },
    sessionRowTitle: { fontSize: 13, fontWeight: 600, color: t.text, display: 'flex', alignItems: 'center', gap: 8 },
    sessionCurrentTag: { padding: '2px 8px', background: `${t.accent}20`, color: t.accent, borderRadius: 10, fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' },
    sessionRowMeta: { fontSize: 11, color: t.textSoft, marginTop: 2 },
    sessionRowBtn: { padding: '6px 12px', background: 'transparent', color: t.accent, border: `1px solid ${t.accent}40`, borderRadius: 7, fontSize: 11, fontWeight: 600, cursor: 'pointer' },
    sessionRowCurrent: { background: `${t.accent}08`, borderBottom: `1px solid ${t.accent}30` },
    toastSuccess: { background: '#3a9a64', borderLeft: '4px solid #2a7a50' },
    toastError:   { background: '#c25656', borderLeft: '4px solid #9a3a3a' },
    toastInfo:    { background: '#6a4ca6', borderLeft: '4px solid #5a3a8a' },
    escalatedRowEdge:{ boxShadow: `inset 3px 0 0 #e4a868` },
    cancelledRow:    { opacity: 0.55, textDecoration: 'line-through', textDecorationColor: 'rgba(180,80,80,0.4)' },
    actionRow:       { marginTop: 16, paddingTop: 14, borderTop: `1px dashed rgba(180,160,220,0.25)`, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' },
    escalateBtn:     { padding: '7px 14px', background: 'transparent', border: '1px solid #e4a868', color: '#8a5a2a', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    cancelBtn:       { padding: '7px 14px', background: 'transparent', border: '1px solid #d49090', color: '#9a4848', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    escalatedBanner: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', background: '#fff4e0', border: '1px solid #f0c890', borderRadius: 8, color: '#8a5a2a', fontSize: 13 },
    cancelledBanner: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', background: '#fce8e8', border: '1px solid #d8a8a8', borderRadius: 8, color: '#8a3a3a', fontSize: 13 },
    refundBtn:       { padding: '7px 14px', background: 'transparent', border: '1px solid #9890d4', color: '#5a4ca6', borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    refundedBanner:  { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', background: '#ece4ff', border: '1px solid #b4a0e0', borderRadius: 8, color: '#5a3a8a', fontSize: 13, flexWrap: 'wrap' },
    refundedMeta:    { marginLeft: 'auto', fontSize: 11, color: '#7a5fb8', fontStyle: 'italic' },
    labelGenerateRow:{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8, marginBottom: 10, flexWrap: 'wrap' },
    generateLabelBtn:{ padding: '8px 16px', background: `${t.accent}15`, color: t.accent, border: `1px solid ${t.accent}40`, borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    labelInfoBlock:  { marginTop: 8, marginBottom: 10, padding: '10px 14px', background: `${t.accent}08`, border: `1px solid ${t.accent}25`, borderRadius: 8 },
    labelDownloadBtn:{ display: 'inline-block', padding: '6px 14px', background: t.accent, color: t.accentText, textDecoration: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600 },
    clearEscalateBtn:{ marginLeft: 'auto', padding: '4px 10px', background: 'transparent', border: '1px solid #c89868', color: '#8a5a2a', borderRadius: 6, fontSize: 11, fontWeight: 500, cursor: 'pointer' },
    modalBackdrop:   { position: 'fixed', inset: 0, background: 'rgba(20,16,40,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 20 },
    modalCard:       { background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: 24, maxWidth: 460, width: '100%', display: 'flex', flexDirection: 'column', gap: 12, boxShadow: '0 20px 40px rgba(20,16,40,0.35)' },
    modalTitle:      { fontSize: 18, fontWeight: 700, color: t.text, margin: 0 },
    modalBody:       { fontSize: 13, color: t.textSoft, lineHeight: 1.55, margin: 0 },
    modalInput:      { padding: '10px 12px', fontSize: 13, fontFamily: 'inherit', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, background: t.surface, color: t.text, outline: 'none', resize: 'vertical' },
    modalActions:    { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
    modalCancel:     { padding: '8px 14px', background: 'transparent', border: `1px solid ${t.surfaceBorder}`, color: t.text, borderRadius: 7, fontSize: 13, cursor: 'pointer' },
    modalConfirm:    { padding: '8px 16px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 7, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    modalConfirmDanger: { padding: '8px 16px', background: '#c25656', color: '#fff', border: 'none', borderRadius: 7, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    deliveredNote:   { marginTop: 6, padding: '10px 14px', background: '#eef9f1', border: '1px solid #c8e8d4', borderRadius: 8, color: '#3a7a4e', fontSize: 13, fontWeight: 500, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
    undoBtn:         { background: 'transparent', border: '1px solid #88c896', color: '#3a7a4e', borderRadius: 6, padding: '4px 10px', fontSize: 12, fontWeight: 500, cursor: 'pointer' },
  }
}

// Renders the pre-ship photo block. Needs its own component so the
// useSignedOrderPhoto hook has a real component scope to live in (the
// previous inline IIFE pattern couldn't call hooks).
function PreShipPhoto({ item, uploading, s, onUpload, onRemove }) {
  const url = useSignedOrderPhoto(item.pre_ship_photo_path)
  if (url) {
    return (
      <div style={s.preShipRow}>
        <a href={url} target="_blank" rel="noopener noreferrer">
          <img src={url} alt="Pre-ship photo" style={s.preShipThumb} />
        </a>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ ...s.noteSaveBtn, textAlign: 'center', cursor: uploading ? 'default' : 'pointer', opacity: uploading ? 0.6 : 1 }}>
            {uploading ? 'Uploading…' : 'Replace'}
            <input type="file" accept="image/*" hidden disabled={uploading} onChange={e => onUpload(e.target.files?.[0])} />
          </label>
          <button style={s.preShipRemoveBtn} onClick={onRemove}>Remove</button>
        </div>
      </div>
    )
  }
  return (
    <label style={{ ...s.noteSaveBtn, display: 'inline-block', cursor: uploading ? 'default' : 'pointer', opacity: uploading ? 0.6 : 1 }}>
      {uploading ? 'Uploading…' : '+ Add Photo'}
      <input type="file" accept="image/*" hidden disabled={uploading} onChange={e => onUpload(e.target.files?.[0])} />
    </label>
  )
}

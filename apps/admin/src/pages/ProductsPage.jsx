import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import InlineAlert from '../ui/InlineAlert'

const TABS = ['active', 'inactive', 'deleted']

export default function ProductsPage() {
  const t = useTheme()
  const [tab, setTab] = useState('active')
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(null)

  useEffect(() => { load() }, [tab])

  async function load() {
    setLoading(true)
    let q = supabase
      .from('products')
      .select(`
        *, seller:profiles!products_seller_id_fkey(display_name, store_name, ship_from_city, ship_from_state)
      `)
      .order('created_at', { ascending: false })
      .limit(300)

    if (tab === 'active') q = q.eq('is_active', true).is('deleted_at', null)
    else if (tab === 'inactive') q = q.eq('is_active', false).is('deleted_at', null)
    else q = q.not('deleted_at', 'is', null)

    const { data } = await q
    setProducts(data ?? [])
    setLoading(false)
  }

  async function toggleActive(id, current) {
    await supabase.from('products').update({ is_active: !current }).eq('id', id)
    load()
  }

  async function softDelete(id) {
    await supabase.from('products').update({ deleted_at: new Date().toISOString() }).eq('id', id)
    load()
  }

  async function restore(id) {
    await supabase.from('products').update({ deleted_at: null }).eq('id', id)
    load()
  }

  const filtered = search.trim()
    ? products.filter(p => {
        const q = search.toLowerCase()
        return (p.name || '').toLowerCase().includes(q)
          || (p.type_key || '').toLowerCase().includes(q)
          || (p.brand || '').toLowerCase().includes(q)
          || (p.category || '').toLowerCase().includes(q)
          || (p.seller?.store_name || '').toLowerCase().includes(q)
          || (p.seller?.display_name || '').toLowerCase().includes(q)
      })
    : products

  const s = styles(t)

  return (
    <div>
      <h1 style={s.title}>Products</h1>

      <div style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={s.tabs}>
          {TABS.map(key => (
            <button key={key} onClick={() => { setTab(key); setExpanded(null) }}
              style={{ ...s.tab, ...(tab === key ? s.tabActive : {}) }}>
              {key.charAt(0).toUpperCase() + key.slice(1)}
            </button>
          ))}
        </div>
        <input
          type="text"
          placeholder="Search product, seller, category..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={s.search}
        />
        <span style={s.count}>{filtered.length} product{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {loading && <p style={s.muted}>Loading...</p>}
      {!loading && filtered.length === 0 && <p style={s.muted}>No {tab} products{search ? ' matching search' : ''}.</p>}

      {filtered.map(p => {
        const seller = p.seller?.store_name || p.seller?.display_name || 'Unknown'
        const isOpen = expanded === p.id
        const price = p.price ? `$${Number(p.price).toFixed(2)}` : '—'
        const priceMax = p.price_max ? ` – $${Number(p.price_max).toFixed(2)}` : ''
        const missing = []
        if (!p.name) missing.push('name')
        if (!p.price) missing.push('price')
        if (!p.description && !p.short_description) missing.push('description')
        if (!p.category) missing.push('category')
        if (!p.weight_oz) missing.push('weight')
        if (!p.length_in || !p.width_in || !p.height_in) missing.push('dimensions')

        return (
          <div key={p.id} style={s.card}>
            <div style={s.row} onClick={() => setExpanded(isOpen ? null : p.id)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={s.productName}>{p.name || p.type_key || 'Untitled'}</div>
                <div style={s.productSub}>
                  {seller}
                  {p.category && <> · {p.category}</>}
                  {p.subcategory && <> / {p.subcategory}</>}
                </div>
              </div>
              <div style={s.priceCol}>{price}{priceMax}</div>
              {missing.length > 0 && (
                <span style={s.warningBadge}>{missing.length} missing</span>
              )}
              {p.model_3d_status && (
                <span style={{ ...s.badge, background: p.model_3d_status === 'ready' ? '#1a3a2a' : '#3a3a1a', color: p.model_3d_status === 'ready' ? '#40c880' : '#c8b840' }}>
                  3D: {p.model_3d_status}
                </span>
              )}
              <span style={{ fontSize: 11, color: t.textSoft }}>{isOpen ? '▲' : '▼'}</span>
            </div>

            {isOpen && (
              <div style={s.detail}>
                <div style={s.detailGrid}>
                  <D t={t} label="Name" value={p.name} />
                  <D t={t} label="Type key" value={p.type_key} />
                  <D t={t} label="Brand" value={p.brand} />
                  <D t={t} label="Category" value={p.category} />
                  <D t={t} label="Subcategory" value={p.subcategory} />
                  <D t={t} label="Seller" value={seller} />
                  <D t={t} label="Location" value={p.seller?.ship_from_city ? `${p.seller.ship_from_city}, ${p.seller.ship_from_state}` : null} />
                  <D t={t} label="Price" value={`${price}${priceMax}`} />
                  {p.price_per_sqft && <D t={t} label="Per sq ft" value={`$${Number(p.price_per_sqft).toFixed(2)}`} />}
                  <D t={t} label="Rating" value={p.rating ? `${p.rating} (${p.review_count} reviews)` : null} />
                  <D t={t} label="Guarantee" value={p.guarantee} />
                  <D t={t} label="Processing" value={p.processing_days ? `${p.processing_days} days` : null} />
                  <D t={t} label="Shipping" value={p.shipping_type} />
                  {p.flat_rate && <D t={t} label="Flat rate" value={`$${Number(p.flat_rate).toFixed(2)}`} />}
                </div>

                <div style={s.detailGrid}>
                  <D t={t} label="Weight" value={p.weight_oz ? `${p.weight_oz} oz` : null} warn={!p.weight_oz} />
                  <D t={t} label="Dimensions" value={p.length_in ? `${p.length_in} × ${p.width_in} × ${p.height_in} in` : null} warn={!p.length_in} />
                  <D t={t} label="Material" value={p.primary_material} />
                  <D t={t} label="Finish" value={p.surface_finish || p.paint_finish} />
                  {p.wattage && <D t={t} label="Wattage" value={`${p.wattage}W`} />}
                  {p.kelvin && <D t={t} label="Color temp" value={`${p.kelvin}K`} />}
                  <D t={t} label="Customizable" value={p.is_customizable ? `Yes (${p.customization_type})` : null} />
                  <D t={t} label="Floor finish" value={p.is_floor_finish ? 'Yes' : null} />
                  <D t={t} label="Wall finish" value={p.is_wall_finish ? 'Yes' : null} />
                </div>

                {(p.description || p.short_description) && (
                  <div style={{ marginTop: 8 }}>
                    <div style={s.dLabel}>Description</div>
                    <div style={{ fontSize: 13, color: t.text, lineHeight: 1.6 }}>{p.description || p.short_description}</div>
                  </div>
                )}

                {missing.length > 0 && (
                  <div style={{ marginTop: 12, padding: '8px 12px', background: '#c8b84010', border: '1px solid #c8b84030', borderRadius: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#c8b840' }}>Missing fields: {missing.join(', ')}</span>
                  </div>
                )}

                {p.seller_id && (
                  <InlineAlert
                    recipientId={p.seller_id}
                    recipientName={seller}
                    defaultCategory="stock"
                    defaultTitle={`Re: ${p.name || p.type_key || 'your listing'}`}
                  />
                )}

                <div style={s.actions}>
                  {tab !== 'deleted' && (
                    <>
                      <button style={p.is_active ? s.deactivateBtn : s.activateBtn} onClick={() => toggleActive(p.id, p.is_active)}>
                        {p.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                      <button style={s.deleteBtn} onClick={() => softDelete(p.id)}>Remove listing</button>
                    </>
                  )}
                  {tab === 'deleted' && (
                    <button style={s.activateBtn} onClick={() => restore(p.id)}>Restore</button>
                  )}
                </div>

                <div style={{ fontSize: 10, color: t.textSoft, marginTop: 10, fontFamily: 'monospace' }}>
                  ID: {p.id} · Created {new Date(p.created_at).toLocaleDateString()}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function D({ t, label, value, warn }) {
  if (!value && !warn) return null
  return (
    <div>
      <div style={{ fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: warn ? '#c84040' : t.text, wordBreak: 'break-word' }}>{value || 'Not set'}</div>
    </div>
  )
}

function styles(t) {
  return {
    title:        { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 20 },
    tabs:         { display: 'flex', gap: 4, flexWrap: 'wrap' },
    tab:          { padding: '8px 16px', fontSize: 13, fontWeight: 600, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    tabActive:    { background: `${t.accent}18`, borderColor: t.accent, color: t.accent },
    search:       { padding: '9px 14px', fontSize: 13, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit', minWidth: 240 },
    count:        { fontSize: 12, color: t.textSoft },
    muted:        { fontSize: 13, color: t.textSoft },

    card:         { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, marginBottom: 8, overflow: 'hidden' },
    row:          { display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', cursor: 'pointer' },
    productName:  { fontSize: 14, fontWeight: 600, color: t.text },
    productSub:   { fontSize: 12, color: t.textSoft, marginTop: 2 },
    priceCol:     { fontSize: 14, fontWeight: 700, color: t.text, flexShrink: 0 },
    badge:        { display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 10, fontWeight: 600, flexShrink: 0 },
    warningBadge: { display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 10, fontWeight: 600, flexShrink: 0, background: '#c8b84018', color: '#c8b840' },

    detail:       { padding: '16px 18px 18px', borderTop: `1px solid ${t.surfaceBorder}` },
    detailGrid:   { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px 20px', marginBottom: 12 },
    dLabel:       { fontSize: 10, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 4 },

    actions:       { display: 'flex', gap: 8, marginTop: 14 },
    activateBtn:   { padding: '8px 18px', fontSize: 12, fontWeight: 600, background: '#2a9a6a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' },
    deactivateBtn: { padding: '8px 18px', fontSize: 12, fontWeight: 600, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    deleteBtn:     { padding: '8px 18px', fontSize: 12, fontWeight: 600, background: '#c0404018', color: '#c04040', border: '1px solid #c0404030', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' },
  }
}

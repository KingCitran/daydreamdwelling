import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'
import { supabase } from '@shared/supabase'

const STAR_FILTERS = ['All', '5★', '4★', '3★ & below']

function starsDisplay(n) {
  return Array.from({ length: 5 }, (_, i) => i < n ? '★' : '☆').join('')
}

function timeAgo(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function ReviewsPage() {
  const t = useTheme()
  const { user } = useAuth()
  const [reviews, setReviews] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('All')
  const [replies, setReplies] = useState({})

  useEffect(() => { if (user) load() }, [user])

  async function load() {
    setLoading(true)

    // Get all products for this seller, then reviews on those products
    const { data: products } = await supabase
      .from('products')
      .select('id')
      .eq('seller_id', user.id)
      .is('deleted_at', null)

    if (!products || products.length === 0) {
      setReviews([])
      setLoading(false)
      return
    }

    const productIds = products.map(p => p.id)
    const { data } = await supabase
      .from('reviews')
      .select(`
        id, rating, body, seller_reply, created_at, product_id,
        reviewer:profiles!reviews_user_id_fkey(display_name),
        product:products!reviews_product_id_fkey(label, name)
      `)
      .in('product_id', productIds)
      .order('created_at', { ascending: false })

    setReviews(data ?? [])
    setLoading(false)
  }

  const visible = reviews.filter(r => {
    if (filter === '5★')        return r.rating === 5
    if (filter === '4★')        return r.rating === 4
    if (filter === '3★ & below') return r.rating <= 3
    return true
  })

  const avg = reviews.length > 0
    ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1)
    : '—'
  const dist = [5, 4, 3, 2, 1].map(n => ({ n, count: reviews.filter(r => r.rating === n).length }))
  const maxDist = Math.max(...dist.map(d => d.count), 1)

  function toggleReply(id) {
    setReplies(prev => ({ ...prev, [id]: { open: !prev[id]?.open, text: prev[id]?.text ?? '' } }))
  }

  function setReplyText(id, text) {
    setReplies(prev => ({ ...prev, [id]: { ...prev[id], text } }))
  }

  async function sendReply(id) {
    const text = replies[id]?.text?.trim()
    if (!text) return
    await supabase.from('reviews').update({ seller_reply: text }).eq('id', id)
    setReviews(prev => prev.map(r => r.id === id ? { ...r, seller_reply: text } : r))
    setReplies(prev => ({ ...prev, [id]: { open: false, text: '' } }))
  }

  return (
    <div style={{ maxWidth: 700 }}>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 26, fontWeight: 700, color: t.text, marginBottom: 4 }}>Reviews</h1>
        <p style={{ fontSize: 13, color: t.textSoft }}>What your customers are saying.</p>
      </div>

      {/* Summary card */}
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 16, padding: '22px 24px', marginBottom: 20, display: 'flex', gap: 32, alignItems: 'center' }}>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <div style={{ fontSize: 48, fontWeight: 800, color: t.text, lineHeight: 1 }}>{avg}</div>
          {reviews.length > 0 && (
            <div style={{ fontSize: 18, color: t.accent, letterSpacing: 2, margin: '6px 0 4px' }}>{starsDisplay(Math.round(+avg))}</div>
          )}
          <div style={{ fontSize: 12, color: t.textSoft }}>{reviews.length} review{reviews.length !== 1 ? 's' : ''}</div>
        </div>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {dist.map(({ n, count }) => (
            <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11, color: t.textSoft, width: 16, textAlign: 'right', flexShrink: 0 }}>{n}</span>
              <span style={{ fontSize: 10, color: t.accent }}>★</span>
              <div style={{ flex: 1, height: 6, background: t.surfaceBorder, borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${(count / maxDist) * 100}%`, background: t.accent, borderRadius: 4, transition: 'width 0.4s' }} />
              </div>
              <span style={{ fontSize: 11, color: t.textSoft, width: 18, flexShrink: 0 }}>{count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Filter tabs */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 18 }}>
        {STAR_FILTERS.map(f => (
          <button key={f} onClick={() => setFilter(f)}
            style={{ padding: '6px 14px', borderRadius: 20, border: `1px solid ${filter === f ? t.accent : t.surfaceBorder}`, background: filter === f ? `${t.accent}18` : 'transparent', color: filter === f ? t.accent : t.textSoft, fontSize: 12, fontWeight: filter === f ? 600 : 500, cursor: 'pointer' }}>
            {f}
          </button>
        ))}
      </div>

      {loading && <p style={{ fontSize: 13, color: t.textSoft }}>Loading...</p>}

      {!loading && reviews.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 0', color: t.textSoft }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>✦</div>
          <p style={{ fontSize: 14 }}>No reviews yet. They'll show up here as buyers review your products.</p>
        </div>
      )}

      {/* Review list */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {visible.map(r => {
          const reply = replies[r.id] ?? {}
          const reviewer = r.reviewer?.display_name || 'Anonymous'
          const productName = r.product?.label || r.product?.name || 'Product'
          return (
            <div key={r.id} style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '18px 20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 3 }}>
                    <span style={{ fontSize: 14, color: t.accent, letterSpacing: 1 }}>{starsDisplay(r.rating)}</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: t.text }}>{reviewer}</span>
                  </div>
                  <p style={{ fontSize: 11, color: t.textSoft }}>{productName} · {timeAgo(r.created_at)}</p>
                </div>
              </div>
              {r.body && <p style={{ fontSize: 13, color: t.text, lineHeight: 1.7, marginBottom: 12 }}>{r.body}</p>}

              {r.seller_reply ? (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${t.surfaceBorder}` }}>
                  <p style={{ fontSize: 11, fontWeight: 700, color: t.accent, marginBottom: 4 }}>Your reply</p>
                  <p style={{ fontSize: 12, color: t.textSoft, lineHeight: 1.6 }}>{r.seller_reply}</p>
                </div>
              ) : (
                <>
                  <button onClick={() => toggleReply(r.id)}
                    style={{ fontSize: 12, fontWeight: 600, color: t.accent, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                    {reply.open ? 'Cancel' : 'Reply'}
                  </button>
                  {reply.open && (
                    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <textarea
                        style={{ padding: '10px 12px', background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, fontSize: 13, resize: 'vertical', height: 80, outline: 'none', fontFamily: 'inherit' }}
                        placeholder="Write a public reply..."
                        value={reply.text ?? ''}
                        onChange={e => setReplyText(r.id, e.target.value)}
                      />
                      <button onClick={() => sendReply(r.id)} disabled={!reply.text?.trim()}
                        style={{ alignSelf: 'flex-end', padding: '8px 18px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: reply.text?.trim() ? 1 : 0.5 }}>
                        Post reply
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

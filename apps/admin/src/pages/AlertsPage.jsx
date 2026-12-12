import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'
import { supabase } from '@shared/supabase'

const CATEGORIES = [
  { key: 'platform', label: 'General', icon: '◉' },
  { key: 'order',    label: 'Order help', icon: '◫' },
  { key: 'contest',  label: 'Contest', icon: '✦' },
  { key: 'payout',   label: 'Payout', icon: '◇' },
  { key: 'stock',    label: 'Stock / Listing', icon: '⊞' },
  { key: 'seller',   label: 'Seller help', icon: '◈' },
]

function timeAgo(ts) {
  if (!ts) return ''
  const diff = Date.now() - new Date(ts).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

export default function AlertsPage() {
  const t = useTheme()
  const { user } = useAuth()
  const [sellers, setSellers] = useState([])
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(false)

  // Compose state
  const [target, setTarget] = useState('all')       // 'all' or seller UUID
  const [category, setCategory] = useState('platform')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)

  useEffect(() => {
    loadSellers()
    loadHistory()
  }, [])

  async function loadSellers() {
    const { data } = await supabase
      .from('profiles')
      .select('id, display_name, store_name')
      .eq('seller_status', 'approved')
      .order('store_name')
    setSellers(data ?? [])
  }

  async function loadHistory() {
    setLoading(true)
    const { data } = await supabase
      .from('notifications')
      .select('id, user_id, type, title, body, created_at, profiles!notifications_user_id_fkey(display_name, store_name)')
      .order('created_at', { ascending: false })
      .limit(50)
    setHistory(data ?? [])
    setLoading(false)
  }

  async function send() {
    if (!title.trim()) return
    setSending(true)
    setSent(false)

    const recipients = target === 'all'
      ? sellers.map(s => s.id)
      : [target]

    const rows = recipients.map(uid => ({
      user_id: uid,
      type: category,
      title: title.trim(),
      body: body.trim() || null,
      related_seller_id: user.id,
      read: false,
    }))

    // Insert in batches of 50
    for (let i = 0; i < rows.length; i += 50) {
      await supabase.from('notifications').insert(rows.slice(i, i + 50))
    }

    setSending(false)
    setSent(true)
    setTitle('')
    setBody('')
    loadHistory()
  }

  const s = styles(t)

  return (
    <div>
      <h1 style={s.title}>Alerts & Messages</h1>

      <div style={s.columns}>
        {/* Compose */}
        <div style={s.composeCard}>
          <div style={s.sectionTitle}>Send notification</div>

          {/* Recipient */}
          <label style={s.label}>Send to</label>
          <select value={target} onChange={e => setTarget(e.target.value)} style={s.select}>
            <option value="all">All sellers ({sellers.length})</option>
            {sellers.map(sel => (
              <option key={sel.id} value={sel.id}>
                {sel.store_name || sel.display_name || 'Unnamed'}
              </option>
            ))}
          </select>

          {/* Category */}
          <label style={s.label}>Category</label>
          <div style={s.catGrid}>
            {CATEGORIES.map(cat => (
              <button key={cat.key}
                onClick={() => setCategory(cat.key)}
                style={{ ...s.catBtn, ...(category === cat.key ? s.catBtnActive : {}) }}>
                <span>{cat.icon}</span>
                <span>{cat.label}</span>
              </button>
            ))}
          </div>

          {/* Title */}
          <label style={s.label}>Title</label>
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="e.g. Holiday shipping deadline reminder"
            style={s.input}
          />

          {/* Body */}
          <label style={s.label}>Message (optional)</label>
          <textarea
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="Add details here..."
            rows={4}
            style={{ ...s.input, resize: 'vertical', minHeight: 80 }}
          />

          {/* Send */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <button onClick={send} disabled={sending || !title.trim()} style={{ ...s.sendBtn, opacity: sending || !title.trim() ? 0.5 : 1 }}>
              {sending ? 'Sending...' : target === 'all' ? `Send to all ${sellers.length} sellers` : 'Send'}
            </button>
            {sent && <span style={{ fontSize: 13, color: '#2a9a6a', fontWeight: 600 }}>Sent</span>}
          </div>
        </div>

        {/* History */}
        <div style={s.historyCard}>
          <div style={s.sectionTitle}>Sent history</div>
          {loading && <p style={s.muted}>Loading...</p>}
          {!loading && history.length === 0 && <p style={s.muted}>No notifications sent yet.</p>}

          {history.map(n => {
            const cat = CATEGORIES.find(c => c.key === n.type) ?? CATEGORIES[0]
            const recipient = n.profiles?.store_name || n.profiles?.display_name || 'Unknown'
            return (
              <div key={n.id} style={s.historyRow}>
                <div style={s.historyIcon}>{cat.icon}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={s.historyTitle}>{n.title}</div>
                  <div style={s.historyMeta}>
                    To: {recipient} · {cat.label} · {timeAgo(n.created_at)}
                  </div>
                  {n.body && <div style={s.historyBody}>{n.body}</div>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function styles(t) {
  return {
    title:        { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 24 },
    muted:        { fontSize: 13, color: t.textSoft },
    columns:      { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 },
    sectionTitle: { fontSize: 14, fontWeight: 700, color: t.text, marginBottom: 16 },

    // Compose
    composeCard:  { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '20px 24px' },
    label:        { display: 'block', fontSize: 11, fontWeight: 600, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6, marginTop: 14 },
    select:       { width: '100%', padding: '10px 12px', fontSize: 13, background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit', cursor: 'pointer' },
    input:        { width: '100%', padding: '10px 12px', fontSize: 13, background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' },
    catGrid:      { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 },
    catBtn:       { display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', fontSize: 12, fontWeight: 500, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, cursor: 'pointer', fontFamily: 'inherit' },
    catBtnActive: { background: `${t.accent}15`, borderColor: t.accent, color: t.accent, fontWeight: 600 },
    sendBtn:      { padding: '12px 28px', fontSize: 14, fontWeight: 700, background: t.accent, color: t.accentText, border: 'none', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit' },

    // History
    historyCard:  { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '20px 24px', maxHeight: 600, overflowY: 'auto' },
    historyRow:   { display: 'flex', gap: 10, padding: '12px 0', borderBottom: `1px solid ${t.surfaceBorder}` },
    historyIcon:  { width: 30, height: 30, borderRadius: 8, background: `${t.accent}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: t.accent, flexShrink: 0 },
    historyTitle: { fontSize: 13, fontWeight: 600, color: t.text },
    historyMeta:  { fontSize: 11, color: t.textSoft, marginTop: 2 },
    historyBody:  { fontSize: 12, color: t.textSoft, marginTop: 4, lineHeight: 1.5 },
  }
}

import { useState } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'
import { supabase } from '@shared/supabase'

const CATEGORIES = [
  { key: 'platform', label: 'General' },
  { key: 'order',    label: 'Order' },
  { key: 'contest',  label: 'Contest' },
  { key: 'seller',   label: 'Seller help' },
  { key: 'stock',    label: 'Stock' },
  { key: 'payout',   label: 'Payout' },
]

/**
 * Inline alert composer — drop into any expanded card.
 * Props:
 *   recipientId    – user UUID
 *   recipientName  – display name (shown in UI)
 *   defaultCategory – pre-select a category key
 *   defaultTitle    – pre-fill the title
 */
export default function InlineAlert({ recipientId, recipientName, defaultCategory, defaultTitle }) {
  const t = useTheme()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState(defaultCategory || 'platform')
  const [title, setTitle] = useState(defaultTitle || '')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)

  async function send() {
    if (!title.trim()) return
    setSending(true)
    await supabase.from('notifications').insert({
      user_id: recipientId,
      type: category,
      title: title.trim(),
      body: body.trim() || null,
      related_seller_id: user.id,
      read: false,
    })
    setSending(false)
    setSent(true)
    setTitle('')
    setBody('')
    setTimeout(() => setSent(false), 3000)
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '7px 14px', fontSize: 12, fontWeight: 600,
        background: `${t.accent}12`, color: t.accent,
        border: `1px solid ${t.accent}30`, borderRadius: 8,
        cursor: 'pointer', fontFamily: 'inherit',
      }}>
        Send message to {recipientName || 'seller'}
      </button>
    )
  }

  return (
    <div style={{
      marginTop: 10, padding: '14px 16px',
      background: `${t.accent}06`, border: `1px solid ${t.accent}20`,
      borderRadius: 10,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: t.text }}>
          Message {recipientName || 'seller'}
        </span>
        <button onClick={() => setOpen(false)} style={{
          background: 'none', border: 'none', color: t.textSoft,
          fontSize: 16, cursor: 'pointer', padding: '0 4px',
        }}>×</button>
      </div>

      {/* Category row */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
        {CATEGORIES.map(cat => (
          <button key={cat.key} onClick={() => setCategory(cat.key)} style={{
            padding: '4px 10px', fontSize: 11, fontWeight: category === cat.key ? 600 : 500,
            background: category === cat.key ? `${t.accent}18` : 'transparent',
            border: `1px solid ${category === cat.key ? t.accent : t.surfaceBorder}`,
            borderRadius: 6, color: category === cat.key ? t.accent : t.textSoft,
            cursor: 'pointer', fontFamily: 'inherit',
          }}>{cat.label}</button>
        ))}
      </div>

      <input
        type="text" value={title} onChange={e => setTitle(e.target.value)}
        placeholder="Title..."
        style={{
          width: '100%', padding: '8px 10px', fontSize: 13,
          background: t.surface, border: `1px solid ${t.surfaceBorder}`,
          borderRadius: 6, color: t.text, outline: 'none',
          fontFamily: 'inherit', boxSizing: 'border-box', marginBottom: 6,
        }}
      />
      <textarea
        value={body} onChange={e => setBody(e.target.value)}
        placeholder="Details (optional)..."
        rows={2}
        style={{
          width: '100%', padding: '8px 10px', fontSize: 12,
          background: t.surface, border: `1px solid ${t.surfaceBorder}`,
          borderRadius: 6, color: t.text, outline: 'none',
          fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical',
          marginBottom: 8,
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={send} disabled={sending || !title.trim()} style={{
          padding: '8px 20px', fontSize: 12, fontWeight: 700,
          background: t.accent, color: t.accentText,
          border: 'none', borderRadius: 8, cursor: 'pointer',
          fontFamily: 'inherit', opacity: sending || !title.trim() ? 0.5 : 1,
        }}>
          {sending ? 'Sending...' : 'Send'}
        </button>
        {sent && <span style={{ fontSize: 12, color: '#2a9a6a', fontWeight: 600 }}>Sent</span>}
      </div>
    </div>
  )
}

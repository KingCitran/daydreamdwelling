import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'
import { supabase } from '@shared/supabase'

const TYPE_META = {
  order:    { icon: '◈', label: 'Order' },
  shipped:  { icon: '⊟', label: 'Shipment' },
  review:   { icon: '✦', label: 'Review' },
  payout:   { icon: '◇', label: 'Payout' },
  stock:    { icon: '⊞', label: 'Stock' },
  platform: { icon: '◉', label: 'Platform' },
  contest:  { icon: '✦', label: 'Contest' },
  seller:   { icon: '◈', label: 'Seller help' },
}

function timeAgo(ts) {
  if (!ts) return ''
  const diff = Date.now() - new Date(ts).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

const FILTERS = ['All', 'Unread', 'Orders', 'Platform', 'Contests']
const FILTER_MAP = { Orders: 'order', Platform: 'platform', Contests: 'contest' }

export default function NotificationsPage() {
  const t = useTheme()
  const { user } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('All')

  useEffect(() => { if (user) load() }, [user])

  // Poll for new notifications every 30s (simpler than realtime, no 404s)
  useEffect(() => {
    if (!user) return
    const interval = setInterval(load, 30000)
    return () => clearInterval(interval)
  }, [user])

  async function load() {
    setLoading(true)
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) console.error('[Notifications] load error:', error)
    setItems(data ?? [])
    setLoading(false)
  }

  const unreadCount = items.filter(n => !n.read).length

  async function markAllRead() {
    const unreadIds = items.filter(n => !n.read).map(n => n.id)
    if (unreadIds.length === 0) return
    await supabase.from('notifications').update({ read: true }).in('id', unreadIds)
    setItems(prev => prev.map(n => ({ ...n, read: true })))
  }

  async function markRead(id) {
    await supabase.from('notifications').update({ read: true }).eq('id', id)
    setItems(prev => prev.map(n => n.id === id ? { ...n, read: true } : n))
  }

  const visible = items.filter(n => {
    if (filter === 'Unread') return !n.read
    if (FILTER_MAP[filter]) return n.type === FILTER_MAP[filter]
    return true
  })

  return (
    <div style={{ maxWidth: 680 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: t.text, marginBottom: 4 }}>
            Notifications
            {unreadCount > 0 && (
              <span style={{ marginLeft: 10, fontSize: 14, fontWeight: 700, background: t.accent, color: t.accentText, borderRadius: 20, padding: '2px 10px' }}>
                {unreadCount}
              </span>
            )}
          </h1>
          <p style={{ fontSize: 13, color: t.textSoft }}>Order updates, platform announcements, and messages from DaydreamDwelling.</p>
        </div>
        {unreadCount > 0 && (
          <button onClick={markAllRead}
            style={{ padding: '8px 14px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, fontSize: 12, fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}>
            Mark all read
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 18, flexWrap: 'wrap' }}>
        {FILTERS.map(f => (
          <button key={f} onClick={() => setFilter(f)}
            style={{ padding: '6px 14px', borderRadius: 20, border: `1px solid ${filter === f ? t.accent : t.surfaceBorder}`, background: filter === f ? `${t.accent}18` : 'transparent', color: filter === f ? t.accent : t.textSoft, fontSize: 12, fontWeight: filter === f ? 600 : 500, cursor: 'pointer' }}>
            {f}
          </button>
        ))}
      </div>

      {loading && <p style={{ fontSize: 13, color: t.textSoft }}>Loading...</p>}

      {!loading && visible.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '60px 0', color: t.textSoft }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>◉</div>
          <p style={{ fontSize: 14 }}>{filter === 'All' ? 'No notifications yet.' : `No ${filter.toLowerCase()} notifications.`}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {visible.map(n => {
            const meta = TYPE_META[n.type] ?? TYPE_META.platform
            return (
              <div key={n.id} onClick={() => !n.read && markRead(n.id)}
                style={{ display: 'flex', gap: 14, padding: '16px 18px', borderRadius: 12, background: n.read ? 'transparent' : t.surface, border: `1px solid ${n.read ? 'transparent' : t.surfaceBorder}`, cursor: n.read ? 'default' : 'pointer', transition: 'background 0.15s' }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: `${t.accent}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, color: t.accent, flexShrink: 0 }}>
                  {meta.icon}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: t.accent, textTransform: 'uppercase', letterSpacing: '0.8px' }}>{meta.label}</span>
                    <span style={{ fontSize: 10, color: t.textSoft }}>{timeAgo(n.created_at)}</span>
                    {!n.read && <span style={{ width: 6, height: 6, borderRadius: '50%', background: t.accent, flexShrink: 0 }} />}
                  </div>
                  <p style={{ fontSize: 13, fontWeight: n.read ? 500 : 700, color: t.text, marginBottom: 3 }}>{n.title}</p>
                  {n.body && <p style={{ fontSize: 12, color: t.textSoft, lineHeight: 1.5 }}>{n.body}</p>}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

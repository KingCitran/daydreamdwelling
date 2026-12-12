import { useState, useEffect } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'

function fmt(cents) {
  if (cents == null || cents === 0) return '$0'
  if (cents >= 100000) return `$${(cents / 100000).toFixed(1)}k`
  return `$${(cents / 100).toFixed(2)}`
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
  return `${days}d ago`
}

export default function DashboardPage({ onNavigate }) {
  const t = useTheme()
  const [data, setData] = useState(null)

  useEffect(() => { load() }, [])

  async function load() {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const todayISO = today.toISOString()
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const prevWeek = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()

    const [
      { count: totalUsers },
      { count: newUsersWeek },
      { count: approvedSellers },
      { count: pendingSellers },
      { count: totalOrders },
      { count: ordersToday },
      { count: ordersThisWeek },
      { count: ordersPrevWeek },
      { data: gmvData },
      { data: gmvTodayData },
      { data: gmvWeekData },
      { data: gmvPrevWeekData },
      { count: pendingArtists },
      { count: activeProducts },
      { data: unfulfilled },
      { data: recentOrders },
      { data: recentSignups },
      { data: recentSellers },
    ] = await Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase.from('profiles').select('id', { count: 'exact', head: true }).gte('created_at', weekAgo),
      supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('seller_status', 'approved'),
      supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('seller_status', 'pending'),
      supabase.from('orders').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      supabase.from('orders').select('id', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', todayISO),
      supabase.from('orders').select('id', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', weekAgo),
      supabase.from('orders').select('id', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', prevWeek).lt('created_at', weekAgo),
      supabase.from('orders').select('total_cents').in('status', ['paid', 'shipped', 'delivered']).is('deleted_at', null),
      supabase.from('orders').select('total_cents').in('status', ['paid', 'shipped', 'delivered']).is('deleted_at', null).gte('created_at', todayISO),
      supabase.from('orders').select('total_cents').in('status', ['paid', 'shipped', 'delivered']).is('deleted_at', null).gte('created_at', weekAgo),
      supabase.from('orders').select('total_cents').in('status', ['paid', 'shipped', 'delivered']).is('deleted_at', null).gte('created_at', prevWeek).lt('created_at', weekAgo),
      supabase.from('artist_tracks').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
      supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_active', true).is('deleted_at', null),
      supabase.from('orders').select('id, total_cents, created_at, profiles!orders_user_id_fkey(display_name)').eq('status', 'paid').is('deleted_at', null).order('created_at', { ascending: false }).limit(10),
      supabase.from('orders').select('id, status, total_cents, guest_email, created_at, profiles!orders_user_id_fkey(display_name)').is('deleted_at', null).order('created_at', { ascending: false }).limit(8),
      supabase.from('profiles').select('id, display_name, created_at').order('created_at', { ascending: false }).limit(5),
      supabase.from('profiles').select('id, display_name, store_name, seller_status, seller_applied_at').eq('seller_status', 'pending').order('seller_applied_at', { ascending: false }).limit(5),
    ])

    const sum = arr => (arr ?? []).reduce((s, r) => s + (r.total_cents ?? 0), 0)
    const gmv = sum(gmvData)
    const gmvToday = sum(gmvTodayData)
    const gmvWeek = sum(gmvWeekData)
    const gmvPrevWeek = sum(gmvPrevWeekData)

    setData({
      totalUsers: totalUsers ?? 0,
      newUsersWeek: newUsersWeek ?? 0,
      approvedSellers: approvedSellers ?? 0,
      pendingSellers: pendingSellers ?? 0,
      totalOrders: totalOrders ?? 0,
      ordersToday: ordersToday ?? 0,
      ordersThisWeek: ordersThisWeek ?? 0,
      ordersPrevWeek: ordersPrevWeek ?? 0,
      gmv, gmvToday, gmvWeek, gmvPrevWeek,
      pendingArtists: pendingArtists ?? 0,
      activeProducts: activeProducts ?? 0,
      unfulfilled: unfulfilled ?? [],
      recentOrders: recentOrders ?? [],
      recentSignups: recentSignups ?? [],
      recentSellers: recentSellers ?? [],
    })
  }

  const s = styles(t)
  if (!data) return <div style={s.loading}>Loading...</div>

  // Build task list — always show all categories
  const tasks = [
    {
      label: data.unfulfilled.length > 0
        ? `${data.unfulfilled.length} order${data.unfulfilled.length > 1 ? 's' : ''} awaiting fulfillment`
        : 'No orders awaiting fulfillment',
      action: 'orders',
      severity: data.unfulfilled.length > 0 ? 'high' : 'done',
      count: data.unfulfilled.length,
    },
    {
      label: data.pendingSellers > 0
        ? `${data.pendingSellers} seller application${data.pendingSellers > 1 ? 's' : ''} to review`
        : 'No seller applications pending',
      action: 'sellers',
      severity: data.pendingSellers > 0 ? 'medium' : 'done',
      count: data.pendingSellers,
    },
    {
      label: data.pendingArtists > 0
        ? `${data.pendingArtists} artist track${data.pendingArtists > 1 ? 's' : ''} awaiting approval`
        : 'No artist tracks pending',
      action: 'artists',
      severity: data.pendingArtists > 0 ? 'medium' : 'done',
      count: data.pendingArtists,
    },
  ]

  const weekTrend = data.ordersPrevWeek > 0
    ? Math.round(((data.ordersThisWeek - data.ordersPrevWeek) / data.ordersPrevWeek) * 100)
    : data.ordersThisWeek > 0 ? 100 : 0
  const revTrend = data.gmvPrevWeek > 0
    ? Math.round(((data.gmvWeek - data.gmvPrevWeek) / data.gmvPrevWeek) * 100)
    : data.gmvWeek > 0 ? 100 : 0

  return (
    <div>
      <h1 style={s.title}>Dashboard</h1>

      {/* Top tasks */}
      <div style={s.tasksCard}>
        <div style={s.tasksTitle}>Things to do</div>
        {tasks.map((task, i) => (
          <div key={i} style={{ ...s.taskRow, ...(task.severity === 'done' ? s.taskRowDone : {}) }} onClick={() => onNavigate(task.action)}>
            <span style={{ ...s.taskDot, background: task.severity === 'high' ? '#c04040' : task.severity === 'medium' ? '#c8b840' : '#2a9a6a' }} />
            <span style={{ ...s.taskLabel, ...(task.severity === 'done' ? { color: t.textSoft } : {}) }}>{task.label}</span>
            {task.count > 0 && <span style={s.taskCount}>{task.count}</span>}
            <span style={s.taskArrow}>→</span>
          </div>
        ))}
      </div>

      {/* Metrics strip */}
      <div style={s.metricsStrip}>
        <MetricCard t={t} label="Today's revenue" value={fmt(data.gmvToday)} />
        <MetricCard t={t} label="Orders today" value={data.ordersToday} />
        <MetricCard t={t} label="Revenue this week" value={fmt(data.gmvWeek)} trend={revTrend} />
        <MetricCard t={t} label="Orders this week" value={data.ordersThisWeek} trend={weekTrend} />
        <MetricCard t={t} label="Total GMV" value={fmt(data.gmv)} accent />
      </div>

      {/* Two-column layout */}
      <div style={s.columns}>
        {/* Left: Activity feed */}
        <div style={s.colLeft}>
          <div style={s.feedCard}>
            <div style={s.feedTitle}>Recent activity</div>
            {data.recentOrders.length === 0 && data.recentSignups.length === 0 && (
              <p style={s.muted}>No recent activity yet.</p>
            )}
            {data.recentOrders.map(o => {
              const buyer = o.profiles?.display_name || o.guest_email || 'Guest'
              const statusColors = { pending: '#c8b840', paid: '#40c880', shipped: '#4080c8', cancelled: '#c04040', refunded: '#a040c8' }
              return (
                <div key={o.id} style={s.feedRow} onClick={() => onNavigate('orders')}>
                  <div style={{ ...s.feedIcon, background: '#1a3a2a' }}>$</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={s.feedText}>
                      <strong>{buyer}</strong> placed an order for {fmt(o.total_cents)}
                    </div>
                    <div style={s.feedTime}>{timeAgo(o.created_at)}</div>
                  </div>
                  <span style={{ ...s.feedBadge, color: statusColors[o.status] || t.textSoft }}>{o.status}</span>
                </div>
              )
            })}
            {data.recentSignups.slice(0, 4).map(u => (
              <div key={u.id} style={s.feedRow} onClick={() => onNavigate('users')}>
                <div style={{ ...s.feedIcon, background: '#1a2a3a' }}>+</div>
                <div style={{ flex: 1 }}>
                  <div style={s.feedText}><strong>{u.display_name || 'Someone'}</strong> joined the platform</div>
                  <div style={s.feedTime}>{timeAgo(u.created_at)}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Unfulfilled orders */}
          {data.unfulfilled.length > 0 && (
            <div style={s.feedCard}>
              <div style={s.feedTitle}>Awaiting fulfillment</div>
              {data.unfulfilled.map(o => (
                <div key={o.id} style={s.feedRow} onClick={() => onNavigate('orders')}>
                  <div style={{ ...s.feedIcon, background: '#3a3a1a' }}>!</div>
                  <div style={{ flex: 1 }}>
                    <div style={s.feedText}>Order {o.id.slice(0, 8)} — {fmt(o.total_cents)}</div>
                    <div style={s.feedTime}>{timeAgo(o.created_at)} · {o.profiles?.display_name || 'Guest'}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Quick actions + summary */}
        <div style={s.colRight}>
          {/* Quick actions */}
          <div style={s.actionsCard}>
            <div style={s.feedTitle}>Quick actions</div>
            {[
              { label: 'View orders', key: 'orders' },
              { label: 'Send alerts', key: 'alerts' },
              { label: 'Review sellers', key: 'sellers' },
              { label: 'Manage products', key: 'products' },
              { label: 'Seller health', key: 'health' },
              { label: 'Manage contests', key: 'contests' },
              { label: 'Review artists', key: 'artists' },
            ].map(a => (
              <button key={a.key} style={s.actionBtn} onClick={() => onNavigate(a.key)}>
                {a.label}
                <span style={{ marginLeft: 'auto', opacity: 0.4 }}>→</span>
              </button>
            ))}
          </div>

          {/* Platform snapshot */}
          <div style={s.snapshotCard}>
            <div style={s.feedTitle}>Platform snapshot</div>
            <SnapRow t={t} label="Total users" value={data.totalUsers} sub={`+${data.newUsersWeek} this week`} />
            <SnapRow t={t} label="Active sellers" value={data.approvedSellers} />
            <SnapRow t={t} label="Active products" value={data.activeProducts} />
            <SnapRow t={t} label="Total orders" value={data.totalOrders} />
            <SnapRow t={t} label="Lifetime GMV" value={fmt(data.gmv)} accent />
          </div>

          {/* Pending seller applications */}
          {data.recentSellers.length > 0 && (
            <div style={s.snapshotCard}>
              <div style={s.feedTitle}>Pending applications</div>
              {data.recentSellers.map(s2 => (
                <div key={s2.id} style={s.feedRow} onClick={() => onNavigate('sellers')}>
                  <div style={{ flex: 1 }}>
                    <div style={s.feedText}><strong>{s2.store_name || s2.display_name || 'Unnamed'}</strong></div>
                    <div style={s.feedTime}>Applied {timeAgo(s2.seller_applied_at)}</div>
                  </div>
                  <span style={{ fontSize: 11, color: t.accent }}>Review →</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function MetricCard({ t, label, value, trend, accent }) {
  const trendColor = trend > 0 ? '#2a9a6a' : trend < 0 ? '#c04040' : t.textSoft
  const trendArrow = trend > 0 ? '↑' : trend < 0 ? '↓' : ''
  return (
    <div style={{ padding: '16px 18px', background: accent ? `${t.accent}08` : t.surface, border: `1px solid ${accent ? `${t.accent}40` : t.surfaceBorder}`, borderRadius: 12, flex: '1 1 0', minWidth: 130 }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: accent ? t.accent : t.text }}>
        {value}
        {trend != null && trend !== 0 && (
          <span style={{ fontSize: 12, fontWeight: 600, color: trendColor, marginLeft: 6 }}>{trendArrow} {Math.abs(trend)}%</span>
        )}
      </div>
      <div style={{ fontSize: 11, color: t.textSoft, marginTop: 4 }}>{label}</div>
    </div>
  )
}

function SnapRow({ t, label, value, sub, accent }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '8px 0', borderBottom: `1px solid ${t.surfaceBorder}` }}>
      <span style={{ fontSize: 13, color: t.textSoft }}>{label}</span>
      <div style={{ textAlign: 'right' }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: accent ? t.accent : t.text }}>{value}</span>
        {sub && <div style={{ fontSize: 10, color: t.textSoft }}>{sub}</div>}
      </div>
    </div>
  )
}

function styles(t) {
  return {
    title:   { fontSize: 24, fontWeight: 700, color: t.text, marginBottom: 24 },
    loading: { fontSize: 13, color: t.textSoft },
    muted:   { fontSize: 13, color: t.textSoft },

    // Tasks
    tasksCard:  { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '16px 20px', marginBottom: 20 },
    tasksTitle: { fontSize: 13, fontWeight: 700, color: t.text, marginBottom: 12 },
    taskRow:     { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, background: `${t.accent}05` },
    taskRowDone: { background: 'transparent', opacity: 0.7 },
    taskDot:     { width: 8, height: 8, borderRadius: '50%', flexShrink: 0 },
    taskLabel:   { fontSize: 13, color: t.text, flex: 1 },
    taskCount:   { fontSize: 12, fontWeight: 700, color: t.accent, background: `${t.accent}15`, padding: '2px 8px', borderRadius: 10 },
    taskArrow:   { fontSize: 14, color: t.accent },

    // Metrics
    metricsStrip: { display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap' },

    // Columns
    columns: { display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20 },
    colLeft: { display: 'flex', flexDirection: 'column', gap: 16 },
    colRight:{ display: 'flex', flexDirection: 'column', gap: 16 },

    // Feed
    feedCard:  { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '16px 20px' },
    feedTitle: { fontSize: 13, fontWeight: 700, color: t.text, marginBottom: 14 },
    feedRow:   { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: `1px solid ${t.surfaceBorder}`, cursor: 'pointer' },
    feedIcon:  { width: 30, height: 30, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: '#fff', flexShrink: 0 },
    feedText:  { fontSize: 13, color: t.text, lineHeight: 1.4 },
    feedTime:  { fontSize: 11, color: t.textSoft, marginTop: 1 },
    feedBadge: { fontSize: 11, fontWeight: 600, flexShrink: 0 },

    // Quick actions
    actionsCard: { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '16px 20px' },
    actionBtn:   { display: 'flex', alignItems: 'center', width: '100%', padding: '10px 12px', fontSize: 13, fontWeight: 500, color: t.text, background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, cursor: 'pointer', marginBottom: 6, fontFamily: 'inherit', textAlign: 'left' },

    // Snapshot
    snapshotCard: { background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '16px 20px' },
  }
}

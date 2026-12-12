import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'

const STEPS = [
  {
    title: 'Set up your shop',
    description: 'Go to Settings and add your store name, bio, and socials. This is how buyers find and trust you.',
    action: 'settings',
    icon: '◈',
  },
  {
    title: 'Connect Stripe',
    description: 'You need a Stripe account to receive payments. Go to Settings and click "Connect Stripe" — it takes about 5 minutes.',
    action: 'settings',
    icon: '◇',
  },
  {
    title: 'Set your shipping address',
    description: 'Go to Settings > Shipping Address. This is where labels ship FROM — make sure it matches where you actually pack orders.',
    action: 'settings',
    icon: '⊟',
  },
  {
    title: 'Add your first product',
    description: 'Click "Add Product" in the Products tab. Upload good photos, write a clear description, set your price, and add weight + dimensions (needed for shipping quotes).',
    action: 'add-product',
    icon: '⊞',
  },
  {
    title: 'Understand orders',
    description: 'When someone buys your product, you\'ll see it in the Orders tab. From there you can buy a shipping label, enter tracking, and mark items delivered.',
    action: 'orders',
    icon: '◫',
  },
  {
    title: 'Check your earnings',
    description: 'The Earnings tab shows your revenue over time. Stripe pays out to your bank automatically on a rolling basis.',
    action: 'earnings',
    icon: '✦',
  },
]

const TIPS = [
  'Good photos sell. Natural light, clean background, show scale. One hero shot + 2-3 detail angles.',
  'Weight and dimensions matter — they determine shipping cost. Measure your products before listing.',
  'Respond to buyer messages within 24 hours. Communication builds trust and repeat customers.',
  'Set processing time honestly. If it takes 3 days to pack, say 3 days — not 1.',
  'Use the discount codes tool for promotions. Even 10% off moves hesitant buyers.',
]

export default function GettingStartedPage({ onNavigate }) {
  const t = useTheme()
  const { profile } = useAuth()

  // Check completion
  const hasStore = !!profile?.store_name
  const hasStripe = !!profile?.stripe_charges_enabled
  const hasAddress = !!profile?.ship_from_zip

  const completion = [hasStore, hasStripe, hasAddress]
  const done = completion.filter(Boolean).length
  const total = completion.length

  return (
    <div style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: 26, fontWeight: 700, color: t.text, marginBottom: 4 }}>Getting Started</h1>
      <p style={{ fontSize: 13, color: t.textSoft, marginBottom: 24 }}>Everything you need to start selling on DaydreamDwelling.</p>

      {/* Progress */}
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: '18px 22px', marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: t.text }}>Setup progress</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: done === total ? '#2a9a6a' : t.accent }}>{done}/{total} complete</span>
        </div>
        <div style={{ height: 6, background: t.surfaceBorder, borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${(done / total) * 100}%`, background: done === total ? '#2a9a6a' : t.accent, borderRadius: 4, transition: 'width 0.4s' }} />
        </div>
        <div style={{ display: 'flex', gap: 16, marginTop: 12 }}>
          <CheckItem t={t} label="Store name" done={hasStore} />
          <CheckItem t={t} label="Stripe connected" done={hasStripe} />
          <CheckItem t={t} label="Shipping address" done={hasAddress} />
        </div>
      </div>

      {/* Steps */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 32 }}>
        {STEPS.map((step, i) => (
          <div key={i} style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, padding: '16px 20px', cursor: 'pointer' }}
            onClick={() => onNavigate && onNavigate(step.action)}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: `${t.accent}15`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, color: t.accent, flexShrink: 0 }}>
                {step.icon}
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, color: t.text, marginBottom: 4 }}>{step.title}</div>
                <div style={{ fontSize: 12, color: t.textSoft, lineHeight: 1.6 }}>{step.description}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Tips */}
      <div style={{ marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: t.text, marginBottom: 12 }}>Seller tips</h2>
        {TIPS.map((tip, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, padding: '10px 0', borderBottom: `1px solid ${t.surfaceBorder}` }}>
            <span style={{ color: t.accent, flexShrink: 0 }}>✦</span>
            <span style={{ fontSize: 13, color: t.text, lineHeight: 1.6 }}>{tip}</span>
          </div>
        ))}
      </div>

      <p style={{ fontSize: 12, color: t.textSoft, lineHeight: 1.6 }}>
        Need help? Check your Notifications for tips from the DaydreamDwelling team, or email <strong style={{ color: t.text }}>hayley@daydreamdwelling.com</strong>.
      </p>
    </div>
  )
}

function CheckItem({ t, label, done }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 16, height: 16, borderRadius: '50%', border: `2px solid ${done ? '#2a9a6a' : t.surfaceBorder}`, background: done ? '#2a9a6a' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: '#fff' }}>
        {done ? '✓' : ''}
      </span>
      <span style={{ fontSize: 12, color: done ? '#2a9a6a' : t.textSoft }}>{label}</span>
    </div>
  )
}

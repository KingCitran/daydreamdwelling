import { useTheme } from '@shared/ThemeProvider'
import Logo from '@shared/Logo'

export default function RefundPolicyPage({ onBack }) {
  const t = useTheme()
  const s = {
    page: { minHeight: '100vh', background: t.bg, fontFamily: "'Outfit', system-ui, sans-serif", color: t.text },
    header: { position: 'sticky', top: 0, zIndex: 10, background: t.navBg, backdropFilter: 'blur(12px)', borderBottom: `1px solid ${t.navBorder}`, padding: '0 24px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
    main: { maxWidth: 700, margin: '0 auto', padding: '40px 24px 80px' },
    h1: { fontFamily: "'Young Serif', Georgia, serif", fontSize: 32, fontWeight: 500, margin: '0 0 8px' },
    h2: { fontFamily: "'Young Serif', Georgia, serif", fontSize: 22, fontWeight: 500, margin: '32px 0 12px' },
    p: { fontSize: 14, lineHeight: 1.8, color: t.text, margin: '0 0 14px' },
    ul: { fontSize: 14, lineHeight: 1.8, color: t.text, paddingLeft: 24, margin: '0 0 14px' },
    sub: { fontSize: 12, color: t.textSoft, margin: '0 0 32px' },
    back: { padding: '6px 14px', borderRadius: 8, background: `${t.accent}10`, border: `1px solid ${t.accent}30`, color: t.accent, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' },
  }

  return (
    <div style={s.page}>
      <header style={s.header}>
        <a href="/?hub=1" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none' }}>
          <Logo size={26} color={t.accent} />
          <span style={{ fontSize: 14, fontWeight: 700, color: t.text }}>DaydreamDwelling</span>
        </a>
        <button onClick={onBack} style={s.back}>← Back</button>
      </header>

      <main style={s.main}>
        <h1 style={s.h1}>Return & Refund Policy</h1>
        <p style={s.sub}>Last updated: November 2026</p>

        <p style={s.p}>DaydreamDwelling is a marketplace connecting buyers with independent sellers. Each seller sets their own return policy, but we hold everyone to a baseline standard to protect you.</p>

        <h2 style={s.h2}>Your rights as a buyer</h2>
        <ul style={s.ul}>
          <li>If an item arrives damaged, defective, or significantly not as described, you are entitled to a full refund.</li>
          <li>You have 14 days from delivery to report an issue with any order.</li>
          <li>Refunds are processed to your original payment method within 5-10 business days.</li>
        </ul>

        <h2 style={s.h2}>How to request a refund</h2>
        <p style={s.p}>Go to your order history, find the item, and message the seller directly. Most sellers resolve issues within 48 hours. If you can't reach the seller or aren't satisfied with the resolution, contact us at <strong>hayley@daydreamdwelling.com</strong> and we'll step in.</p>

        <h2 style={s.h2}>Custom and handmade items</h2>
        <p style={s.p}>Many items on DaydreamDwelling are handmade or made to order. These may have slightly different return terms set by the seller. Custom orders (items made specifically to your specifications) are generally non-refundable unless they arrive damaged or defective.</p>

        <h2 style={s.h2}>Shipping costs</h2>
        <p style={s.p}>If a return is due to a seller error (wrong item, damaged in transit, not as described), the seller covers return shipping. For buyer-initiated returns (changed mind, doesn't fit the space), the buyer covers return shipping unless the seller offers free returns.</p>

        <h2 style={s.h2}>Cancellations</h2>
        <p style={s.p}>You can cancel an order before it ships for a full refund. Once an item has shipped, the return policy above applies.</p>

        <h2 style={s.h2}>Seller obligations</h2>
        <p style={s.p}>Sellers on DaydreamDwelling agree to respond to refund requests within 48 hours and process approved refunds within 5 business days. Sellers who consistently fail to honor refund requests may have their selling privileges revoked.</p>

        <h2 style={s.h2}>Questions?</h2>
        <p style={s.p}>If you have questions about a refund or return, <a href="/?contact=1" style={{ color: t.accent }}>contact us</a> or email <strong>hayley@daydreamdwelling.com</strong>.</p>
      </main>
    </div>
  )
}

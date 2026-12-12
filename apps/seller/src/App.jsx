import { useState } from 'react'
import { AuthProvider, useAuth } from '@shared/auth/AuthContext'
import { ThemeProvider, useTheme } from '@shared/ThemeProvider'
import { supabase } from '@shared/supabase'
import PasswordResetForm   from '@shared/auth/PasswordResetForm'
import LoginPage           from './pages/LoginPage'
import DashboardPage       from './pages/DashboardPage'
import ProductsPage        from './pages/ProductsPage'
import AddProductPage      from './pages/AddProductPage'
import OrdersPage          from './pages/OrdersPage'
import ShippingHistoryPage from './pages/ShippingHistoryPage'
import MessagesPage        from './pages/MessagesPage'
import EarningsPage        from './pages/EarningsPage'
import SettingsPage        from './pages/SettingsPage'
import NotificationsPage   from './pages/NotificationsPage'
import ReviewsPage         from './pages/ReviewsPage'
import ToolsPage           from './pages/ToolsPage'
import SellerShopPage      from './pages/SellerShopPage'
import DiscountCodesPage   from './pages/DiscountCodesPage'
import PromotedPage        from './pages/PromotedPage'
import ModelReviewPage     from './pages/ModelReviewPage'
import GettingStartedPage  from './pages/GettingStartedPage'
import NavBar              from './ui/NavBar'

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider appKey="seller">
        <Shell />
      </ThemeProvider>
    </AuthProvider>
  )
}

function PendingScreen({ status, reason }) {
  const t = useTheme()
  const { signOut } = useAuth()
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: t.bg, padding: 24 }}>
      <div style={{ maxWidth: 440, textAlign: 'center' }}>
        <p style={{ fontSize: 28, fontWeight: 700, color: t.text, margin: '0 0 12px' }}>
          {status === 'rejected' ? 'Application not approved' : 'Application under review'}
        </p>
        <p style={{ fontSize: 14, color: t.textSoft, lineHeight: 1.7, margin: '0 0 20px' }}>
          {status === 'rejected'
            ? `We weren't able to approve your seller application.${reason ? ` Reason: ${reason}` : ''} If you think this was a mistake, reach out to us.`
            : status === 'pending'
              ? 'Thanks for applying! We review every application by hand. You\'ll get access as soon as we\'re done — usually within a day or two.'
              : 'To sell on DaydreamDwelling, submit your application and we\'ll review it.'}
        </p>
        {!status && (
          <ApplyButton />
        )}
        <button onClick={signOut} style={{ padding: '10px 24px', background: 'transparent', border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.textSoft, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>
          Sign out
        </button>
      </div>
    </div>
  )
}

function ApplyButton() {
  const t = useTheme()
  const { user } = useAuth()
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  async function apply() {
    if (busy) return
    setBusy(true); setErr(null)
    const { error } = await supabase.from('profiles').update({
      seller_status: 'pending',
      seller_applied_at: new Date().toISOString(),
    }).eq('id', user.id)
    setBusy(false)
    if (error) { setErr("Couldn't submit your application — please try again."); return }
    setSent(true)
  }
  if (sent) return <p style={{ fontSize: 14, color: '#2a9a6a', margin: '0 0 16px' }}>Application submitted!</p>
  if (err) return <p style={{ fontSize: 14, color: '#c04040', margin: '0 0 16px', cursor: 'pointer' }} onClick={() => setErr(null)}>{err}</p>
  return (
    <button onClick={apply} style={{ padding: '12px 32px', fontSize: 15, fontWeight: 600, background: t.accent, color: t.accentText, border: 'none', borderRadius: 10, cursor: 'pointer', marginBottom: 16, fontFamily: 'inherit' }}>
      Apply to sell
    </button>
  )
}

function Shell() {
  const { user, profile, loading, passwordRecovery } = useAuth()
  const theme = useTheme()
  const [page, setPage]             = useState('dashboard')
  const [editProductId, setEditProductId] = useState(null)

  if (passwordRecovery) return <PasswordResetForm />
  if (loading) return <Splash />
  if (!user)   return <LoginPage />

  // Gate: only approved sellers can access the dashboard
  if (profile?.seller_status !== 'approved') {
    return <PendingScreen status={profile?.seller_status} reason={profile?.seller_rejected_reason} />
  }

  function navigate(p, opts = {}) {
    setEditProductId(opts.editProductId ?? null)
    setPage(p)
  }

  return (
    <>
      <style>{`
        html, body { margin: 0; padding: 0; overflow: hidden; height: 100%; }
        #root { height: 100%; }
        @media (min-width: 769px) {
          html, body { overflow: auto; }
          .ddd-seller-shell { min-height: 100vh; }
        }
        @media (max-width: 768px) {
          .ddd-seller-shell {
            position: fixed !important;
            inset: 0 !important;
            display: flex !important;
            flex-direction: column !important;
          }
          .ddd-seller-main {
            flex: 1 1 0 !important;
            overflow-y: auto !important;
            -webkit-overflow-scrolling: touch !important;
            padding: 16px 12px 16px !important;
            min-height: 0 !important;
            order: 0 !important;
          }
          .ddd-seller-nav-mobile {
            order: 1 !important;
          }
        }
      `}</style>
      <div className="ddd-seller-shell" style={{ display: 'flex', background: theme.bg }}>
        <NavBar page={page} onNavigate={navigate} />
        <main className="ddd-seller-main" style={{ flex: '1 1 0', padding: '36px 32px', overflowY: 'auto', minHeight: 0 }}>
          {page === 'dashboard'       && <DashboardPage onNavigate={navigate} />}
          {page === 'products'        && <ProductsPage  onNavigate={navigate} />}
          {page === 'add-product'     && <AddProductPage productId={editProductId} onDone={() => navigate('products')} />}
          {page === 'orders'          && <OrdersPage onNavigate={navigate} />}
          {page === 'shipping'        && <ShippingHistoryPage />}
          {page === 'messages'        && <MessagesPage />}
          {page === 'earnings'        && <EarningsPage />}
          {page === 'settings'        && <SettingsPage />}
          {page === 'notifications'   && <NotificationsPage />}
          {page === 'reviews'         && <ReviewsPage />}
          {page === 'tools'           && <ToolsPage onNavigate={navigate} />}
          {page === 'shop'            && <SellerShopPage />}
          {page === 'discounts'       && <DiscountCodesPage />}
          {page === 'promoted'        && <PromotedPage />}
          {page === 'model-review'    && <ModelReviewPage />}
          {page === 'getting-started' && <GettingStartedPage onNavigate={navigate} />}
        </main>
      </div>
    </>
  )
}

function Splash() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#7878aa', fontSize: 14 }}>
      Loading…
    </div>
  )
}

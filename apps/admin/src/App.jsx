import { useState, useEffect } from 'react'
import { AuthProvider, useAuth } from '@shared/auth/AuthContext'
import { ThemeProvider, useTheme } from '@shared/ThemeProvider'
import LoginPage from './pages/LoginPage'
import DashboardPage from './pages/DashboardPage'
import OrdersPage from './pages/OrdersPage'
import UsersPage from './pages/UsersPage'
import ContestManagerPage from './pages/ContestManagerPage'
import ArtistApprovalPage from './pages/ArtistApprovalPage'
import ProductsPage from './pages/ProductsPage'
import SellerApprovalPage from './pages/SellerApprovalPage'
import SellerHealthPage from './pages/SellerHealthPage'
import AlertsPage from './pages/AlertsPage'
import ArchivePage from './pages/ArchivePage'
import NavBar from './ui/NavBar'
import { supabase } from '@shared/supabase'

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider appKey="admin">
        <Shell />
      </ThemeProvider>
    </AuthProvider>
  )
}

function Shell() {
  const { user, loading, signOut } = useAuth()
  const theme = useTheme()
  const [page, setPage] = useState('dashboard')
  const [isAdmin, setIsAdmin] = useState(null) // null = checking, true/false = resolved

  useEffect(() => {
    if (!user) { setIsAdmin(null); return }
    supabase.from('admin_users').select('user_id').eq('user_id', user.id).maybeSingle()
      .then(({ data }) => setIsAdmin(!!data))
  }, [user])

  if (loading || (user && isAdmin === null)) return <Splash />
  if (!user) return <LoginPage />
  if (!isAdmin) return <NotAdmin onSignOut={signOut} />

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: theme.bg }}>
      <NavBar page={page} onNavigate={setPage} />
      <main style={{ flex: 1, padding: '36px 32px', overflowY: 'auto' }}>
        {page === 'dashboard' && <DashboardPage onNavigate={setPage} />}
        {page === 'orders'    && <OrdersPage />}
        {page === 'users'     && <UsersPage />}
        {page === 'contests'  && <ContestManagerPage />}
        {page === 'products'  && <ProductsPage />}
        {page === 'sellers'   && <SellerApprovalPage />}
        {page === 'health'    && <SellerHealthPage />}
        {page === 'alerts'    && <AlertsPage />}
        {page === 'artists'   && <ArtistApprovalPage />}
        {page === 'archive'   && <ArchivePage />}
      </main>
    </div>
  )
}

function NotAdmin({ onSignOut }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#0f0f1a', padding: 24 }}>
      <div style={{ textAlign: 'center', maxWidth: 380 }}>
        <div style={{ fontSize: 32, marginBottom: 12 }}>✦</div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#e0d9ff', margin: '0 0 10px' }}>Access denied</h1>
        <p style={{ fontSize: 13, color: '#7878aa', lineHeight: 1.6, margin: '0 0 20px' }}>
          This account doesn't have admin access. If you think this is a mistake, contact the site owner.
        </p>
        <button onClick={onSignOut} style={{ padding: '10px 24px', background: 'transparent', border: '1px solid #3a3a5a', borderRadius: 8, color: '#7878aa', fontSize: 13, cursor: 'pointer' }}>
          Sign out
        </button>
      </div>
    </div>
  )
}

function Splash() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#7878aa', fontSize: 14 }}>
      Loading...
    </div>
  )
}

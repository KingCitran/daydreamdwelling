import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initSentry, Sentry } from '@shared/sentry'
import './index.css'
import App from './App.jsx'

initSentry('customer')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<ErrorFallback />}>
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
)

function ErrorFallback() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: '#0f0f1a', padding: 24, fontFamily: 'Georgia, serif' }}>
      <div style={{ textAlign: 'center', maxWidth: 400 }}>
        <div style={{ fontSize: 40, marginBottom: 16 }}>✦</div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#e0d9ff', margin: '0 0 12px' }}>Something went wrong</h1>
        <p style={{ fontSize: 14, color: '#7878aa', lineHeight: 1.6, margin: '0 0 24px' }}>
          Sorry about that. Try refreshing the page — if it keeps happening, we're probably already looking into it.
        </p>
        <button onClick={() => window.location.reload()} style={{ padding: '12px 28px', background: 'linear-gradient(135deg, #4a3a7a, #6a4aaa)', color: '#fff', border: '1px solid #9a7aee', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
          Refresh page
        </button>
      </div>
    </div>
  )
}

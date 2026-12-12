import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initSentry, Sentry } from '@shared/sentry'
import './index.css'
import App from './App.jsx'

initSentry('seller')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#7878aa', fontSize: 14 }}>Something went wrong. <button onClick={() => window.location.reload()} style={{ marginLeft: 8, color: '#9a7aee', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>Refresh</button></div>}>
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
)

import { useState } from 'react'
import { useAuth } from './AuthContext'

export default function PasswordResetForm() {
  const { updatePassword } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }
    setLoading(true); setError(null)
    const { error } = await updatePassword(password)
    setLoading(false)
    if (error) setError(error.message)
    else setDone(true)
  }

  if (done) {
    return (
      <div style={s.page}>
        <div style={s.card}>
          <div style={{ fontSize: 32, textAlign: 'center', marginBottom: 12 }}>✓</div>
          <h1 style={s.heading}>Password updated</h1>
          <p style={s.sub}>You're all set. You can close this window.</p>
        </div>
      </div>
    )
  }

  return (
    <div style={s.page}>
      <div style={s.card}>
        <h1 style={s.heading}>Set new password</h1>
        <p style={s.sub}>Choose a new password for your account.</p>
        <form onSubmit={handleSubmit} style={s.form}>
          <input type="password" placeholder="New password" value={password}
            onChange={e => setPassword(e.target.value)} required minLength={6} style={s.input} />
          <input type="password" placeholder="Confirm password" value={confirm}
            onChange={e => setConfirm(e.target.value)} required style={s.input} />
          {error && <p style={s.error}>{error}</p>}
          <button type="submit" disabled={loading} style={{ ...s.btn, opacity: loading ? 0.6 : 1 }}>
            {loading ? 'Updating...' : 'Update password'}
          </button>
        </form>
      </div>
    </div>
  )
}

const s = {
  page:    { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: '#0f0f1a', padding: 20 },
  card:    { background: '#1a1a2e', border: '1px solid #2a2a4a', borderRadius: 16, padding: '36px 32px', width: 380, maxWidth: '100%' },
  heading: { fontSize: 20, fontWeight: 700, color: '#e0d9ff', textAlign: 'center', margin: '0 0 8px' },
  sub:     { fontSize: 13, color: '#7878aa', textAlign: 'center', margin: '0 0 20px', lineHeight: 1.5 },
  form:    { display: 'flex', flexDirection: 'column', gap: 12 },
  input:   { padding: '11px 14px', background: '#13132a', border: '1px solid #3a3a5a', borderRadius: 8, color: '#e0d9ff', fontSize: 14, outline: 'none' },
  error:   { fontSize: 12, color: '#ff7a7a', background: '#3a1a1a', border: '1px solid #7a2a2a', borderRadius: 6, padding: '8px 12px', margin: 0 },
  btn:     { padding: '12px 0', background: 'linear-gradient(135deg, #4a3a7a 0%, #6a4aaa 100%)', color: '#fff', border: '1px solid #9a7aee', borderRadius: 9, fontSize: 14, fontWeight: 700, cursor: 'pointer' },
}

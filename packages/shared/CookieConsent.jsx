import { useState, useEffect } from 'react'

const STORAGE_KEY = 'ddd_cookie_consent'

export default function CookieConsent() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!localStorage.getItem(STORAGE_KEY)) setVisible(true)
  }, [])

  function accept() {
    localStorage.setItem(STORAGE_KEY, 'accepted')
    setVisible(false)
  }

  if (!visible) return null

  return (
    <div style={s.bar}>
      <p style={s.text}>
        We use essential cookies to keep you signed in and make the site work. No tracking cookies. See our{' '}
        <a href="/?privacy=1" style={s.link}>privacy policy</a>.
      </p>
      <button onClick={accept} style={s.btn}>Got it</button>
    </div>
  )
}

const s = {
  bar: { position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, padding: '14px 24px', background: 'rgba(15,15,26,0.95)', backdropFilter: 'blur(10px)', borderTop: '1px solid rgba(154,122,238,0.2)', fontFamily: 'system-ui, sans-serif' },
  text: { margin: 0, fontSize: 13, color: '#a090c8', lineHeight: 1.5, maxWidth: 600 },
  link: { color: '#c0b0e8', textDecoration: 'underline' },
  btn: { padding: '8px 20px', background: 'linear-gradient(135deg, #4a3a7a, #6a4aaa)', color: '#fff', border: '1px solid rgba(154,122,238,0.4)', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', flexShrink: 0, whiteSpace: 'nowrap' },
}

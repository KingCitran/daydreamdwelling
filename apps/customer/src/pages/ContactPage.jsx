import { useState } from 'react'
import { useTheme } from '@shared/ThemeProvider'
import { useAuth } from '@shared/auth/AuthContext'
import { supabase } from '@shared/supabase'
import Logo from '@shared/Logo'

export default function ContactPage({ onBack }) {
  const t = useTheme()
  const { user } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState(user?.email || '')
  const [topic, setTopic] = useState('general')
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)
  const [sending, setSending] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setSending(true)
    await supabase.from('feedback').insert({
      user_id: user?.id || null,
      type: topic,
      body: `From: ${name} (${email})\nTopic: ${topic}\n\n${message}`,
    })
    setSending(false)
    setSent(true)
  }

  const s = {
    page: { minHeight: '100vh', background: t.bg, fontFamily: "'Outfit', system-ui, sans-serif", color: t.text },
    header: { position: 'sticky', top: 0, zIndex: 10, background: t.navBg, backdropFilter: 'blur(12px)', borderBottom: `1px solid ${t.navBorder}`, padding: '0 24px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
    main: { maxWidth: 560, margin: '0 auto', padding: '40px 24px 80px' },
    h1: { fontFamily: "'Young Serif', Georgia, serif", fontSize: 32, fontWeight: 500, margin: '0 0 8px' },
    sub: { fontSize: 14, color: t.textSoft, margin: '0 0 32px', lineHeight: 1.6 },
    field: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 },
    label: { fontSize: 12, fontWeight: 600, color: t.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px' },
    input: { padding: '11px 14px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, fontSize: 14, outline: 'none', fontFamily: 'inherit' },
    select: { padding: '11px 14px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, fontSize: 14, outline: 'none', fontFamily: 'inherit' },
    textarea: { padding: '11px 14px', background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, color: t.text, fontSize: 14, outline: 'none', fontFamily: 'inherit', resize: 'vertical', minHeight: 120 },
    btn: { padding: '14px 32px', background: t.accent, color: t.accentText, border: 'none', borderRadius: 10, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
    back: { padding: '6px 14px', borderRadius: 8, background: `${t.accent}10`, border: `1px solid ${t.accent}30`, color: t.accent, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' },
    contact: { fontSize: 13, color: t.textSoft, lineHeight: 1.7, marginTop: 32, padding: '20px 0', borderTop: `1px solid ${t.surfaceBorder}` },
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
        <h1 style={s.h1}>Contact Us</h1>
        <p style={s.sub}>Have a question, issue with an order, or just want to say hi? We'd love to hear from you.</p>

        {sent ? (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>✦</div>
            <p style={{ fontSize: 18, fontWeight: 600, color: t.text, margin: '0 0 8px' }}>Message sent</p>
            <p style={{ fontSize: 14, color: t.textSoft }}>We'll get back to you as soon as we can.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div style={s.field}>
              <label style={s.label}>Name</label>
              <input type="text" value={name} onChange={e => setName(e.target.value)} required placeholder="Your name" style={s.input} />
            </div>
            <div style={s.field}>
              <label style={s.label}>Email</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@example.com" style={s.input} />
            </div>
            <div style={s.field}>
              <label style={s.label}>Topic</label>
              <select value={topic} onChange={e => setTopic(e.target.value)} style={s.select}>
                <option value="general">General question</option>
                <option value="order">Order issue</option>
                <option value="shipping">Shipping problem</option>
                <option value="seller">Seller question</option>
                <option value="bug">Bug report</option>
                <option value="feedback">Feedback</option>
              </select>
            </div>
            <div style={s.field}>
              <label style={s.label}>Message</label>
              <textarea value={message} onChange={e => setMessage(e.target.value)} required placeholder="Tell us what's on your mind..." style={s.textarea} />
            </div>
            <button type="submit" disabled={sending} style={{ ...s.btn, opacity: sending ? 0.6 : 1 }}>
              {sending ? 'Sending...' : 'Send message'}
            </button>
          </form>
        )}

        <div style={s.contact}>
          <p style={{ margin: '0 0 6px' }}>You can also email us directly at <strong style={{ color: t.text }}>hayley@daydreamdwelling.com</strong></p>
          <p style={{ margin: 0 }}>We typically respond within 24 hours.</p>
        </div>
      </main>
    </div>
  )
}

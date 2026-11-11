// Shared error boundary + optional Sentry for all DaydreamDwelling apps.
// Works without @sentry/react installed — provides a basic error boundary.
// To enable Sentry: npm install @sentry/react, add VITE_SENTRY_DSN to .env

import { Component, createElement } from 'react'

// Basic error boundary that works without Sentry
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false } }
  static getDerivedStateFromError() { return { hasError: true } }
  componentDidCatch(err, info) { console.error('[ErrorBoundary]', err, info) }
  render() { return this.state.hasError ? this.props.fallback : this.props.children }
}

export function initSentry() {
  // No-op until Sentry is configured
}

export const Sentry = { ErrorBoundary }

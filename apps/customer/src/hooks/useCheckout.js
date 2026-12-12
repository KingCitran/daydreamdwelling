import { useState, useCallback } from 'react'
import { supabase } from '@shared/supabase'
import { useMood } from '@shared/useMood'
import { ITEM_CATALOGUE } from '../data/items'

// source: 'builder' (default) or 'community' — decides where Stripe sends the
// buyer back, so only the cart that was actually checked out gets cleared.
export default function useCheckout({ cart, catalogue, roomName, shipping, address, source = 'builder' }) {
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState(null)
  const { mood }              = useMood('customer')

  const startCheckout = useCallback(async () => {
    if (!cart.length) return
    setLoading(true); setError(null)

    const cat   = catalogue ?? ITEM_CATALOGUE
    // We send sizeIndex + swatchIndex so the server can look up the
    // authoritative price + sellerId from product_sizes/product_swatches
    // ordered by sort_order. Client-supplied unitPrice / sellerId is still
    // sent for static (non-UUID) demo items that have no DB row, but the
    // server ignores them for any item where typeKey is a UUID.
    const items = cart.map(entry => {
      const def  = cat[entry.typeKey] ?? ITEM_CATALOGUE[entry.typeKey]
      const size = def?.sizes?.[entry.sizeIndex]
      const sw   = def?.swatches?.[entry.swatchIndex]
      return {
        typeKey:     entry.typeKey,
        sizeIndex:   entry.sizeIndex,
        swatchIndex: entry.swatchIndex,
        label:       def?.label ?? entry.typeKey,
        sizeLabel:   size?.label ?? '',
        swatchName:  sw?.name ?? '',
        unitPrice:   size?.price ?? 0,
        qty:         entry.qty,
        sellerId:    def?._sellerId ?? null,
      }
    })

    const returnBase = source === 'community'
      ? `${window.location.origin}/community`
      : window.location.origin

    try {
      const { data, error: fnError } = await supabase.functions.invoke('create-checkout', {
        body: {
          items,
          buyerMood:    mood ?? null,
          buyerRoom:    roomName ?? null,
          shipping:     shipping ?? null,   // { rateId, amount, carrier, service }
          address:      address ?? null,    // shipping address chosen at quote time
          successUrl:   `${returnBase}?checkout=success`,
          cancelUrl:    `${returnBase}?checkout=cancelled`,
        },
      })

      if (fnError) throw new Error(fnError.message)
      if (data?.error) throw new Error(data.error)
      if (!data?.url) throw new Error('Checkout could not be started — please try again.')
      // Stay in loading state while the browser navigates to Stripe, so a
      // second click can't create a duplicate checkout session.
      window.location.href = data.url
    } catch (err) {
      setError(err.message)
      setLoading(false)
    }
  }, [cart, catalogue, mood, roomName, shipping, address, source])

  return { startCheckout, loading, error }
}

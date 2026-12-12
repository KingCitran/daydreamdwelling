// order_items has two pairs of columns:
//   qty / unit_price_cents   — canonical, written by the stripe-webhook (NOT NULL)
//   quantity / unit_price    — "friendly" copies added in migration 024, back-filled
//                              once and never written again → NULL on newer orders
// Pages were written against the friendly names, so every newer order showed
// "× · $0.00". Select both pairs (ORDER_ITEM_MONEY_COLS) and run rows through
// normalizeOrderItem(s) so `quantity` / `unit_price` (dollars) are always filled.

export const ORDER_ITEM_MONEY_COLS = 'qty, unit_price_cents, quantity, unit_price'

export function normalizeOrderItem(row) {
  if (!row) return row
  const quantity = row.qty ?? row.quantity ?? 1
  const unit_price = row.unit_price_cents != null
    ? row.unit_price_cents / 100
    : Number(row.unit_price ?? 0)
  return { ...row, quantity, unit_price }
}

export function normalizeOrderItems(rows) {
  return Array.isArray(rows) ? rows.map(normalizeOrderItem) : rows
}

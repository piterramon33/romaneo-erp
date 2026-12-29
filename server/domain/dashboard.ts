import { addDays, dayStart, type Store } from '../db.ts'
import { poesDay, rooms } from './quality.ts'
import { stockByProduct } from './stock.ts'

export function dashboard(s: Store) {
  const today = s.today()
  const first = addDays(today, -13)
  // El día local empieza a las 03:00 UTC: se corre la hora antes de cortar la fecha.
  const counter = s.all<{ day: string; cents: number; tickets: number }>(
    `SELECT date(at, '-3 hours') AS day, SUM(total_cents) AS cents, COUNT(*) AS tickets
     FROM sales WHERE voided_at IS NULL AND at >= ? GROUP BY 1`, dayStart(first),
  )
  const dispatched = s.all<{ day: string; cents: number }>(
    `SELECT date(dispatched_at, '-3 hours') AS day, SUM(total_cents) AS cents
     FROM orders WHERE status = 'despachado' AND dispatched_at >= ? GROUP BY 1`, dayStart(first),
  )
  const days = Array.from({ length: 14 }, (_, i) => {
    const day = addDays(first, i)
    const sold = counter.find((d) => d.day === day)
    return {
      day,
      counter_cents: sold?.cents ?? 0,
      tickets: sold?.tickets ?? 0,
      orders_cents: dispatched.find((d) => d.day === day)?.cents ?? 0,
    }
  })
  const poes = poesDay(s, today)
  const stock = stockByProduct(s)
  return {
    today,
    days,
    incidents: s.all('SELECT id, source, title, opened_at FROM incidents WHERE closed_at IS NULL ORDER BY opened_at DESC'),
    held_g: s.get<{ q: number }>(
      "SELECT COALESCE(SUM(m.qty_g), 0) AS q FROM stock_movements m JOIN lots l ON l.id = m.lot_id WHERE l.status IN ('retenido','retirado')",
    )!.q,
    rooms: rooms(s),
    poes: {
      total: poes.length,
      done: poes.filter((t) => t.ok === 1 && t.check_ok !== 0).length,
      verified: poes.filter((t) => t.check_ok === 1).length,
      failed: poes.filter((t) => t.ok === 0 || t.check_ok === 0).length,
    },
    low_stock: stock.filter((p) => p.min_stock_g > 0 && p.available_g < p.min_stock_g)
      .map((p) => ({ id: p.id, name: p.name, available_g: p.available_g, min_stock_g: p.min_stock_g })),
    expiring: s.all(
      `SELECT l.id, l.code, l.expires_on, p.name AS product, SUM(m.qty_g) AS qty_g
       FROM lots l JOIN products p ON p.id = l.product_id JOIN stock_movements m ON m.lot_id = l.id
       WHERE l.status = 'liberado' AND l.expires_on <= ? GROUP BY l.id HAVING SUM(m.qty_g) > 0
       ORDER BY l.expires_on LIMIT 8`, addDays(today, 2),
    ),
    orders: s.all(
      `SELECT o.id, o.deliver_on, o.status, o.total_cents, c.name AS customer
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.status IN ('confirmado','preparado') ORDER BY o.deliver_on, o.id LIMIT 8`,
    ),
  }
}

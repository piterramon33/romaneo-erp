import { lineTotal, RuleError, type Row, type Store } from '../db.ts'
import { allocate, move, takeFromRooms } from './stock.ts'

export type Method = 'efectivo' | 'debito' | 'credito' | 'transferencia'
export interface Line { productId: number; qtyG: number; lotId?: number }

// ---------------------------------------------------------------- Turnos de caja

interface Shift { id: number; register: string; opened_at: string; opening_cents: number }

export function currentShift(s: Store, userId: number) {
  const shift = s.get<Shift>('SELECT * FROM shifts WHERE user_id = ? AND closed_at IS NULL', userId)
  return shift ? { ...shift, ...shiftTotals(s, shift.id, shift.opening_cents) } : null
}

function shiftTotals(s: Store, shiftId: number, openingCents: number) {
  const byMethod = s.all<{ method: Method; cents: number }>(
    `SELECT method, SUM(cents) AS cents FROM (
       SELECT method, total_cents AS cents FROM sales WHERE shift_id = ?1 AND voided_at IS NULL
       UNION ALL SELECT method, amount_cents FROM payments WHERE shift_id = ?1
     ) GROUP BY method`, shiftId,
  )
  const cash = byMethod.find((m) => m.method === 'efectivo')?.cents ?? 0
  const tickets = s.get<{ n: number }>('SELECT COUNT(*) AS n FROM sales WHERE shift_id = ? AND voided_at IS NULL', shiftId)!.n
  return { by_method: byMethod, tickets, expected_now_cents: openingCents + cash }
}

export function openShift(s: Store, input: { userId: number; register: string; openingCents: number }): number {
  return s.tx(() => {
    if (s.get('SELECT 1 FROM shifts WHERE user_id = ? AND closed_at IS NULL', input.userId)) {
      throw new RuleError('Ya tenés un turno abierto.')
    }
    const taken = s.get(
      'SELECT u.name FROM shifts sh JOIN users u ON u.id = sh.user_id WHERE sh.register = ? AND sh.closed_at IS NULL', input.register,
    )
    if (taken) throw new RuleError(`${input.register} está en uso por ${taken.name}.`)
    const id = s.run(
      'INSERT INTO shifts (user_id, register, opened_at, opening_cents) VALUES (?, ?, ?, ?)',
      input.userId, input.register, s.nowIso(), input.openingCents,
    )
    s.audit(input.userId, 'Apertura de caja', input.register)
    return id
  })
}

export function closeShift(s: Store, input: { userId: number; countedCents: number; note: string }) {
  return s.tx(() => {
    const shift = currentShift(s, input.userId)
    if (!shift) throw new RuleError('No tenés un turno abierto.')
    const difference = input.countedCents - shift.expected_now_cents
    if (difference !== 0 && input.note.trim() === '') {
      throw new RuleError('Lo contado no coincide con lo esperado. Dejá una nota que explique la diferencia.', 400)
    }
    s.run(
      'UPDATE shifts SET closed_at = ?, expected_cents = ?, counted_cents = ?, note = ? WHERE id = ?',
      s.nowIso(), shift.expected_now_cents, input.countedCents, input.note, shift.id,
    )
    s.audit(input.userId, 'Cierre de caja', `${shift.register}: diferencia $ ${(difference / 100).toLocaleString('es-AR')}`)
    return { expected_cents: shift.expected_now_cents, difference_cents: difference }
  })
}

function requireShift(s: Store, userId: number): number {
  const shift = s.get<{ id: number }>('SELECT id FROM shifts WHERE user_id = ? AND closed_at IS NULL', userId)
  if (!shift) throw new RuleError('Abrí un turno de caja antes de cobrar.')
  return shift.id
}

// ---------------------------------------------------------------- Ventas de mostrador

/** Cobra un ticket y descuenta el stock en la misma transacción: o pasan las dos cosas, o ninguna. */
export function createSale(
  s: Store,
  input: { userId: number; clientRef: string; method: Method; lines: Line[] },
): number {
  if (input.lines.length === 0) throw new RuleError('El ticket está vacío.', 400)
  return s.tx(() => {
    const repeated = s.get<{ id: number; user_id: number }>('SELECT id, user_id FROM sales WHERE client_ref = ?', input.clientRef)
    if (repeated) {
      if (repeated.user_id !== input.userId) throw new RuleError('La referencia del ticket ya fue usada.')
      return repeated.id
    }
    const shiftId = requireShift(s, input.userId)
    const lines = input.lines.map((line) => {
      const product = s.get<{ name: string; price_cents: number }>('SELECT name, price_cents FROM products WHERE id = ?', line.productId)
      if (!product) throw new RuleError('El producto no existe.', 404)
      if (product.price_cents === 0) throw new RuleError(`${product.name} no tiene precio de venta.`)
      return { ...line, price: product.price_cents, total: lineTotal(product.price_cents, line.qtyG) }
    })
    const saleId = s.run(
      'INSERT INTO sales (client_ref, shift_id, user_id, at, method, total_cents) VALUES (?, ?, ?, ?, ?, ?)',
      input.clientRef, shiftId, input.userId, s.nowIso(), input.method, lines.reduce((sum, l) => sum + l.total, 0),
    )
    for (const line of lines) {
      const itemId = s.run(
        'INSERT INTO sale_items (sale_id, product_id, qty_g, price_cents, total_cents) VALUES (?, ?, ?, ?, ?)',
        saleId, line.productId, line.qtyG, line.price, line.total,
      )
      for (const part of allocate(s, line.productId, line.qtyG, line.lotId)) {
        const taken = takeFromRooms(s, part.lotId, part.qtyG, { userId: input.userId, type: 'venta', refType: 'venta', refId: saleId })
        for (const t of taken) {
          s.run('INSERT INTO sale_item_lots (sale_item_id, lot_id, room_id, qty_g) VALUES (?, ?, ?, ?)', itemId, part.lotId, t.roomId, t.qtyG)
        }
      }
    }
    return saleId
  })
}

export function voidSale(s: Store, input: { saleId: number; userId: number; reason: string }): void {
  s.tx(() => {
    const sale = s.get('SELECT s.*, sh.closed_at AS shift_closed FROM sales s JOIN shifts sh ON sh.id = s.shift_id WHERE s.id = ?', input.saleId)
    if (!sale) throw new RuleError('El ticket no existe.', 404)
    if (sale.voided_at) throw new RuleError('Este ticket ya está anulado.')
    if (sale.shift_closed) throw new RuleError('El turno de este ticket ya cerró: no se puede anular.')
    const lots = s.all(
      'SELECT sil.* FROM sale_item_lots sil JOIN sale_items si ON si.id = sil.sale_item_id WHERE si.sale_id = ?', input.saleId,
    )
    for (const lot of lots) {
      move(s, {
        userId: input.userId, lotId: lot.lot_id, roomId: lot.room_id, type: 'anulacion', qtyG: lot.qty_g,
        refType: 'venta', refId: input.saleId, note: input.reason,
      })
    }
    s.run('UPDATE sales SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?', s.nowIso(), input.userId, input.reason, input.saleId)
    s.audit(input.userId, 'Anulación de ticket', `Ticket ${input.saleId}. ${input.reason}`)
  })
}

export function recentSales(s: Store, onlyUserId: number | null) {
  return s.all(
    `SELECT s.id, s.at, s.method, s.total_cents, s.voided_at, s.void_reason, u.name AS cashier, sh.closed_at IS NOT NULL AS shift_closed,
            (SELECT GROUP_CONCAT(p.name, ', ') FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = s.id) AS products
     FROM sales s JOIN users u ON u.id = s.user_id JOIN shifts sh ON sh.id = s.shift_id
     WHERE ?1 IS NULL OR s.user_id = ?1 ORDER BY s.at DESC, s.id DESC LIMIT 40`, onlyUserId,
  )
}

export function saleDetail(s: Store, saleId: number): Row {
  const sale = s.get('SELECT s.*, u.name AS cashier FROM sales s JOIN users u ON u.id = s.user_id WHERE s.id = ?', saleId)
  if (!sale) throw new RuleError('El ticket no existe.', 404)
  const items = s.all('SELECT si.*, p.name FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?', saleId)
  const lots = s.all(
    `SELECT sil.sale_item_id, l.code, SUM(sil.qty_g) AS qty_g FROM sale_item_lots sil
     JOIN sale_items si ON si.id = sil.sale_item_id JOIN lots l ON l.id = sil.lot_id
     WHERE si.sale_id = ? GROUP BY sil.sale_item_id, l.id`, saleId,
  )
  return { ...sale, items: items.map((item) => ({ ...item, lots: lots.filter((l) => l.sale_item_id === item.id) })) }
}

// ---------------------------------------------------------------- Pedidos de vendedores

export function createOrder(
  s: Store,
  input: { sellerId: number; customerId: number; deliverOn: string; note: string; lines: Line[] },
): number {
  if (input.lines.length === 0) throw new RuleError('El pedido está vacío.', 400)
  if (input.deliverOn < s.today()) throw new RuleError('La fecha de entrega ya pasó.', 400)
  return s.tx(() => {
    const customer = s.get('SELECT name FROM customers WHERE id = ?', input.customerId)
    if (!customer) throw new RuleError('El cliente no existe.', 404)
    const orderId = s.run(
      "INSERT INTO orders (customer_id, seller_id, at, deliver_on, status, total_cents, note) VALUES (?, ?, ?, ?, 'confirmado', 0, ?)",
      input.customerId, input.sellerId, s.nowIso(), input.deliverOn, input.note,
    )
    let total = 0
    for (const line of input.lines) {
      const product = s.get<{ name: string; price_cents: number }>('SELECT name, price_cents FROM products WHERE id = ?', line.productId)
      if (!product) throw new RuleError('El producto no existe.', 404)
      if (product.price_cents === 0) throw new RuleError(`${product.name} no tiene precio de venta.`)
      const cents = lineTotal(product.price_cents, line.qtyG)
      total += cents
      const itemId = s.run(
        'INSERT INTO order_items (order_id, product_id, qty_g, price_cents, total_cents) VALUES (?, ?, ?, ?, ?)',
        orderId, line.productId, line.qtyG, product.price_cents, cents,
      )
      reserve(s, itemId, line.productId, line.qtyG)
    }
    s.run('UPDATE orders SET total_cents = ? WHERE id = ?', total, orderId)
    s.audit(input.sellerId, 'Pedido confirmado', `Pedido ${orderId} de ${customer.name}`)
    return orderId
  })
}

function reserve(s: Store, itemId: number, productId: number, qtyG: number): void {
  for (const part of allocate(s, productId, qtyG)) {
    s.run('INSERT INTO order_item_lots (order_item_id, lot_id, qty_g) VALUES (?, ?, ?)', itemId, part.lotId, part.qtyG)
  }
}

function openOrder(s: Store, orderId: number) {
  const order = s.get('SELECT * FROM orders WHERE id = ?', orderId)
  if (!order) throw new RuleError('El pedido no existe.', 404)
  if (order.status === 'despachado') throw new RuleError('Este pedido ya fue despachado.')
  if (order.status === 'cancelado') throw new RuleError('Este pedido está cancelado.')
  return order
}

/** Suelta la reserva y la rehace con lotes vigentes. Se usa cuando Calidad retuvo alguno. */
export function reallocateOrder(s: Store, input: { orderId: number; userId: number }): void {
  s.tx(() => {
    openOrder(s, input.orderId)
    s.run('DELETE FROM order_item_lots WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)', input.orderId)
    for (const item of s.all('SELECT * FROM order_items WHERE order_id = ?', input.orderId)) {
      reserve(s, item.id, item.product_id, item.qty_g)
    }
    s.run("UPDATE orders SET status = 'confirmado' WHERE id = ?", input.orderId)
    s.audit(input.userId, 'Reasignación de lotes', `Pedido ${input.orderId}`)
  })
}

function assertLotsUsable(s: Store, orderId: number): void {
  const bad = s.all<{ code: string; status: string }>(
    `SELECT DISTINCT l.code, l.status FROM order_item_lots oil
     JOIN order_items oi ON oi.id = oil.order_item_id JOIN lots l ON l.id = oil.lot_id
     WHERE oi.order_id = ? AND (l.status <> 'liberado' OR l.expires_on < ?)`, orderId, s.today(),
  )
  if (bad.length > 0) {
    throw new RuleError(
      `No se puede avanzar: ${bad.map((l) => `${l.code} está ${l.status === 'liberado' ? 'vencido' : l.status}`).join(', ')}. Reasigná los lotes del pedido.`,
    )
  }
}

export function prepareOrder(s: Store, input: { orderId: number; userId: number }): void {
  s.tx(() => {
    if (openOrder(s, input.orderId).status !== 'confirmado') throw new RuleError('Este pedido ya está preparado.')
    assertLotsUsable(s, input.orderId)
    s.run("UPDATE orders SET status = 'preparado' WHERE id = ?", input.orderId)
    s.audit(input.userId, 'Pedido preparado', `Pedido ${input.orderId}`)
  })
}

export function dispatchOrder(s: Store, input: { orderId: number; userId: number }): void {
  s.tx(() => {
    if (openOrder(s, input.orderId).status !== 'preparado') throw new RuleError('Prepará el pedido antes de despacharlo.')
    assertLotsUsable(s, input.orderId)
    const lots = s.all(
      `SELECT oil.lot_id, SUM(oil.qty_g) AS qty_g FROM order_item_lots oil
       JOIN order_items oi ON oi.id = oil.order_item_id WHERE oi.order_id = ? GROUP BY oil.lot_id`, input.orderId,
    )
    for (const lot of lots) {
      takeFromRooms(s, lot.lot_id, lot.qty_g, { userId: input.userId, type: 'despacho', refType: 'pedido', refId: input.orderId })
    }
    s.run("UPDATE orders SET status = 'despachado', dispatched_at = ? WHERE id = ?", s.nowIso(), input.orderId)
    s.audit(input.userId, 'Pedido despachado', `Pedido ${input.orderId}`)
  })
}

export function cancelOrder(s: Store, input: { orderId: number; userId: number; anyOrder: boolean }): void {
  s.tx(() => {
    const order = openOrder(s, input.orderId)
    if (!input.anyOrder && order.seller_id !== input.userId) throw new RuleError('Solo podés cancelar tus propios pedidos.', 403)
    if (s.get('SELECT 1 FROM payments WHERE order_id = ?', input.orderId)) throw new RuleError('El pedido ya está cobrado: no se puede cancelar.')
    s.run("UPDATE orders SET status = 'cancelado' WHERE id = ?", input.orderId)
    s.audit(input.userId, 'Pedido cancelado', `Pedido ${input.orderId}`)
  })
}

export function payOrder(s: Store, input: { orderId: number; userId: number; method: Method }): void {
  s.tx(() => {
    const shiftId = requireShift(s, input.userId)
    const order = s.get('SELECT * FROM orders WHERE id = ?', input.orderId)
    if (!order) throw new RuleError('El pedido no existe.', 404)
    if (order.status === 'cancelado') throw new RuleError('Este pedido está cancelado.')
    if (s.get('SELECT 1 FROM payments WHERE order_id = ?', input.orderId)) throw new RuleError('Este pedido ya está cobrado.')
    s.run(
      'INSERT INTO payments (order_id, shift_id, user_id, at, method, amount_cents) VALUES (?, ?, ?, ?, ?, ?)',
      input.orderId, shiftId, input.userId, s.nowIso(), input.method, order.total_cents,
    )
    s.audit(input.userId, 'Cobro de pedido', `Pedido ${input.orderId}`)
  })
}

export function orders(s: Store) {
  const rows = s.all(
    `SELECT o.*, c.name AS customer, u.name AS seller, p.at AS paid_at
     FROM orders o JOIN customers c ON c.id = o.customer_id JOIN users u ON u.id = o.seller_id
     LEFT JOIN payments p ON p.order_id = o.id
     ORDER BY CASE o.status WHEN 'preparado' THEN 0 WHEN 'confirmado' THEN 1 ELSE 2 END, o.deliver_on DESC, o.id DESC LIMIT 120`,
  )
  const items = s.all(
    'SELECT oi.id, oi.order_id, oi.qty_g, oi.price_cents, oi.total_cents, p.name FROM order_items oi JOIN products p ON p.id = oi.product_id',
  )
  const lots = s.all(
    `SELECT oil.order_item_id, l.code, oil.qty_g, l.status, l.expires_on < ? AS expired
     FROM order_item_lots oil JOIN lots l ON l.id = oil.lot_id`, s.today(),
  )
  const lotsByItem = Map.groupBy(lots, (l) => l.order_item_id)
  const itemsByOrder = Map.groupBy(items, (i) => i.order_id)
  return rows.map((order) => ({
    ...order,
    items: (itemsByOrder.get(order.id) ?? []).map((item) => ({ ...item, lots: lotsByItem.get(item.id) ?? [] })),
  }))
}

export function customers(s: Store) {
  return s.all(
    `SELECT c.*, u.name AS seller,
            (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.status <> 'cancelado') AS orders,
            (SELECT COALESCE(SUM(o.total_cents), 0) FROM orders o
              WHERE o.customer_id = c.id AND o.status = 'despachado'
                AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id)) AS debt_cents
     FROM customers c LEFT JOIN users u ON u.id = c.seller_id ORDER BY c.name`,
  )
}


import { degrees, kg, RuleError, type Store } from '../db.ts'
import { openIncident } from './quality.ts'
import { allocate, createLot, move, takeFromRooms } from './stock.ts'

/** Temperatura máxima de llegada, en décimas de °C. Valores ilustrativos: ajustalos a tu plan HACCP. */
export function arrivalLimit(product: { species: string; storage: string }): number {
  if (product.storage === 'congelado') return -150
  return product.species === 'aviar' ? 40 : 70
}

export function receive(
  s: Store,
  input: {
    userId: number; supplierId: number; productId: number; roomId: number; guideNo: string
    weightG: number; tempDc: number; vehicleOk: boolean; note: string
  },
): { lotId: number; code: string; held: boolean } {
  return s.tx(() => {
    const product = s.get('SELECT name, species, storage FROM products WHERE id = ?', input.productId)
    const room = s.get('SELECT name, kind FROM rooms WHERE id = ?', input.roomId)
    if (!product || !room) throw new RuleError('No se encontró el producto o la cámara.', 404)
    if (!s.get('SELECT 1 FROM suppliers WHERE id = ?', input.supplierId)) throw new RuleError('El proveedor no existe.', 404)
    if (product.storage === 'congelado' && room.kind !== 'congelado') throw new RuleError(`${product.name} va en una cámara de congelado.`)
    const lot = createLot(s, { productId: input.productId, origin: 'recepcion', userId: input.userId })
    const id = s.run(
      `INSERT INTO receptions (lot_id, supplier_id, guide_no, temp_dc, vehicle_ok, weight_g, note, user_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      lot.id, input.supplierId, input.guideNo, input.tempDc, input.vehicleOk ? 1 : 0, input.weightG, input.note, input.userId, s.nowIso(),
    )
    move(s, { userId: input.userId, lotId: lot.id, roomId: input.roomId, type: 'recepcion', qtyG: input.weightG, refType: 'recepcion', refId: id })
    s.audit(input.userId, 'Recepción', `${lot.code}: ${kg(input.weightG)} de ${product.name}`)

    const limit = arrivalLimit(product as { species: string; storage: string })
    const problems: string[] = []
    if (input.tempDc > limit) problems.push(`llegó a ${degrees(input.tempDc)} (máximo ${degrees(limit)})`)
    if (!input.vehicleOk) problems.push('el vehículo no estaba en condiciones')
    if (problems.length > 0) {
      openIncident(s, {
        source: 'recepcion', refId: id, roomId: input.roomId, userId: input.userId, lotIds: [lot.id],
        title: `Recepción ${lot.code}: ${problems.join(' y ')}`,
      })
    }
    return { lotId: lot.id, code: lot.code, held: problems.length > 0 }
  })
}

export function receptions(s: Store) {
  return s.all(
    `SELECT r.*, l.code, l.status, p.name AS product, p.species, p.storage, sp.name AS supplier, u.name AS user
     FROM receptions r JOIN lots l ON l.id = r.lot_id JOIN products p ON p.id = l.product_id
     JOIN suppliers sp ON sp.id = r.supplier_id JOIN users u ON u.id = r.user_id
     ORDER BY r.at DESC, r.id DESC LIMIT 60`,
  )
}

/** Transforma lotes de entrada en lotes nuevos. Acá se arma el eslabón que después sigue la trazabilidad. */
export function produce(
  s: Store,
  input: {
    userId: number; note: string
    inputs: { lotId: number; qtyG: number }[]
    outputs: { productId: number; roomId: number; qtyG: number }[]
  },
): { batchId: number; code: string; lots: { id: number; code: string }[] } {
  if (input.inputs.length === 0 || input.outputs.length === 0) {
    throw new RuleError('Una producción necesita al menos un lote de entrada y un producto de salida.', 400)
  }
  if (new Set(input.inputs.map((i) => i.lotId)).size !== input.inputs.length) {
    throw new RuleError('Hay un lote de entrada repetido.', 400)
  }
  const inputG = input.inputs.reduce((sum, i) => sum + i.qtyG, 0)
  const outputG = input.outputs.reduce((sum, o) => sum + o.qtyG, 0)
  if (outputG > inputG) throw new RuleError(`Salen ${kg(outputG)} pero solo entraron ${kg(inputG)}. Revisá los pesos.`, 400)

  return s.tx(() => {
    const n = s.get<{ n: number }>('SELECT COUNT(*) + 1 AS n FROM batches')!.n
    const code = `PR-${String(n).padStart(4, '0')}`
    const batchId = s.run(
      'INSERT INTO batches (code, input_g, output_g, note, user_id, at) VALUES (?, ?, ?, ?, ?, ?)',
      code, inputG, outputG, input.note, input.userId, s.nowIso(),
    )
    const ref = { userId: input.userId, refType: 'produccion', refId: batchId }
    for (const item of input.inputs) {
      const lot = s.get('SELECT code, status, product_id, expires_on FROM lots WHERE id = ?', item.lotId)
      if (!lot) throw new RuleError('El lote de entrada no existe.', 404)
      if (lot.status !== 'liberado') throw new RuleError(`El lote ${lot.code} está ${lot.status}: no se puede usar.`)
      if (lot.expires_on < s.today()) throw new RuleError(`El lote ${lot.code} está vencido.`)
      allocate(s, lot.product_id, item.qtyG, item.lotId)
      takeFromRooms(s, item.lotId, item.qtyG, { ...ref, type: 'consumo' })
      s.run('INSERT INTO batch_inputs (batch_id, lot_id, qty_g) VALUES (?, ?, ?)', batchId, item.lotId, item.qtyG)
    }
    const lots = input.outputs.map((out) => {
      const product = s.get('SELECT name, storage FROM products WHERE id = ?', out.productId)
      const room = s.get('SELECT kind FROM rooms WHERE id = ?', out.roomId)
      if (!product || !room) throw new RuleError('No se encontró el producto o la cámara de salida.', 404)
      if (product.storage === 'congelado' && room.kind !== 'congelado') throw new RuleError(`${product.name} va en una cámara de congelado.`)
      const lot = createLot(s, { productId: out.productId, origin: 'produccion', userId: input.userId })
      s.run('INSERT INTO batch_outputs (batch_id, lot_id, qty_g) VALUES (?, ?, ?)', batchId, lot.id, out.qtyG)
      move(s, { ...ref, lotId: lot.id, roomId: out.roomId, type: 'produccion', qtyG: out.qtyG })
      return lot
    })
    s.audit(input.userId, 'Producción', `${code}: ${kg(inputG)} a ${kg(outputG)}`)
    return { batchId, code, lots }
  })
}

export function batches(s: Store) {
  const rows = s.all('SELECT b.*, u.name AS user FROM batches b JOIN users u ON u.id = b.user_id ORDER BY b.at DESC, b.id DESC LIMIT 40')
  const lots = (table: 'batch_inputs' | 'batch_outputs') => Map.groupBy(
    s.all(`SELECT x.batch_id, x.qty_g, l.id, l.code, p.name AS product FROM ${table} x
           JOIN lots l ON l.id = x.lot_id JOIN products p ON p.id = l.product_id`),
    (l) => l.batch_id,
  )
  const inputs = lots('batch_inputs')
  const outputs = lots('batch_outputs')
  return rows.map((b) => ({ ...b, inputs: inputs.get(b.id) ?? [], outputs: outputs.get(b.id) ?? [] }))
}

// ---------------------------------------------------------------- Trazabilidad

const LOT_FIELDS = `l.id, l.code, l.status, l.origin, l.created_at, l.expires_on, p.name AS product,
  (SELECT COALESCE(SUM(qty_g), 0) FROM stock_movements WHERE lot_id = l.id) AS stock_g,
  (SELECT sp.name FROM receptions r JOIN suppliers sp ON sp.id = r.supplier_id WHERE r.lot_id = l.id) AS supplier`

const ANCESTORS = `WITH RECURSIVE chain(id) AS (
    SELECT ?1 UNION
    SELECT bi.lot_id FROM chain JOIN batch_outputs bo ON bo.lot_id = chain.id JOIN batch_inputs bi ON bi.batch_id = bo.batch_id)`
const DESCENDANTS = `WITH RECURSIVE chain(id) AS (
    SELECT ?1 UNION
    SELECT bo.lot_id FROM chain JOIN batch_inputs bi ON bi.lot_id = chain.id JOIN batch_outputs bo ON bo.batch_id = bi.batch_id)`

export function descendants(s: Store, lotId: number): number[] {
  return s.all<{ id: number }>(`${DESCENDANTS} SELECT id FROM chain`, lotId).map((r) => r.id)
}

/** Historia completa de un lote: de dónde vino, en qué se convirtió y quién lo recibió. */
export function trace(s: Store, lotId: number) {
  const lot = s.get(`SELECT ${LOT_FIELDS}, p.species FROM lots l JOIN products p ON p.id = l.product_id WHERE l.id = ?`, lotId)
  if (!lot) throw new RuleError('El lote no existe.', 404)
  const lotsIn = (cte: string) => s.all(
    `${cte} SELECT ${LOT_FIELDS} FROM chain JOIN lots l ON l.id = chain.id JOIN products p ON p.id = l.product_id
     WHERE l.id <> ?1 ORDER BY l.created_at, l.id`, lotId,
  )
  const ancestors = lotsIn(ANCESTORS)
  const children = lotsIn(DESCENDANTS)
  const links = s.all(
    `SELECT DISTINCT bi.lot_id AS from_lot, bo.lot_id AS to_lot, b.code AS batch
     FROM batches b JOIN batch_inputs bi ON bi.batch_id = b.id JOIN batch_outputs bo ON bo.batch_id = b.id`,
  )
  const ids = new Set<number>([lotId, ...ancestors.map((a) => a.id), ...children.map((c) => c.id)])
  return {
    lot,
    ancestors,
    descendants: children,
    links: links.filter((l) => ids.has(l.from_lot) && ids.has(l.to_lot)),
    receptions: s.all(
      `${ANCESTORS} SELECT r.guide_no, r.temp_dc, r.weight_g, r.at, r.vehicle_ok, l.code, p.name AS product,
              sp.name AS supplier, sp.establishment_no, u.name AS user
       FROM chain JOIN receptions r ON r.lot_id = chain.id JOIN lots l ON l.id = r.lot_id
       JOIN products p ON p.id = l.product_id JOIN suppliers sp ON sp.id = r.supplier_id JOIN users u ON u.id = r.user_id
       ORDER BY r.at`, lotId,
    ),
    orders: s.all(
      `${DESCENDANTS} SELECT o.id, o.status, o.dispatched_at, o.deliver_on, c.name AS customer, c.phone, c.address,
              l.code, p.name AS product, SUM(oil.qty_g) AS qty_g
       FROM chain JOIN order_item_lots oil ON oil.lot_id = chain.id
       JOIN order_items oi ON oi.id = oil.order_item_id JOIN orders o ON o.id = oi.order_id
       JOIN customers c ON c.id = o.customer_id JOIN lots l ON l.id = oil.lot_id JOIN products p ON p.id = l.product_id
       WHERE o.status <> 'cancelado' GROUP BY o.id, l.id ORDER BY o.at DESC`, lotId,
    ),
    sales: s.all(
      `${DESCENDANTS} SELECT sa.id, sa.at, l.code, p.name AS product, SUM(sil.qty_g) AS qty_g
       FROM chain JOIN sale_item_lots sil ON sil.lot_id = chain.id
       JOIN sale_items si ON si.id = sil.sale_item_id JOIN sales sa ON sa.id = si.sale_id
       JOIN lots l ON l.id = sil.lot_id JOIN products p ON p.id = l.product_id
       WHERE sa.voided_at IS NULL GROUP BY sa.id, l.id ORDER BY sa.at DESC`, lotId,
    ),
    incidents: s.all(
      `SELECT i.id, i.title, i.opened_at, i.closed_at, i.corrective_action, i.disposition
       FROM incidents i JOIN incident_lots il ON il.incident_id = i.id WHERE il.lot_id = ? ORDER BY i.opened_at DESC`, lotId,
    ),
    checks: s.all(
      `SELECT r.id, r.value, r.ok, r.at, p.code, p.step, p.unit, u.name AS user FROM pcc_records r
       JOIN pccs p ON p.id = r.pcc_id JOIN users u ON u.id = r.user_id WHERE r.lot_id = ? ORDER BY r.at DESC`, lotId,
    ),
    movements: s.all(
      `SELECT m.id, m.at, m.type, m.qty_g, m.note, r.name AS room, u.name AS user FROM stock_movements m
       JOIN rooms r ON r.id = m.room_id JOIN users u ON u.id = m.user_id WHERE m.lot_id = ? ORDER BY m.id DESC LIMIT 60`, lotId,
    ),
  }
}

/** Busca por código de lote, nombre de producto, "ticket 123" o "pedido 45". */
export function searchLots(s: Store, query: string) {
  const q = query.trim()
  const fields = `SELECT DISTINCT ${LOT_FIELDS} FROM lots l JOIN products p ON p.id = l.product_id`
  const ref = /^(ticket|pedido)\s*#?\s*(\d+)$/i.exec(q)
  if (ref) {
    const join = ref[1]!.toLowerCase() === 'ticket'
      ? 'JOIN sale_item_lots x ON x.lot_id = l.id JOIN sale_items i ON i.id = x.sale_item_id WHERE i.sale_id = ?'
      : 'JOIN order_item_lots x ON x.lot_id = l.id JOIN order_items i ON i.id = x.order_item_id WHERE i.order_id = ?'
    return s.all(`${fields} ${join} ORDER BY l.code`, Number(ref[2]))
  }
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  return s.all(
    `${fields} WHERE l.code LIKE ?1 ESCAPE '\\' OR p.name LIKE ?1 ESCAPE '\\' ORDER BY l.created_at DESC, l.id DESC LIMIT 30`, like,
  )
}

/** Retiro del mercado: bloquea el lote y todo lo que se hizo con él. */
export function recall(s: Store, input: { lotId: number; userId: number; reason: string }): { incidentId: number; lots: number } {
  return s.tx(() => {
    const lot = s.get('SELECT code FROM lots WHERE id = ?', input.lotId)
    if (!lot) throw new RuleError('El lote no existe.', 404)
    const open = s.get(
      `SELECT 1 FROM incidents i JOIN incident_lots il ON il.incident_id = i.id
       WHERE i.source = 'retiro' AND i.ref_id = ? AND i.closed_at IS NULL`, input.lotId,
    )
    if (open) throw new RuleError(`El lote ${lot.code} ya tiene un retiro en curso.`)
    const lotIds = descendants(s, input.lotId)
    const incidentId = openIncident(s, {
      source: 'retiro', refId: input.lotId, userId: input.userId, lotIds, title: `Retiro del lote ${lot.code}: ${input.reason}`,
    })
    return { incidentId, lots: lotIds.length }
  })
}

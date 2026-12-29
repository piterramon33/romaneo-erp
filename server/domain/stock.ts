import { addDays, kg, RuleError, type Store } from '../db.ts'

export type MovementType =
  | 'recepcion' | 'consumo' | 'produccion' | 'venta' | 'anulacion' | 'despacho' | 'traslado' | 'ajuste' | 'decomiso'

export interface Movement {
  userId: number
  lotId: number
  roomId: number
  type: MovementType
  qtyG: number
  refType?: string
  refId?: number
  note?: string
}

/** Única puerta de entrada al libro de stock. Nunca deja un lote en negativo. */
export function move(s: Store, m: Movement): void {
  if (m.qtyG < 0) {
    const held = roomStock(s, m.lotId, m.roomId)
    if (held + m.qtyG < 0) {
      const lot = s.get('SELECT code FROM lots WHERE id = ?', m.lotId)
      throw new RuleError(`El lote ${lot?.code} tiene ${kg(held)} en esa cámara; no alcanza para mover ${kg(-m.qtyG)}.`)
    }
  }
  s.run(
    `INSERT INTO stock_movements (at, user_id, lot_id, room_id, type, qty_g, ref_type, ref_id, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.nowIso(), m.userId, m.lotId, m.roomId, m.type, m.qtyG, m.refType ?? null, m.refId ?? null, m.note ?? '',
  )
}

export function roomStock(s: Store, lotId: number, roomId: number): number {
  return s.get<{ q: number }>(
    'SELECT COALESCE(SUM(qty_g), 0) AS q FROM stock_movements WHERE lot_id = ? AND room_id = ?', lotId, roomId,
  )!.q
}

export function createLot(
  s: Store,
  input: { productId: number; origin: 'recepcion' | 'produccion'; userId: number; expiresOn?: string },
): { id: number; code: string } {
  const product = s.get<{ shelf_days: number }>('SELECT shelf_days FROM products WHERE id = ?', input.productId)
  if (!product) throw new RuleError('El producto no existe.', 404)
  const day = s.today()
  const prefix = `${input.origin === 'recepcion' ? 'R' : 'P'}${day.slice(2).replaceAll('-', '')}`
  const n = s.get<{ n: number }>('SELECT COUNT(*) + 1 AS n FROM lots WHERE code LIKE ?', `${prefix}-%`)!.n
  const code = `${prefix}-${String(n).padStart(2, '0')}`
  const id = s.run(
    `INSERT INTO lots (code, product_id, origin, status, expires_on, created_by, created_at)
     VALUES (?, ?, ?, 'liberado', ?, ?, ?)`,
    code, input.productId, input.origin, input.expiresOn ?? addDays(day, product.shelf_days), input.userId, s.nowIso(),
  )
  return { id, code }
}

export interface LotAvailability {
  lot_id: number
  code: string
  expires_on: string
  available: number
}

/** Lotes vendibles de un producto: liberados, sin vencer y descontando lo reservado. Primero el que vence antes. */
export function availableLots(s: Store, productId: number): LotAvailability[] {
  return s.all<LotAvailability>(
    `SELECT l.id AS lot_id, l.code, l.expires_on,
            (SELECT COALESCE(SUM(qty_g), 0) FROM stock_movements WHERE lot_id = l.id)
              - COALESCE((SELECT qty_g FROM lot_reserved WHERE lot_id = l.id), 0) AS available
     FROM lots l
     WHERE l.product_id = ? AND l.status = 'liberado' AND l.expires_on >= ?
     ORDER BY l.expires_on, l.id`,
    productId, s.today(),
  ).filter((lot) => lot.available > 0)
}

/** Reparte una cantidad entre lotes por vencimiento (FEFO). Falla si no alcanza. */
export function allocate(s: Store, productId: number, qtyG: number, onlyLotId?: number): { lotId: number; qtyG: number }[] {
  const lots = availableLots(s, productId).filter((l) => onlyLotId === undefined || l.lot_id === onlyLotId)
  const total = lots.reduce((sum, l) => sum + l.available, 0)
  if (total < qtyG) {
    const product = s.get('SELECT name FROM products WHERE id = ?', productId)
    if (!product) throw new RuleError('El producto no existe.', 404)
    throw new RuleError(`No alcanza el stock de ${product.name}: hay ${kg(total)} disponibles y se piden ${kg(qtyG)}.`)
  }
  const result: { lotId: number; qtyG: number }[] = []
  let left = qtyG
  for (const lot of lots) {
    if (left === 0) break
    const take = Math.min(left, lot.available)
    result.push({ lotId: lot.lot_id, qtyG: take })
    left -= take
  }
  return result
}

/** Descuenta un lote de las cámaras donde esté. Devuelve cuánto salió de cada una. */
export function takeFromRooms(
  s: Store,
  lotId: number,
  qtyG: number,
  movement: Omit<Movement, 'lotId' | 'roomId' | 'qtyG'>,
): { roomId: number; qtyG: number }[] {
  const rooms = s.all<{ room_id: number; qty_g: number }>(
    'SELECT room_id, qty_g FROM lot_room_stock WHERE lot_id = ? AND qty_g > 0 ORDER BY qty_g DESC', lotId,
  )
  const taken: { roomId: number; qtyG: number }[] = []
  let left = qtyG
  for (const room of rooms) {
    if (left === 0) break
    const take = Math.min(left, room.qty_g)
    move(s, { ...movement, lotId, roomId: room.room_id, qtyG: -take })
    taken.push({ roomId: room.room_id, qtyG: take })
    left -= take
  }
  if (left > 0) {
    const lot = s.get('SELECT code FROM lots WHERE id = ?', lotId)
    throw new RuleError(`Al lote ${lot?.code} le faltan ${kg(left)} para completar la salida.`)
  }
  return taken
}

export function transfer(
  s: Store,
  input: { userId: number; lotId: number; fromRoomId: number; toRoomId: number; qtyG: number },
): void {
  if (input.fromRoomId === input.toRoomId) throw new RuleError('Elegí una cámara de destino distinta.', 400)
  s.tx(() => {
    const lot = s.get(
      'SELECT l.code, p.storage FROM lots l JOIN products p ON p.id = l.product_id WHERE l.id = ?', input.lotId,
    )
    const to = s.get('SELECT name, kind FROM rooms WHERE id = ?', input.toRoomId)
    if (!lot || !to) throw new RuleError('No se encontró el lote o la cámara.', 404)
    if (lot.storage === 'congelado' && to.kind !== 'congelado') {
      throw new RuleError(`${lot.code} es un producto congelado y ${to.name} no congela.`)
    }
    const common = { userId: input.userId, lotId: input.lotId, type: 'traslado' as const }
    move(s, { ...common, roomId: input.fromRoomId, qtyG: -input.qtyG })
    move(s, { ...common, roomId: input.toRoomId, qtyG: input.qtyG })
    s.audit(input.userId, 'Traslado de stock', `${lot.code}: ${kg(input.qtyG)} a ${to.name}`)
  })
}

export function adjust(
  s: Store,
  input: { userId: number; lotId: number; roomId: number; countedG: number; reason: string },
): void {
  s.tx(() => {
    const lot = s.get('SELECT code FROM lots WHERE id = ?', input.lotId)
    if (!lot) throw new RuleError('El lote no existe.', 404)
    const diff = input.countedG - roomStock(s, input.lotId, input.roomId)
    if (diff === 0) throw new RuleError('El conteo coincide con el sistema: no hay nada que ajustar.', 400)
    if (diff < 0) {
      const total = s.get<{ q: number }>('SELECT COALESCE(SUM(qty_g), 0) AS q FROM stock_movements WHERE lot_id = ?', input.lotId)!.q
      const reserved = s.get<{ q: number }>('SELECT COALESCE(SUM(qty_g), 0) AS q FROM lot_reserved WHERE lot_id = ?', input.lotId)!.q
      if (total + diff < reserved) {
        throw new RuleError(`El lote ${lot.code} tiene ${kg(reserved)} reservados en pedidos. Reasigná esos pedidos antes de ajustar.`)
      }
    }
    move(s, { userId: input.userId, lotId: input.lotId, roomId: input.roomId, type: 'ajuste', qtyG: diff, note: input.reason })
    s.audit(input.userId, 'Ajuste de stock', `${lot.code}: ${diff > 0 ? '+' : '-'}${kg(Math.abs(diff))}. ${input.reason}`)
  })
}

/**
 * Resumen por producto: lo que ven el cajero y el vendedor sale de acá.
 * Siempre se cumple: en cámara = reservado + no apto + disponible.
 */
export function stockByProduct(s: Store) {
  return s.all(
    `WITH lot_stock AS (
       SELECT l.id, l.product_id, l.status, l.expires_on, SUM(m.qty_g) AS qty,
              COALESCE((SELECT qty_g FROM lot_reserved r WHERE r.lot_id = l.id), 0) AS reserved
       FROM lots l JOIN stock_movements m ON m.lot_id = l.id
       GROUP BY l.id HAVING SUM(m.qty_g) > 0
     )
     SELECT p.id, p.code, p.name, p.species, p.kind, p.storage, p.price_cents, p.shelf_days, p.min_stock_g,
            COALESCE(SUM(ls.qty), 0) AS on_hand_g,
            COALESCE(SUM(CASE WHEN ls.status = 'liberado' AND ls.expires_on >= ?1 THEN ls.reserved END), 0) AS reserved_g,
            COALESCE(SUM(CASE WHEN ls.status = 'liberado' AND ls.expires_on >= ?1 THEN ls.qty - ls.reserved END), 0) AS available_g,
            COALESCE(SUM(CASE WHEN ls.status <> 'liberado' OR ls.expires_on < ?1 THEN ls.qty END), 0) AS blocked_g,
            MIN(CASE WHEN ls.status = 'liberado' AND ls.expires_on >= ?1 THEN ls.expires_on END) AS next_expiry
     FROM products p LEFT JOIN lot_stock ls ON ls.product_id = p.id
     GROUP BY p.id ORDER BY p.kind DESC, p.species, p.name`,
    s.today(),
  )
}

export function stockByLot(s: Store) {
  return s.all(
    `SELECT l.id, l.code, l.status, l.origin, l.expires_on, p.name AS product, p.storage,
            r.id AS room_id, r.name AS room, lrs.qty_g,
            COALESCE((SELECT qty_g FROM lot_reserved x WHERE x.lot_id = l.id), 0) AS reserved_g
     FROM lot_room_stock lrs
     JOIN lots l ON l.id = lrs.lot_id
     JOIN products p ON p.id = l.product_id
     JOIN rooms r ON r.id = lrs.room_id
     ORDER BY l.expires_on, l.code`,
  )
}

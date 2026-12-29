// Carga de demostración. No inserta filas inventadas: simula dos semanas de trabajo
// llamando a las mismas reglas que usa la aplicación, con el reloj corrido al pasado.
import { mkdirSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { DEMO_PASSWORD } from '../shared/demo.ts'
import type { Role } from '../shared/permissions.ts'
import { hashPassword } from './auth.ts'
import { CUSTOMERS, PCCS, POES_TASKS, PRODUCTS, ROOMS, SUPPLIERS, USERS } from './catalog.ts'
import { addDays, dayStart, RuleError, Store } from './db.ts'
import { produce, receive } from './domain/plant.ts'
import { closeIncident, poesDay, recordPcc, recordPoes, recordTemperature, verifyPoes } from './domain/quality.ts'
import {
  cancelOrder, closeShift, createOrder, createSale, currentShift, dispatchOrder, openShift, payOrder, prepareOrder, reallocateOrder, type Method,
} from './domain/sales.ts'
import { adjust, availableLots, stockByLot } from './domain/stock.ts'
import { plausibleReading, type SensorRoom } from './sensors.ts'

const DAYS = 14

/** Azar con semilla fija (mulberry32): la demostración sale igual en cada máquina. */
function generator(seedValue: number): () => number {
  let a = seedValue
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** En la simulación, que una regla rechace algo es parte de la vida de la planta. Cualquier otro error corta la carga. */
function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (error) {
    if (error instanceof RuleError) return undefined
    throw error
  }
}

export function seed(s: Store): void {
  const realNow = s.now
  s.db.exec('PRAGMA synchronous = OFF')
  try {
    masterData(s)
    simulate(s, realNow())
  } finally {
    s.now = realNow
    s.db.exec('PRAGMA synchronous = NORMAL')
  }
}

function masterData(s: Store): void {
  const hash = hashPassword(DEMO_PASSWORD)
  s.tx(() => {
    for (const [name, username, role, sector] of USERS) {
      s.run('INSERT INTO users (name, username, password_hash, role, sector) VALUES (?, ?, ?, ?, ?)', name, username, hash, role, sector)
    }
    for (const row of SUPPLIERS) s.run('INSERT INTO suppliers (name, establishment_no) VALUES (?, ?)', ...row)
    const sellers = s.all<{ id: number }>("SELECT id FROM users WHERE role = 'vendedor' ORDER BY id")
    CUSTOMERS.forEach(([name, taxId, address, channel], i) => {
      s.run(
        'INSERT INTO customers (name, tax_id, address, phone, channel, seller_id) VALUES (?, ?, ?, ?, ?, ?)',
        name, taxId, address, `555-01${String(i + 1).padStart(2, '0')}`, channel, sellers[i % sellers.length]!.id,
      )
    })
    for (const [code, name, species, kind, storage, pesos, shelf, minKg] of PRODUCTS) {
      s.run(
        'INSERT INTO products (code, name, species, kind, storage, price_cents, shelf_days, min_stock_g) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        code, name, species, kind, storage, pesos * 100, shelf, minKg * 1000,
      )
    }
    for (const row of ROOMS) s.run('INSERT INTO rooms (name, kind, min_dc, alert_dc, critical_dc) VALUES (?, ?, ?, ?, ?)', ...row)
    for (const row of POES_TASKS) s.run('INSERT INTO poes_tasks (sector, name, phase, weekday, procedure, chemical) VALUES (?, ?, ?, ?, ?, ?)', ...row)
    for (const row of PCCS) {
      s.run('INSERT INTO pccs (code, step, hazard, measure, comparison, limit_value, unit, monitoring, corrective) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ...row)
    }
  })
}

function simulate(s: Store, end: Date): void {
  const random = generator(20260)
  const between = (min: number, max: number) => min + random() * (max - min)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
  const grams = (minKg: number, maxKg: number) => Math.round(between(minKg, maxKg) * 20) * 50

  const staff = (role: Role) => s.all<{ id: number }>('SELECT id FROM users WHERE role = ? ORDER BY id', role).map((u) => u.id)
  const cashiers = staff('cajero')
  const sellers = staff('vendedor')
  const keepers = staff('deposito')
  const makers = staff('produccion')
  const qa = staff('calidad')
  const supervisors = staff('supervisor')

  const productIds = new Map(s.all<{ id: number; code: string }>('SELECT id, code FROM products').map((p) => [p.code, p.id]))
  const p = (code: string) => productIds.get(code)!
  const sellable = PRODUCTS.filter(([, , , kind]) => kind !== 'materia_prima').map(([code]) => code)
  const rooms = s.all<SensorRoom>('SELECT id, min_dc, alert_dc FROM rooms ORDER BY id')
  const openIncidentId = (where: string) => s.get<{ id: number }>(`SELECT id FROM incidents WHERE closed_at IS NULL AND ${where}`)?.id
  let guide = 48210
  let ref = 0

  /** Toma de los lotes que vencen antes los kilos pedidos (o los que haya) y los transforma. */
  const make = (inputs: [code: string, kilos: number][], outputs: [code: string, share: number, room: number][], note: string) => attempt(() => {
    const parts: { lotId: number; qtyG: number }[] = []
    for (const [code, kilos] of inputs) {
      let left = kilos * 1000
      for (const lot of availableLots(s, p(code))) {
        if (left <= 0) break
        const qtyG = Math.min(left, lot.available)
        parts.push({ lotId: lot.lot_id, qtyG })
        left -= qtyG
      }
    }
    const total = parts.reduce((sum, part) => sum + part.qtyG, 0)
    if (total < 20_000) return undefined
    return produce(s, {
      userId: pick(makers), note, inputs: parts,
      outputs: outputs.map(([code, share, roomId]) => ({
        productId: p(code), roomId, qtyG: Math.round((total * share * between(0.97, 1.01)) / 50) * 50,
      })),
    })
  })

  const events: { at: number; run: () => void }[] = []
  const today = s.today()

  for (let back = DAYS - 1; back >= 0; back--) {
    const day = addDays(today, -back)
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
    const start = Date.parse(dayStart(day))
    const at = (hour: number, run: () => void) => events.push({ at: start + Math.round(hour * 3600_000), run })

    // Sensores: una lectura por hora en cada cámara.
    for (let hour = 0; hour < 24; hour++) at(hour + 0.02, () => {
      for (const room of rooms) {
        recordTemperature(s, { roomId: room.id, valueDc: plausibleReading(room, s.now(), random), source: 'sensor', userId: null })
      }
    })

    // POES de todos los días. Hoy queda parte sin verificar, para poder probarlo.
    at(5.3, () => {
      for (const task of poesDay(s, day).filter((t) => t.phase === 'preoperacional')) {
        const failed = random() < 0.03
        recordPoes(s, { taskId: task.id, userId: pick(makers), ok: !failed, note: failed ? 'Quedaron restos en una esquina. Se repite.' : '' })
        if (failed) recordPoes(s, { taskId: task.id, userId: pick(makers), ok: true, note: 'Repetida y revisada.' })
      }
    })
    at(5.9, () => {
      poesDay(s, day).filter((t) => t.record_id && t.ok).forEach((t, i) => {
        if (back > 0 || i < 4) verifyPoes(s, { recordId: t.record_id, userId: pick(qa), ok: true, note: '' })
      })
    })
    at(13.2, () => {
      for (const task of poesDay(s, day).filter((t) => t.phase === 'operacional')) {
        if (back > 0 || random() < 0.6) recordPoes(s, { taskId: task.id, userId: pick(keepers), ok: true, note: '' })
      }
    })
    if (back > 0) at(17.5, () => {
      for (const t of poesDay(s, day).filter((x) => x.record_id && x.ok && !x.check_at)) {
        verifyPoes(s, { recordId: t.record_id, userId: pick(qa), ok: true, note: '' })
      }
    })

    // Un corte de luz anoche: el desvío queda abierto para que Calidad lo cierre en la demostración.
    if (back === 1) at(18.4, () => recordTemperature(s, {
      roomId: 5, valueDc: -128, source: 'manual', userId: keepers[1]!, note: 'Compresor detenido por corte de luz',
    }))

    if (weekday === 0) continue // Los domingos solo hay frío y limpieza.

    // Lo vencido se da de baja con un ajuste. Lo de hoy queda para que aparezca como aviso.
    if (back > 0) at(5, () => {
      for (const lot of stockByLot(s).filter((l) => l.expires_on < day && l.status === 'liberado')) {
        attempt(() => adjust(s, { userId: supervisors[0]!, lotId: lot.id, roomId: lot.room_id, countedG: 0, reason: 'Baja por vencimiento' }))
      }
    })

    const arrive = (hour: number, code: string, supplierId: number, roomId: number, minKg: number, maxKg: number, tempDc = Math.round(between(15, 38))) =>
      at(hour, () => receive(s, {
        userId: pick(keepers), supplierId, productId: p(code), roomId, guideNo: `G-${guide++}`,
        weightG: grams(minKg, maxKg), tempDc, vehicleOk: true, note: '',
      }))
    arrive(6.4, '001', back % 3 === 0 ? 4 : 1, 1, 1250, 1500)
    if (weekday % 2 === 1) arrive(6.8, '002', 2, 1, 700, 850)
    if (weekday % 2 === 0) arrive(7.1, '003', 3, 3, 320, 400, Math.round(between(10, 32)))

    // Producción y sus puntos críticos.
    at(7.9, () => {
      for (const code of ['001', '002']) {
        const lot = availableLots(s, p(code))[0]
        if (lot) recordPcc(s, { pccId: 1, lotId: lot.lot_id, value: Math.round(between(28, 58)), userId: pick(makers), note: '' })
      }
    })
    at(8.6, () => make([['001', 1150]], [
      ['101', 0.15, 2], ['102', 0.07, 2], ['103', 0.08, 2], ['104', 0.025, 2], ['105', 0.09, 2], ['106', 0.06, 2], ['107', 0.17, 2], ['108', 0.055, 2],
    ], 'Desposte vacuno'))
    at(9.8, () => make([['002', 420]], [['201', 0.12, 3], ['202', 0.2, 3], ['203', 0.2, 3]], 'Desposte porcino'))
    at(10.4, () => make([['003', 190]], [['301', 0.48, 3], ['302', 0.31, 3]], 'Trozado de pollo'))
    const metalCheck = (batch: ReturnType<typeof make>) => {
      if (batch) recordPcc(s, { pccId: 4, lotId: batch.lots[0]!.id, value: 0, userId: pick(makers), note: '' })
    }
    at(11.2, () => metalCheck(make([['107', 60], ['202', 45]], [['401', 0.96, 4]], 'Chorizo parrillero')))
    at(11.7, () => metalCheck(make([['107', 28]], [['402', 0.98, 4]], 'Picada especial')))
    if (weekday % 3 === 0 || back === 3) at(12.1, () => metalCheck(make([['107', 70], ['108', 20]], [['403', 0.95, 5]], 'Hamburguesas')))
    if (weekday === 2 || weekday === 5) at(12.6, () => {
      const batch = make([['203', 65]], [['404', 0.88, 4]], 'Jamón cocido')
      if (!batch) return
      const lotId = batch.lots[0]!.id
      recordPcc(s, { pccId: 2, lotId, value: Math.round(between(728, 756)), userId: pick(makers), note: '' })
      recordPcc(s, { pccId: 3, lotId, value: Math.round(between(24, 44)), userId: pick(makers), note: '' })
    })

    // Pedidos: se toman hoy y salen el próximo día hábil.
    for (let i = 0; i < 5; i++) at(9.2 + i * 1.35, () => attempt(() => {
      const codes = [...new Set([pick(sellable), pick(sellable), pick(sellable)])]
      const customerId = 1 + Math.floor(random() * CUSTOMERS.length)
      const seller = s.get<{ seller_id: number }>('SELECT seller_id FROM customers WHERE id = ?', customerId)!.seller_id
      createOrder(s, {
        sellerId: i === 0 ? sellers[0]! : seller, customerId, deliverOn: addDays(day, weekday === 6 ? 2 : 1), note: '',
        lines: codes.map((code) => ({ productId: p(code), qtyG: grams(8, 55) })),
      })
    }))
    at(7.6, () => {
      for (const order of s.all<{ id: number }>("SELECT id FROM orders WHERE status = 'confirmado' AND deliver_on <= ?", day)) {
        const userId = pick(keepers)
        const send = () => {
          prepareOrder(s, { orderId: order.id, userId })
          if (back > 0 || order.id % 2 === 0) dispatchOrder(s, { orderId: order.id, userId }) // Hoy queda alguno sin despachar.
          return true
        }
        // Si un lote se venció o está retenido se reasigna, y si no alcanza el stock se cancela.
        const sent = attempt(send) ?? attempt(() => { reallocateOrder(s, { orderId: order.id, userId }); return send() })
        if (!sent && back > 0) cancelOrder(s, { orderId: order.id, userId: supervisors[1]!, anyOrder: true })
      }
    })

    // Caja: dos turnos en paralelo.
    const onDuty = [cashiers[1 + (back % 2)]!, cashiers[3 + (back % 2)]!]
    onDuty.forEach((userId, i) => {
      at(8 + i * 0.05, () => openShift(s, { userId, register: `Caja ${i + 2}`, openingCents: 5_000_000 }))
      for (let hour = 8.3 + i * 0.1; hour < 14.8; hour += between(0.12, 0.42)) {
        at(hour, () => attempt(() => createSale(s, {
          userId, clientRef: `demo-${ref++}`, method: pick<Method>(['efectivo', 'efectivo', 'debito', 'debito', 'credito', 'transferencia']),
          lines: Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
            productId: p(pick(sellable)), qtyG: Math.round(between(0.4, 3.2) * 200) * 5,
          })),
        })))
      }
      at(14.9 + i * 0.05, () => {
        for (const order of s.all<{ id: number }>(
          `SELECT o.id FROM orders o WHERE o.status = 'despachado' AND o.dispatched_at < ?
           AND NOT EXISTS (SELECT 1 FROM payments x WHERE x.order_id = o.id)`, dayStart(addDays(day, -2)),
        )) {
          if (random() < 0.6) payOrder(s, { orderId: order.id, userId, method: pick<Method>(['transferencia', 'efectivo']) })
        }
      })
      at(15.2 + i * 0.05, () => {
        const shift = currentShift(s, userId)
        if (!shift) return
        const short = random() < 0.15 ? 50_000 : 0
        closeShift(s, { userId, countedCents: shift.expected_now_cents - short, note: short ? 'Faltante por error de vuelto' : '' })
      })
    })
  }

  // Dos desvíos ya cerrados, para que el historial cuente algo.
  const story = (back: number, hour: number, run: () => void) => {
    events.push({ at: Date.parse(dayStart(addDays(today, -back))) + Math.round(hour * 3600_000), run })
  }
  story(5, 7.4, () => receive(s, {
    userId: keepers[2]!, supplierId: 2, productId: p('002'), roomId: 1, guideNo: `G-${guide++}`, weightG: 284_000, tempDc: 96, vehicleOk: false, note: 'Equipo de frío apagado',
  }))
  story(5, 10, () => closeIncident(s, {
    incidentId: openIncidentId("source = 'recepcion'")!, userId: qa[0]!, disposition: 'decomisar',
    correctiveAction: 'El equipo de frío del transporte estaba apagado. Se decomisa el lote y se notifica al proveedor.',
  }))
  story(8, 15.4, () => recordTemperature(s, { roomId: 4, valueDc: 63, source: 'manual', userId: keepers[0]!, note: 'Puerta trabada por un carro' }))
  story(8, 16.6, () => closeIncident(s, {
    incidentId: openIncidentId("source = 'temperatura' AND room_id = 4")!, userId: qa[1]!, disposition: 'liberar',
    correctiveAction: 'Se liberó la puerta. El producto midió 3,8 °C en el centro y estuvo menos de una hora fuera de rango.',
  }))

  events.sort((a, b) => a.at - b.at)
  s.tx(() => {
    for (const event of events) {
      if (event.at > end.getTime()) break
      s.now = () => new Date(event.at)
      event.run()
    }
  })
}

// Uso directo: `npm run seed` borra la base de demostración y la vuelve a crear.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('data', { recursive: true })
  for (const suffix of ['', '-wal', '-shm']) rmSync(`data/romaneo.db${suffix}`, { force: true })
  const store = new Store('data/romaneo.db')
  seed(store)
  const count = (table: string) => store.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n
  console.log(`Listo: ${count('users')} usuarios, ${count('lots')} lotes, ${count('sales')} tickets, ${count('orders')} pedidos, ${count('temp_readings')} lecturas.`)
}

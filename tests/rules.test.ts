import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { Store } from '../server/db.ts'
import { produce, recall, receive, trace } from '../server/domain/plant.ts'
import { closeIncident, recordPcc, recordPoes, recordTemperature, verifyPoes } from '../server/domain/quality.ts'
import {
  cancelOrder, closeShift, createOrder, createSale, currentShift, dispatchOrder, openShift, payOrder, prepareOrder, reallocateOrder, voidSale,
} from '../server/domain/sales.ts'
import { adjust, stockByProduct, transfer } from '../server/domain/stock.ts'

let s: Store
let now: Date
const CASHIER = 1, SELLER = 2, KEEPER = 3, MAKER = 4, QA = 5, OTHER_SELLER = 6
const HALF = 1, CUT = 2, FROZEN = 3
const ROOM_A = 1, ROOM_B = 2, FREEZER = 3

beforeEach(() => {
  now = new Date('2026-03-10T15:00:00Z')
  s = new Store(':memory:', () => now)
  const people = [['caja', 'cajero'], ['ventas', 'vendedor'], ['deposito', 'deposito'], ['prod', 'produccion'], ['calidad', 'calidad'], ['ventas2', 'vendedor']] as const
  for (const [name, role] of people) {
    s.run('INSERT INTO users (name, username, password_hash, role, sector) VALUES (?, ?, ?, ?, ?)', name, name, 'x', role, 'x')
  }
  s.run("INSERT INTO suppliers (name, establishment_no) VALUES ('Proveedor', '1')")
  s.run("INSERT INTO customers (name, tax_id, address, channel) VALUES ('Cliente', '1', 'x', 'carniceria')")
  const product = 'INSERT INTO products (code, name, species, kind, storage, price_cents, shelf_days) VALUES (?, ?, ?, ?, ?, ?, ?)'
  s.run(product, '001', 'Media res', 'vacuno', 'materia_prima', 'refrigerado', 800_000, 10)
  s.run(product, '101', 'Asado', 'vacuno', 'corte', 'refrigerado', 1_450_000, 20)
  s.run(product, '403', 'Hamburguesa', 'vacuno', 'elaborado', 'congelado', 1_100_000, 90)
  const room = 'INSERT INTO rooms (name, kind, min_dc, alert_dc, critical_dc) VALUES (?, ?, ?, ?, ?)'
  s.run(room, 'Cámara A', 'refrigerado', 0, 40, 50)
  s.run(room, 'Cámara B', 'refrigerado', 0, 40, 50)
  s.run(room, 'Freezer', 'congelado', -260, -180, -150)
  s.run("INSERT INTO poes_tasks (sector, name, phase, procedure, chemical) VALUES ('Desposte', 'Mesas', 'preoperacional', 'x', 'x')")
  s.run("INSERT INTO pccs (code, step, hazard, measure, comparison, limit_value, unit, monitoring, corrective) VALUES ('PCC 2', 'Cocción', 'x', 'x', 'min', 720, '°C', 'x', 'x')")
})

const reception = (weightG = 100_000, tempDc = 30) => receive(s, {
  userId: KEEPER, supplierId: 1, productId: HALF, roomId: ROOM_A, guideNo: 'G-1', weightG, tempDc, vehicleOk: true, note: '',
})
const cut = (lotId: number, inG: number, outG: number) => produce(s, {
  userId: MAKER, note: '', inputs: [{ lotId, qtyG: inG }], outputs: [{ productId: CUT, roomId: ROOM_B, qtyG: outG }],
}).lots[0]!.id
const freeze = (lotId: number, inG: number, outG: number) => produce(s, {
  userId: MAKER, note: '', inputs: [{ lotId, qtyG: inG }], outputs: [{ productId: FROZEN, roomId: FREEZER, qtyG: outG }],
}).lots[0]!.id
const available = (id: number) => stockByProduct(s).find((p) => p.id === id)!.available_g
const status = (id: number) => s.get('SELECT status FROM lots WHERE id = ?', id)!.status
const onHand = (id: number) => s.get('SELECT SUM(qty_g) AS q FROM stock_movements WHERE lot_id = ?', id)!.q
const order = (qtyG: number) => createOrder(s, { sellerId: SELLER, customerId: 1, deliverOn: '2026-03-11', note: '', lines: [{ productId: CUT, qtyG }] })
const openRegister = (openingCents = 0) => openShift(s, { userId: CASHIER, register: 'Caja 1', openingCents })
let ref = 0
const sell = (qtyG: number, clientRef = `t${ref++}`) => createSale(s, { userId: CASHIER, clientRef, method: 'efectivo', lines: [{ productId: CUT, qtyG }] })

test('un pedido del vendedor reserva y la caja no puede vender esos kilos', () => {
  cut(reception().lotId, 20_000, 10_000)
  openRegister()
  order(8_000)
  assert.equal(available(CUT), 2_000)
  assert.throws(() => sell(2_500), /No alcanza el stock de Asado/)
  sell(2_000)
  assert.equal(available(CUT), 0)
})

test('una venta que falla no deja nada a medias', () => {
  cut(reception().lotId, 20_000, 10_000)
  openRegister()
  assert.throws(() => createSale(s, {
    userId: CASHIER, clientRef: 'x', method: 'efectivo', lines: [{ productId: CUT, qtyG: 6_000 }, { productId: CUT, qtyG: 6_000 }],
  }), /No alcanza/)
  assert.equal(available(CUT), 10_000)
  assert.equal(s.get('SELECT COUNT(*) AS n FROM sales')!.n, 0)
})

test('una operación anidada que falla se deshace sin arrastrar a la de afuera', () => {
  cut(reception().lotId, 20_000, 10_000)
  s.tx(() => {
    order(1_000)
    assert.throws(() => order(50_000), /No alcanza/)
  })
  assert.equal(s.get('SELECT COUNT(*) AS n FROM orders')!.n, 1)
  assert.equal(available(CUT), 9_000)
})

test('reintentar el mismo ticket no cobra dos veces', () => {
  cut(reception().lotId, 20_000, 10_000)
  openRegister()
  assert.equal(sell(1_000, 'mismo'), sell(1_000, 'mismo'))
  assert.equal(available(CUT), 9_000)
})

test('se vende primero lo que vence antes', () => {
  const first = cut(reception().lotId, 20_000, 3_000)
  now = new Date('2026-03-12T15:00:00Z')
  const second = cut(reception().lotId, 20_000, 3_000)
  openRegister()
  const lots = s.all(
    'SELECT sil.lot_id, sil.qty_g FROM sale_item_lots sil JOIN sale_items si ON si.id = sil.sale_item_id WHERE si.sale_id = ? ORDER BY lot_id', sell(4_000),
  )
  assert.deepEqual(lots.map((l) => [l.lot_id, l.qty_g]), [[first, 3_000], [second, 1_000]])
})

test('las columnas de stock siempre suman lo que hay en cámara', () => {
  const asado = cut(reception().lotId, 20_000, 10_000)
  cut(reception().lotId, 20_000, 6_000)
  order(4_000)
  const columns = () => {
    const p = stockByProduct(s).find((x) => x.id === CUT)!
    assert.equal(p.reserved_g + p.blocked_g + p.available_g, p.on_hand_g)
    return [p.reserved_g, p.blocked_g, p.available_g]
  }
  assert.deepEqual(columns(), [4_000, 0, 12_000])
  recordPcc(s, { pccId: 1, lotId: asado, value: 600, userId: MAKER, note: '' })
  assert.deepEqual(columns(), [0, 10_000, 6_000])
})

test('lo vencido no se vende', () => {
  cut(reception().lotId, 20_000, 10_000)
  now = new Date('2026-03-30T15:00:00Z')
  assert.equal(available(CUT), 10_000)
  now = new Date('2026-03-31T15:00:00Z')
  assert.equal(available(CUT), 0)
})

test('anular un ticket devuelve el stock al mismo lote y corrige la caja', () => {
  const asado = cut(reception().lotId, 20_000, 10_000)
  openRegister(100_000)
  const sale = sell(2_000)
  assert.equal(currentShift(s, CASHIER)!.expected_now_cents, 100_000 + 2_900_000)
  voidSale(s, { saleId: sale, userId: CASHIER, reason: 'Error' })
  assert.equal(onHand(asado), 10_000)
  assert.equal(currentShift(s, CASHIER)!.expected_now_cents, 100_000)
  assert.throws(() => voidSale(s, { saleId: sale, userId: CASHIER, reason: 'Otra vez' }), /ya está anulado/)
})

test('el cierre de caja pide explicar una diferencia y suma los pedidos cobrados en efectivo', () => {
  cut(reception().lotId, 20_000, 10_000)
  openRegister()
  const id = order(1_000)
  payOrder(s, { orderId: id, userId: CASHIER, method: 'efectivo' })
  assert.throws(() => payOrder(s, { orderId: id, userId: CASHIER, method: 'efectivo' }), /ya está cobrado/)
  assert.throws(() => closeShift(s, { userId: CASHIER, countedCents: 0, note: '' }), /no coincide/)
  assert.equal(closeShift(s, { userId: CASHIER, countedCents: 1_450_000, note: '' }).difference_cents, 0)
})

test('una temperatura crítica retiene los lotes de esa cámara y solo de esa', () => {
  const half = reception().lotId
  const asado = cut(half, 20_000, 10_000)
  const result = recordTemperature(s, { roomId: ROOM_B, valueDc: 51, source: 'manual', userId: KEEPER })
  assert.equal(result.level, 'critico')
  assert.deepEqual([status(asado), status(half)], ['retenido', 'liberado'])
  assert.equal(available(CUT), 0)
  const close = () => closeIncident(s, { incidentId: result.incidentId!, userId: QA, correctiveAction: 'x', disposition: 'liberar' })
  assert.throws(close, /sigue fuera/)
  recordTemperature(s, { roomId: ROOM_B, valueDc: 20, source: 'sensor', userId: null })
  close()
  assert.equal(available(CUT), 10_000)
})

test('justo en el límite todavía no hay desvío', () => {
  assert.equal(recordTemperature(s, { roomId: ROOM_A, valueDc: 40, source: 'manual', userId: KEEPER }).level, 'normal')
  assert.equal(recordTemperature(s, { roomId: ROOM_A, valueDc: 50, source: 'manual', userId: KEEPER }).level, 'alerta')
  assert.equal(s.get('SELECT COUNT(*) AS n FROM incidents')!.n, 0)
})

test('un lote con dos desvíos sigue retenido hasta cerrar los dos', () => {
  const asado = cut(reception().lotId, 20_000, 10_000)
  const cold = recordTemperature(s, { roomId: ROOM_B, valueDc: 90, source: 'manual', userId: KEEPER }).incidentId!
  const cooking = recordPcc(s, { pccId: 1, lotId: asado, value: 700, userId: MAKER, note: '' }).incidentId!
  recordTemperature(s, { roomId: ROOM_B, valueDc: 20, source: 'sensor', userId: null })
  closeIncident(s, { incidentId: cold, userId: QA, correctiveAction: 'x', disposition: 'liberar' })
  assert.equal(status(asado), 'retenido')
  closeIncident(s, { incidentId: cooking, userId: QA, correctiveAction: 'x', disposition: 'liberar' })
  assert.equal(status(asado), 'liberado')
})

test('decomisar saca el lote del stock para siempre', () => {
  const bad = reception(50_000, 95)
  assert.equal(bad.held, true)
  const second = recordPcc(s, { pccId: 1, lotId: bad.lotId, value: 100, userId: MAKER, note: '' }).incidentId!
  closeIncident(s, { incidentId: 1, userId: QA, correctiveAction: 'x', disposition: 'decomisar' })
  assert.equal(onHand(bad.lotId), 0)
  closeIncident(s, { incidentId: second, userId: QA, correctiveAction: 'x', disposition: 'liberar' })
  assert.equal(status(bad.lotId), 'decomisado')
})

test('no se despacha un pedido con un lote retenido; reasignar lo destraba', () => {
  const first = cut(reception().lotId, 20_000, 5_000)
  const second = cut(reception().lotId, 20_000, 5_000)
  const id = order(5_000)
  prepareOrder(s, { orderId: id, userId: KEEPER })
  recordPcc(s, { pccId: 1, lotId: first, value: 600, userId: MAKER, note: '' })
  assert.throws(() => dispatchOrder(s, { orderId: id, userId: KEEPER }), /retenido/)
  reallocateOrder(s, { orderId: id, userId: KEEPER })
  prepareOrder(s, { orderId: id, userId: KEEPER })
  dispatchOrder(s, { orderId: id, userId: KEEPER })
  assert.deepEqual([onHand(first), onHand(second)], [5_000, 0])
})

test('cancelar un pedido suelta la reserva; un vendedor no cancela pedidos ajenos', () => {
  cut(reception().lotId, 20_000, 10_000)
  const id = order(4_000)
  assert.throws(() => cancelOrder(s, { orderId: id, userId: OTHER_SELLER, anyOrder: false }), /tus propios/)
  cancelOrder(s, { orderId: id, userId: SELLER, anyOrder: false })
  assert.equal(available(CUT), 10_000)
})

test('la trazabilidad une proveedor, producción, ticket y pedido en los dos sentidos', () => {
  const half = reception().lotId
  const asado = cut(half, 20_000, 10_000)
  const burger = freeze(asado, 4_000, 3_900)
  openRegister()
  const sale = createSale(s, { userId: CASHIER, clientRef: 'a', method: 'debito', lines: [{ productId: FROZEN, qtyG: 500 }] })
  const orderId = order(2_000)

  const forward = trace(s, half)
  assert.deepEqual(forward.descendants.map((l) => l.id), [asado, burger])
  assert.deepEqual(forward.sales.map((x) => x.id), [sale])
  assert.deepEqual(forward.orders.map((x) => x.id), [orderId])

  const back = trace(s, burger)
  assert.deepEqual(back.ancestors.map((l) => l.id), [half, asado])
  assert.equal(back.receptions[0]!.supplier, 'Proveedor')
})

test('un retiro bloquea el lote y todo lo que se hizo con él', () => {
  const half = reception().lotId
  const other = reception().lotId
  const asado = cut(half, 20_000, 10_000)
  assert.equal(recall(s, { lotId: half, userId: QA, reason: 'Aviso del proveedor' }).lots, 2)
  assert.deepEqual([status(half), status(asado), status(other)], ['retirado', 'retirado', 'liberado'])
  assert.throws(() => cut(half, 1_000, 900), /retirado/)
  assert.throws(() => recall(s, { lotId: half, userId: QA, reason: 'De nuevo' }), /ya tiene un retiro/)
})

test('la producción no usa stock reservado ni saca más de lo que entró', () => {
  const lot = cut(reception().lotId, 20_000, 10_000)
  order(9_000)
  assert.throws(() => freeze(lot, 5_000, 4_000), /No alcanza/)
  assert.throws(() => freeze(lot, 1_000, 1_100), /solo entraron/)
})

test('traslados y ajustes respetan el frío y las reservas', () => {
  const asado = cut(reception().lotId, 20_000, 10_000)
  const move = (qtyG: number) => transfer(s, { userId: KEEPER, lotId: asado, fromRoomId: ROOM_B, toRoomId: ROOM_A, qtyG })
  move(4_000)
  assert.throws(() => move(7_000), /no alcanza/)
  order(9_500)
  assert.throws(() => adjust(s, { userId: KEEPER, lotId: asado, roomId: ROOM_A, countedG: 0, reason: 'x' }), /reservados/)
  const burger = freeze(reception().lotId, 4_000, 3_900)
  assert.throws(() => transfer(s, { userId: KEEPER, lotId: burger, fromRoomId: FREEZER, toRoomId: ROOM_A, qtyG: 100 }), /no congela/)
})

test('POES: quien limpia no verifica, y una limpieza rechazada se repite', () => {
  const record = recordPoes(s, { taskId: 1, userId: MAKER, ok: true, note: '' })
  assert.throws(() => verifyPoes(s, { recordId: record, userId: MAKER, ok: true, note: '' }), /no puede verificarla/)
  assert.throws(() => recordPoes(s, { taskId: 1, userId: MAKER, ok: true, note: '' }), /ya está registrada/)
  verifyPoes(s, { recordId: record, userId: QA, ok: false, note: 'Restos en la tabla' })
  assert.equal(s.get("SELECT COUNT(*) AS n FROM incidents WHERE source = 'poes'")!.n, 1)
  assert.ok(recordPoes(s, { taskId: 1, userId: MAKER, ok: true, note: '' }) > record)
})

test('los registros de inocuidad y de stock no se pueden editar ni borrar', () => {
  reception()
  recordTemperature(s, { roomId: ROOM_A, valueDc: 20, source: 'manual', userId: KEEPER })
  for (const table of ['stock_movements', 'temp_readings', 'audit_log']) {
    assert.throws(() => s.run(`DELETE FROM ${table}`), /inalterable/)
    assert.throws(() => s.run(`UPDATE ${table} SET at = 'x'`), /inalterable/)
  }
})

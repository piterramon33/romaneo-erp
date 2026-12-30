import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { REGISTERS } from '../shared/demo.ts'
import { can, ROLES, type Permission, type Role } from '../shared/permissions.ts'
import { hashPassword, login, logout, sessionUser, type User } from './auth.ts'
import { RuleError, type Store } from './db.ts'
import type { Demo } from './demo.ts'
import { dashboard } from './domain/dashboard.ts'
import * as plant from './domain/plant.ts'
import * as quality from './domain/quality.ts'
import * as sales from './domain/sales.ts'
import * as stock from './domain/stock.ts'
import { Input, isDay } from './input.ts'

type Env = { Variables: { user: User } }
const METHODS = ['efectivo', 'debito', 'credito', 'transferencia'] as const
const ROLE_KEYS = Object.keys(ROLES) as Role[]
const COOKIE = 'romaneo_session'

export function createApp(s: Store, demo: Demo | null = null) {
  const app = new Hono<Env>()
  const listeners = new Set<() => void>()
  /** Avisa a todos los puestos conectados que hay datos nuevos. */
  const broadcast = () => { for (const notify of listeners) notify() }

  app.onError((error, c) => {
    if (error instanceof RuleError) return c.json({ error: error.message }, error.status)
    console.error(error)
    return c.json({ error: 'No se pudo completar la operación. No se guardó ningún cambio.' }, 500)
  })

  const api = new Hono<Env>()

  if (demo) api.use(async (_c, next) => { demo.sync(); await next() })

  api.use(bodyLimit({ maxSize: 100_000, onError: () => { throw new RuleError('Los datos enviados son demasiado grandes.', 400) } }))
  // Los datos cambian todo el tiempo: ningún proxy del camino tiene que guardarlos.
  api.use(async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })

  // Las escrituras solo aceptan JSON: un formulario de otro sitio no puede dispararlas.
  api.use(async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) {
      throw new RuleError('Los datos enviados no tienen el formato esperado.', 400)
    }
    await next()
  })

  api.post('/login', async (c) => {
    const body = await input(c)
    const { token, user } = login(s, body.text('username', 'el usuario', 60), body.text('password', 'la contraseña', 200),
      // En la demo la clave es pública y las cuentas compartidas: bloquear una dejaría afuera a los demás.
      demo === null)
    setCookie(c, COOKIE, token, {
      httpOnly: true, sameSite: 'Strict', path: '/', maxAge: 12 * 3600, secure: process.env.COOKIE_SECURE === '1',
    })
    s.audit(user.id, 'Ingreso', user.username)
    return c.json(user)
  })

  api.get('/demo', (c) => c.json(demo && { resetsAt: demo.resetsAt }))

  /** Quién está ingresado, o null. No es un error consultarlo sin sesión. */
  api.get('/me', (c) => c.json(sessionUser(s, getCookie(c, COOKIE)) ?? null))

  api.use(async (c, next) => {
    const user = sessionUser(s, getCookie(c, COOKIE))
    if (!user) throw new RuleError('Tu sesión terminó. Ingresá de nuevo.', 401)
    c.set('user', user)
    await next()
    if (c.req.method !== 'GET' && c.res.ok) broadcast()
  })

  api.post('/logout', (c) => {
    logout(s, getCookie(c, COOKIE))
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  api.get('/events', (c) => {
    c.header('X-Accel-Buffering', 'no') // Que el proxy del hosting no demore los avisos.
    return streamSSE(c, async (stream) => {
      const notify = () => void stream.writeSSE({ event: 'cambio', data: '1' })
      listeners.add(notify)
      stream.onAbort(() => { listeners.delete(notify) })
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'latido', data: '1' })
        await stream.sleep(25_000)
      }
      listeners.delete(notify)
    })
  })

  const need = (permission: Permission): MiddlewareHandler<Env> => async (c, next) => {
    if (!can(c.get('user').role, permission)) throw new RuleError('Tu rol no tiene permiso para esta acción.', 403)
    await next()
  }
  const ownAccounts: MiddlewareHandler<Env> = async (_c, next) => {
    if (demo) throw new RuleError('En la demo pública las cuentas no se pueden cambiar.', 403)
    await next()
  }
  const me = (c: Context<Env>) => c.get('user').id
  const done = (c: Context<Env>) => c.json({ ok: true })

  // ---------------------------------------------------------------- Tablero y listas comunes
  api.get('/dashboard', need('tablero.ver'), (c) => c.json(dashboard(s)))
  api.get('/rooms', need('stock.ver'), (c) => c.json(quality.rooms(s)))
  api.get('/suppliers', need('planta.ver'), (c) => c.json(s.all('SELECT * FROM suppliers ORDER BY name')))

  // ---------------------------------------------------------------- Stock
  api.get('/stock/products', need('stock.ver'), (c) => c.json(stock.stockByProduct(s)))
  api.get('/stock/lots', need('stock.ver'), (c) => c.json(stock.stockByLot(s)))
  api.get('/stock/movements', need('stock.ver'), (c) => c.json(s.all(
    `SELECT m.id, m.at, m.type, m.qty_g, m.note, m.ref_type, m.ref_id, l.id AS lot_id, l.code, p.name AS product, r.name AS room, u.name AS user
     FROM stock_movements m JOIN lots l ON l.id = m.lot_id JOIN products p ON p.id = l.product_id
     JOIN rooms r ON r.id = m.room_id JOIN users u ON u.id = m.user_id ORDER BY m.id DESC LIMIT 100`,
  )))
  api.post('/stock/transfer', need('stock.mover'), async (c) => {
    const b = await input(c)
    stock.transfer(s, {
      userId: me(c), lotId: b.id('lotId', 'el lote'), fromRoomId: b.id('fromRoomId', 'la cámara de origen'),
      toRoomId: b.id('toRoomId', 'la cámara de destino'), qtyG: b.grams(),
    })
    return done(c)
  })
  api.post('/stock/adjust', need('stock.ajustar'), async (c) => {
    const b = await input(c)
    stock.adjust(s, {
      userId: me(c), lotId: b.id('lotId', 'el lote'), roomId: b.id('roomId', 'la cámara'),
      countedG: b.int('countedG', 'el peso contado', { min: 0, max: 100_000_000 }), reason: b.text('reason', 'el motivo'),
    })
    return done(c)
  })
  api.post('/products/:id', need('productos.editar'), async (c) => {
    const b = await input(c)
    const id = param(c)
    const product = s.get('SELECT name FROM products WHERE id = ?', id)
    if (!product) throw new RuleError('El producto no existe.', 404)
    const price = b.int('priceCents', 'el precio', { min: 0, max: 1_000_000_000 })
    const min = b.int('minStockG', 'el stock mínimo', { min: 0, max: 100_000_000 })
    s.tx(() => {
      s.run('UPDATE products SET price_cents = ?, min_stock_g = ? WHERE id = ?', price, min, id)
      s.audit(me(c), 'Cambio de producto', `${product.name}: $ ${(price / 100).toLocaleString('es-AR')} por kg, mínimo ${min / 1000} kg`)
    })
    return done(c)
  })

  // ---------------------------------------------------------------- Caja
  api.get('/shift', need('caja.operar'), (c) => c.json(sales.currentShift(s, me(c))))
  api.post('/shift/open', need('caja.operar'), async (c) => {
    const b = await input(c)
    const register = b.oneOf('register', 'una caja', REGISTERS)
    return c.json({ id: sales.openShift(s, { userId: me(c), register, openingCents: b.int('openingCents', 'el fondo inicial', { min: 0 }) }) })
  })
  api.post('/shift/close', need('caja.operar'), async (c) => {
    const b = await input(c)
    return c.json(sales.closeShift(s, {
      userId: me(c), countedCents: b.int('countedCents', 'el efectivo contado', { min: 0 }), note: b.optionalText('note'),
    }))
  })
  // Un cajero ve sus tickets; quien puede anular ve los de todos.
  const ownTicketsOnly = (c: Context<Env>) => (can(c.get('user').role, 'caja.anular') ? null : me(c))
  api.get('/sales', need('caja.operar'), (c) => c.json(sales.recentSales(s, ownTicketsOnly(c))))
  api.get('/sales/:id', need('caja.operar'), (c) => {
    const sale = sales.saleDetail(s, param(c))
    const only = ownTicketsOnly(c)
    if (only !== null && sale.user_id !== only) throw new RuleError('Ese ticket es de otra caja.', 403)
    return c.json(sale)
  })
  api.post('/sales', need('caja.operar'), async (c) => {
    const b = await input(c)
    const id = sales.createSale(s, {
      userId: me(c), clientRef: b.text('clientRef', 'la referencia', 80), method: b.oneOf('method', 'un medio de pago', METHODS),
      lines: b.list('lines', line),
    })
    return c.json(sales.saleDetail(s, id))
  })
  api.post('/sales/:id/void', need('caja.anular'), async (c) => {
    const b = await input(c)
    sales.voidSale(s, { saleId: param(c), userId: me(c), reason: b.text('reason', 'el motivo') })
    return done(c)
  })

  // ---------------------------------------------------------------- Pedidos y clientes
  api.get('/orders', need('pedidos.ver'), (c) => c.json(sales.orders(s)))
  api.post('/orders', need('pedidos.crear'), async (c) => {
    const b = await input(c)
    const id = sales.createOrder(s, {
      sellerId: me(c), customerId: b.id('customerId', 'el cliente'), deliverOn: b.day('deliverOn', 'la fecha de entrega'),
      note: b.optionalText('note'), lines: b.list('lines', line),
    })
    return c.json({ id })
  })
  api.post('/orders/:id/prepare', need('pedidos.preparar'), (c) => {
    sales.prepareOrder(s, { orderId: param(c), userId: me(c) })
    return done(c)
  })
  api.post('/orders/:id/dispatch', need('pedidos.preparar'), (c) => {
    sales.dispatchOrder(s, { orderId: param(c), userId: me(c) })
    return done(c)
  })
  api.post('/orders/:id/reallocate', need('pedidos.preparar'), (c) => {
    sales.reallocateOrder(s, { orderId: param(c), userId: me(c) })
    return done(c)
  })
  api.post('/orders/:id/cancel', need('pedidos.crear'), (c) => {
    sales.cancelOrder(s, { orderId: param(c), userId: me(c), anyOrder: c.get('user').role !== 'vendedor' })
    return done(c)
  })
  api.post('/orders/:id/pay', need('caja.operar'), async (c) => {
    const b = await input(c)
    sales.payOrder(s, { orderId: param(c), userId: me(c), method: b.oneOf('method', 'un medio de pago', METHODS) })
    return done(c)
  })
  api.get('/customers', need('clientes.ver'), (c) => c.json(sales.customers(s)))
  api.post('/customers', need('clientes.editar'), async (c) => {
    const b = await input(c)
    const name = b.text('name', 'el nombre', 120)
    const taxId = b.text('taxId', 'el CUIT', 20)
    const address = b.text('address', 'la dirección', 200)
    const phone = b.optionalText('phone', 40)
    const channel = b.oneOf('channel', 'el tipo de cliente', ['carniceria', 'supermercado', 'gastronomia', 'distribuidor'])
    const sellerId = c.get('user').role === 'vendedor' ? me(c) : null
    const id = s.tx(() => {
      s.audit(me(c), 'Alta de cliente', name)
      return s.run('INSERT INTO customers (name, tax_id, address, phone, channel, seller_id) VALUES (?, ?, ?, ?, ?, ?)', name, taxId, address, phone, channel, sellerId)
    })
    return c.json({ id })
  })

  // ---------------------------------------------------------------- Recepción y producción
  api.get('/receptions', need('planta.ver'), (c) => c.json(plant.receptions(s)))
  api.post('/receptions', need('recepcion.registrar'), async (c) => {
    const b = await input(c)
    return c.json(plant.receive(s, {
      userId: me(c), supplierId: b.id('supplierId', 'el proveedor'), productId: b.id('productId', 'el producto'),
      roomId: b.id('roomId', 'la cámara'), guideNo: b.text('guideNo', 'el número de guía', 40), weightG: b.grams('weightG'),
      tempDc: b.int('tempDc', 'la temperatura', { min: -600, max: 600 }), vehicleOk: b.bool('vehicleOk'), note: b.optionalText('note'),
    }))
  })
  api.get('/batches', need('planta.ver'), (c) => c.json(plant.batches(s)))
  api.post('/batches', need('produccion.registrar'), async (c) => {
    const b = await input(c)
    return c.json(plant.produce(s, {
      userId: me(c), note: b.optionalText('note'),
      inputs: b.list('inputs', (i) => ({ lotId: i.id('lotId', 'el lote de entrada'), qtyG: i.grams() })),
      outputs: b.list('outputs', (o) => ({ productId: o.id('productId', 'el producto'), roomId: o.id('roomId', 'la cámara'), qtyG: o.grams() })),
    }))
  })

  // ---------------------------------------------------------------- Trazabilidad
  api.get('/trace', need('trazabilidad.ver'), (c) => c.json(plant.searchLots(s, c.req.query('q') ?? '')))
  api.get('/trace/:id', need('trazabilidad.ver'), (c) => c.json(plant.trace(s, param(c))))
  api.post('/trace/:id/recall', need('trazabilidad.retirar'), async (c) => {
    const b = await input(c)
    return c.json(plant.recall(s, { lotId: param(c), userId: me(c), reason: b.text('reason', 'el motivo') }))
  })

  // ---------------------------------------------------------------- Temperaturas
  api.get('/rooms/:id/readings', need('temperaturas.ver'), (c) => {
    const hours = Number(c.req.query('hours') ?? 24)
    return c.json(quality.readings(s, param(c), hours > 0 && hours <= 24 * 31 ? hours : 24))
  })
  api.post('/rooms/:id/readings', need('temperaturas.registrar'), async (c) => {
    const b = await input(c)
    return c.json(quality.recordTemperature(s, {
      roomId: param(c), valueDc: b.int('valueDc', 'la temperatura', { min: -600, max: 600 }),
      source: 'manual', userId: me(c), note: b.optionalText('note'),
    }))
  })

  // ---------------------------------------------------------------- POES, HACCP y desvíos
  api.get('/poes', need('poes.ver'), (c) => {
    const day = c.req.query('day') ?? s.today()
    if (!isDay(day)) throw new RuleError('La fecha no es válida.', 400)
    return c.json({ day, today: s.today(), tasks: quality.poesDay(s, day) })
  })
  api.post('/poes/:id', need('poes.registrar'), async (c) => {
    const b = await input(c)
    return c.json({ id: quality.recordPoes(s, { taskId: param(c), userId: me(c), ok: b.bool('ok'), note: b.optionalText('note') }) })
  })
  api.post('/poes/records/:id/verify', need('poes.verificar'), async (c) => {
    const b = await input(c)
    quality.verifyPoes(s, { recordId: param(c), userId: me(c), ok: b.bool('ok'), note: b.optionalText('note') })
    return done(c)
  })
  api.get('/haccp', need('haccp.ver'), (c) => c.json({ pccs: quality.pccs(s), records: quality.pccRecords(s) }))
  api.post('/haccp/:id', need('haccp.registrar'), async (c) => {
    const b = await input(c)
    const correctsId = b.optionalId('correctsId')
    return c.json(quality.recordPcc(s, {
      pccId: param(c), lotId: b.optionalId('lotId') ?? null, value: b.int('value', 'el valor medido', { min: -10_000, max: 100_000 }),
      userId: me(c), note: b.optionalText('note'), ...(correctsId === undefined ? {} : { correctsId }),
    }))
  })
  api.get('/incidents', need('haccp.ver'), (c) => c.json(quality.incidents(s)))
  api.post('/incidents/:id/close', need('desvios.cerrar'), async (c) => {
    const b = await input(c)
    quality.closeIncident(s, {
      incidentId: param(c), userId: me(c), correctiveAction: b.text('correctiveAction', 'la acción correctiva', 1000),
      disposition: b.oneOf('disposition', 'qué hacer con los lotes', ['liberar', 'decomisar']),
    })
    return done(c)
  })

  // ---------------------------------------------------------------- Personal y auditoría
  api.get('/users', need('personal.ver'), (c) => c.json(s.all('SELECT id, name, username, role, sector, active FROM users ORDER BY active DESC, role, name')))
  api.post('/users', need('personal.editar'), ownAccounts, async (c) => {
    const b = await input(c)
    const name = b.text('name', 'el nombre', 120)
    const username = b.text('username', 'el usuario', 60).toLowerCase()
    const password = b.text('password', 'la contraseña', 200)
    const role = b.oneOf('role', 'un rol', ROLE_KEYS)
    const sector = b.text('sector', 'el sector', 60)
    if (password.length < 10) throw new RuleError('La contraseña necesita al menos 10 caracteres.', 400)
    if (s.get('SELECT 1 FROM users WHERE username = ?', username)) throw new RuleError(`El usuario ${username} ya existe.`)
    const id = s.tx(() => {
      s.audit(me(c), 'Alta de usuario', username)
      return s.run('INSERT INTO users (name, username, password_hash, role, sector) VALUES (?, ?, ?, ?, ?)', name, username, hashPassword(password), role, sector)
    })
    return c.json({ id })
  })
  api.post('/users/:id', need('personal.editar'), ownAccounts, async (c) => {
    const b = await input(c)
    const id = param(c)
    if (id === me(c)) throw new RuleError('No podés cambiar tu propio rol ni desactivarte.')
    const user = s.get('SELECT username FROM users WHERE id = ?', id)
    if (!user) throw new RuleError('El usuario no existe.', 404)
    const role = b.oneOf('role', 'un rol', ROLE_KEYS)
    const active = b.bool('active')
    s.tx(() => {
      s.run('UPDATE users SET role = ?, active = ? WHERE id = ?', role, active ? 1 : 0, id)
      if (!active) s.run('DELETE FROM sessions WHERE user_id = ?', id)
      s.audit(me(c), 'Cambio de usuario', `${user.username}: ${ROLES[role]}, ${active ? 'activo' : 'inactivo'}`)
    })
    return done(c)
  })
  api.get('/audit', need('auditoria.ver'), (c) => c.json(s.all(
    'SELECT a.id, a.at, a.action, a.detail, u.name AS user FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200',
  )))

  api.all('*', () => { throw new RuleError('Esa dirección no existe.', 404) })
  app.route('/api', api)
  return { app, broadcast }
}

async function input(c: Context): Promise<Input> {
  return new Input(await c.req.json().catch(() => null))
}

function param(c: Context): number {
  const id = Number(c.req.param('id'))
  if (!Number.isSafeInteger(id) || id < 1) throw new RuleError('Esa dirección no existe.', 404)
  return id
}

function line(item: Input): sales.Line {
  const lotId = item.optionalId('lotId')
  return { productId: item.id('productId', 'el producto'), qtyG: item.grams(), ...(lotId === undefined ? {} : { lotId }) }
}

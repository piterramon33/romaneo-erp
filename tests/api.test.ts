import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, test } from 'node:test'
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../shared/demo.ts'
import { createApp } from '../server/app.ts'
import { Store } from '../server/db.ts'
import { openDemo } from '../server/demo.ts'
import { dashboard } from '../server/domain/dashboard.ts'
import { seed } from '../server/seed.ts'

let s: Store
let app: ReturnType<typeof createApp>['app']
const cookies = new Map<string, string>()

const call = (who: string | null, path: string, body?: unknown) => app.request(`/api${path}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(who ? { cookie: cookies.get(who)! } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const json = async (res: Response | Promise<Response>): Promise<any> => (await res).json()

before(async () => {
  s = new Store(':memory:', () => new Date('2026-03-12T18:30:00Z')) // jueves, 15:30 en Argentina
  seed(s)
  app = createApp(s).app
  for (const { username } of DEMO_ACCOUNTS) {
    const res = await call(null, '/login', { username, password: DEMO_PASSWORD })
    assert.equal(res.status, 200)
    cookies.set(username, res.headers.get('set-cookie')!.split(';')[0]!)
  }
})

test('la demostración carga 40 personas y una historia creíble', () => {
  const n = (sql: string) => s.get<{ n: number }>(sql)!.n
  assert.equal(n('SELECT COUNT(*) AS n FROM users'), 40)
  assert.ok(n('SELECT COUNT(*) AS n FROM sales') > 300)
  assert.ok(n("SELECT COUNT(*) AS n FROM orders WHERE status = 'despachado'") > 20)
  assert.ok(n("SELECT COUNT(*) AS n FROM orders WHERE status IN ('confirmado','preparado')") > 0)
  assert.equal(n('SELECT COUNT(*) AS n FROM lot_room_stock WHERE qty_g < 0'), 0)
  const board = dashboard(s)
  assert.ok(board.incidents.length >= 1)
  assert.ok(board.days.at(-1)!.counter_cents > 0)
})

test('ningún lote tiene reservado más de lo que hay', () => {
  assert.deepEqual(s.all(
    `SELECT r.lot_id FROM lot_reserved r
     WHERE r.qty_g > (SELECT COALESCE(SUM(qty_g), 0) FROM stock_movements m WHERE m.lot_id = r.lot_id)`,
  ), [])
})

test('sin sesión no se ve nada', async () => {
  assert.equal((await call(null, '/dashboard')).status, 401)
  assert.equal((await call(null, '/login', { username: 'caja', password: 'incorrecta' })).status, 401)
})

test('cada rol entra solo a lo suyo', async () => {
  assert.equal((await call('caja', '/shift')).status, 200)
  assert.equal((await call('ventas', '/shift')).status, 403)
  assert.equal((await call('caja', '/trace?q=R')).status, 403)
  assert.equal((await call('produccion', '/incidents/1/close', { correctiveAction: 'x', disposition: 'liberar' })).status, 403)
  assert.equal((await call('supervision', '/users/9', { role: 'admin', active: true })).status, 403)
  for (const path of ['/dashboard', '/rooms', '/stock/products', '/stock/lots', '/stock/movements', '/orders', '/customers', '/receptions',
    '/batches', '/trace?q=P', '/trace/1', '/rooms/1/readings', '/poes', '/haccp', '/incidents', '/users', '/audit', '/sales', '/suppliers']) {
    assert.equal((await call('admin', path)).status, 200, path)
  }
})

test('el vendedor ve bajar el stock que vendió la caja', async () => {
  const asado = async (who: string) => (await json(call(who, '/stock/products'))).find((p: any) => p.code === '101')
  const start = await asado('ventas')
  assert.equal((await call('caja', '/shift/open', { register: 'Caja 1', openingCents: 0 })).status, 200)
  const res = await call('caja', '/sales', { clientRef: 'api-1', method: 'debito', lines: [{ productId: start.id, qtyG: 1_500 }] })
  assert.equal(res.status, 200)
  const sale = await json(res)
  assert.ok(sale.items[0].lots[0].code)
  assert.equal((await asado('ventas')).available_g, start.available_g - 1_500)

  // Y desde el ticket se llega al proveedor.
  const lots = await json(call('calidad', `/trace?q=${encodeURIComponent(`ticket ${sale.id}`)}`))
  assert.ok((await json(call('calidad', `/trace/${lots[0].id}`))).receptions[0].supplier)
})

test('dos cajas que cobran a la vez no venden los mismos kilos', async () => {
  assert.equal((await call('supervision', '/shift/open', { register: 'Caja 4', openingCents: 0 })).status, 200)
  const product = (await json(call('caja', '/stock/products'))).find((p: any) => p.available_g > 0 && p.kind !== 'materia_prima')
  const qtyG = Math.ceil(product.available_g * 0.6)
  const results = await Promise.all(['caja', 'supervision'].map((who) =>
    call(who, '/sales', { clientRef: `carrera-${who}`, method: 'debito', lines: [{ productId: product.id, qtyG }] })))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  assert.match((await json(results.find((r) => r.status === 409)!)).error, /No alcanza el stock/)
  const left = (await json(call('caja', '/stock/products'))).find((p: any) => p.id === product.id)
  assert.equal(left.available_g, product.available_g - qtyG)
})

test('se rechazan datos mal formados sin romper el servidor', async () => {
  const sale = { clientRef: 'z', method: 'efectivo' }
  for (const body of [{}, [], { ...sale, lines: 'no' }, { ...sale, lines: [] }, { ...sale, lines: [{ productId: 4, qtyG: -5 }] }, { ...sale, lines: [{ productId: 4, qtyG: 1.5 }] }]) {
    assert.equal((await call('caja', '/sales', body)).status, 400, JSON.stringify(body))
  }
  const plain = await app.request('/api/logout', { method: 'POST', headers: { cookie: cookies.get('caja')!, 'content-type': 'text/plain' }, body: '{}' })
  assert.equal(plain.status, 400)
  assert.equal((await call('admin', '/trace/99999')).status, 404)
  assert.equal((await call('admin', '/nada')).status, 404)
})

test('desactivar a una persona corta su sesión', async () => {
  const user = s.get<{ id: number }>("SELECT id FROM users WHERE username = 'produccion'")!
  assert.equal((await call('produccion', '/dashboard')).status, 200)
  assert.equal((await call('admin', `/users/${user.id}`, { role: 'produccion', active: false })).status, 200)
  assert.equal((await call('produccion', '/dashboard')).status, 401)
})

test('la demo pública resiste apagados y varias copias, protege las cuentas y se reinicia', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'romaneo-'))
  let now = new Date('2026-03-12T18:30:00Z')
  const stores: Store[] = []
  const launch = () => {
    const { store, demo } = openDemo(dir, () => now)
    stores.push(store)
    const copy = createApp(store, demo).app
    return {
      store,
      send: (path: string, body?: unknown, cookie = '') => copy.request(`/api${path}`, {
        method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    }
  }
  try {
    const [a, b] = [launch(), launch()]
    for (let i = 0; i < 9; i++) await a.send('/login', { username: 'admin', password: 'mal' })
    const login = await a.send('/login', { username: 'admin', password: DEMO_PASSWORD })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    assert.equal((await a.send('/users/9', { role: 'admin', active: false }, cookie)).status, 403)
    assert.equal((await a.send('/users', { name: 'x' }, cookie)).status, 403)
    assert.equal((await a.send('/login', { username: 'x'.repeat(200_000), password: 'x' })).status, 400)
    assert.deepEqual(await json(a.send('/demo')), { resetsAt: '2026-03-12T20:00:00.000Z' })

    // La otra copia reconoce la sesión, ve los mismos datos y se entera del cambio.
    const seen = b.store.outsideVersion()
    assert.equal((await a.send('/customers', { name: 'Texto de un visitante', taxId: '1', address: 'x', channel: 'carniceria' }, cookie)).status, 200)
    assert.notEqual(b.store.outsideVersion(), seen)
    const other = await b.send('/customers', undefined, cookie)
    assert.equal(other.headers.get('cache-control'), 'no-store')
    assert.match(await other.text(), /Texto de un visitante/)

    // Una copia recién encendida sigue donde se dejó.
    const c = launch()
    assert.match(await (await c.send('/customers', undefined, cookie)).text(), /Texto de un visitante/)

    // Al empezar otro tramo los datos vuelven a cero en todas, sin cerrar la sesión.
    now = new Date('2026-03-12T20:00:01Z')
    for (const copy of [a, b, c, launch()]) {
      const after = await copy.send('/customers', undefined, cookie)
      assert.equal(after.status, 200)
      assert.doesNotMatch(await after.text(), /Texto de un visitante/)
    }
  } finally {
    for (const store of stores) store.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

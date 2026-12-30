import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'
import { Store } from './db.ts'
import { openDemo } from './demo.ts'
import { seed } from './seed.ts'
import { startSensors } from './sensors.ts'

// Las rutas son relativas al proyecto, sin importar desde dónde lo arranque el hosting.
process.chdir(fileURLToPath(new URL('..', import.meta.url)))

const isDemo = process.env.DEMO === '1'
const port = Number(process.env.PORT ?? 3000)
const hostname = process.env.HOST ?? '127.0.0.1'
const file = process.env.DB_FILE ?? 'data/romaneo.db'

// La demo se guarda fuera del proyecto, para que una publicación nueva no la borre.
const opened = isDemo ? openDemo(process.env.DEMO_DIR ?? join(homedir(), '.romaneo-demo')) : null
if (!isDemo && !process.env.DB_FILE) mkdirSync('data', { recursive: true })
const store = opened?.store ?? new Store(file)
if (!store.get('SELECT 1 FROM users')) {
  console.log('Cargando dos semanas de datos de demostración...')
  seed(store)
}

const { app, broadcast } = createApp(store, opened?.demo)

// Avisa también de lo que escribió otra copia de la app sobre la misma base.
let seen = store.outsideVersion()
setInterval(() => {
  const restarted = opened?.demo.sync() ?? false
  const version = store.outsideVersion()
  if (restarted || version !== seen) broadcast()
  seen = version
}, 1000)
if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }))
if (process.env.SENSORS !== 'off') startSensors(store, broadcast)

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`Romaneo listo en http://${hostname === '127.0.0.1' ? 'localhost' : hostname}:${port}`)
})

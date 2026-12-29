import { existsSync, mkdirSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'
import { Store } from './db.ts'
import { seed } from './seed.ts'
import { startSensors } from './sensors.ts'

const port = Number(process.env.PORT ?? 3000)
const hostname = process.env.HOST ?? '127.0.0.1'
const file = process.env.DB_FILE ?? 'data/romaneo.db'

if (!process.env.DB_FILE) mkdirSync('data', { recursive: true })
const store = new Store(file)
if (!store.get('SELECT 1 FROM users')) {
  console.log('Cargando dos semanas de datos de demostración...')
  seed(store)
}

const { app, broadcast } = createApp(store)
if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }))
if (process.env.SENSORS !== 'off') startSensors(store, broadcast)

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`Romaneo listo en http://${hostname === '127.0.0.1' ? 'localhost' : hostname}:${port}`)
})

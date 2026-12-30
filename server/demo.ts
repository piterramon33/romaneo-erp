// Modo demo público (DEMO=1): los datos vuelven a empezar cada dos horas.
//
// El hosting apaga la app cuando nadie la usa y a veces corre varias copias a la vez. Por eso cada
// tramo de dos horas tiene su archivo: todas las copias abren el mismo y un reinicio no pierde nada.
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Store } from './db.ts'
import { seed } from './seed.ts'

const PERIOD_MS = 2 * 3600_000

export interface Demo {
  readonly resetsAt: string
  /** Pasa a los datos del tramo actual si ya empezó otro. Devuelve si hubo cambio. */
  sync(): boolean
}

export function openDemo(dir: string, now: () => Date = () => new Date()): { store: Store; demo: Demo } {
  mkdirSync(dir, { recursive: true })
  const current = () => Math.floor(now().getTime() / PERIOD_MS)
  let period = current()
  const store = new Store(prepare(dir, period, now), now)
  return {
    store,
    demo: {
      get resetsAt() { return new Date((period + 1) * PERIOD_MS).toISOString() },
      sync() {
        if (current() === period) return false
        period = current()
        store.switchTo(new Store(prepare(dir, period, now), now))
        return true
      },
    },
  }
}

const fileFor = (dir: string, period: number) => join(dir, `demo-${period}.db`)

/** Deja listo el archivo del tramo. Si dos copias lo arman a la vez, vale el primero y el otro se descarta. */
function prepare(dir: string, period: number, now: () => Date): string {
  const file = fileFor(dir, period)
  if (existsSync(file)) return file

  const fresh = new Store(':memory:', now)
  seed(fresh)
  const previous = fileFor(dir, period - 1)
  if (existsSync(previous)) {
    // Quien estaba usando la demo sigue ingresado: las cuentas son siempre las mismas.
    const old = new Store(previous, now)
    fresh.copySessions(old)
    old.db.close()
  }
  const draft = `${file}.${randomUUID()}`
  fresh.db.prepare('VACUUM INTO ?').run(draft)
  fresh.db.close()
  try {
    linkSync(draft, file) // Falla si el archivo ya existe, y eso es justo lo que se busca.
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  } finally {
    rmSync(draft, { force: true })
  }
  removeOld(dir, period)
  return file
}

function removeOld(dir: string, period: number): void {
  for (const name of readdirSync(dir)) {
    const match = /^demo-(\d+)\.db/.exec(name)
    if (!match || Number(match[1]) >= period - 1) continue
    try {
      rmSync(join(dir, name), { force: true })
    } catch {
      // En Windows no se puede borrar un archivo abierto por otra copia: queda para la próxima vez.
    }
  }
}

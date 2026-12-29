// Modo demo público (DEMO=1): la base vive en memoria y vuelve a empezar cada dos horas.
import { Store } from './db.ts'
import { seed } from './seed.ts'

export const RESET_MS = 2 * 3600_000

export interface Demo { resetsAt: string }

/** Cambia los datos por una carga nueva. Las sesiones siguen, porque las cuentas son siempre las mismas. */
export function resetDemo(store: Store): void {
  const fresh = new Store(':memory:', store.now)
  seed(fresh)
  store.replaceWith(fresh)
}

export function startDemo(store: Store, onReset: () => void): Demo {
  const next = () => new Date(Date.now() + RESET_MS).toISOString()
  const demo: Demo = { resetsAt: next() }
  setInterval(() => {
    resetDemo(store)
    demo.resetsAt = next()
    onReset()
  }, RESET_MS)
  return demo
}

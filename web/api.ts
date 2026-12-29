import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError('No hay conexión con el servidor. Revisá la red y probá de nuevo.', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') onSessionLost()
    throw new ApiError(data.error ?? 'El servidor no pudo responder.', res.status)
  }
  return data as T
}

export const get = <T,>(path: string) => request<T>(path)
export const post = <T = unknown>(path: string, body: unknown = {}) => request<T>(path, body)

let onSessionLost = () => {}
export const setSessionLostHandler = (handler: () => void) => { onSessionLost = handler }

// ---------------------------------------------------------------- Datos en vivo
// El servidor avisa cuando algo cambia y cada pantalla vuelve a pedir lo que muestra.

let version = 0
const subscribers = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined

export function refresh(): void {
  clearTimeout(timer)
  timer = setTimeout(() => {
    version++
    for (const notify of subscribers) notify()
  }, 80)
}

const useVersion = () => useSyncExternalStore(
  (notify) => { subscribers.add(notify); return () => subscribers.delete(notify) },
  () => version,
)

export function connectLive(): () => void {
  const source = new EventSource('/api/events')
  let dropped = false
  source.addEventListener('cambio', refresh)
  source.addEventListener('error', () => { dropped = true })
  // Al reconectar se refresca todo: pudo haber cambios mientras no había conexión.
  source.addEventListener('open', () => { if (dropped) refresh(); dropped = false })
  return () => source.close()
}

export interface Loaded<T> { data: T | undefined; error: string | undefined }

/** Pide datos y los mantiene al día. Mientras actualiza, conserva lo que ya estaba en pantalla. */
export function useApi<T>(path: string | null): Loaded<T> {
  const current = useVersion()
  const [state, setState] = useState<Loaded<T> & { path: string | null }>({ data: undefined, error: undefined, path })
  useEffect(() => {
    if (path === null) return
    let live = true
    get<T>(path).then(
      (data) => { if (live) setState({ data, error: undefined, path }) },
      (error: Error) => { if (live) setState((old) => ({ data: old.path === path ? old.data : undefined, error: error.message, path })) },
    )
    return () => { live = false }
  }, [path, current])
  return state.path === path ? state : { data: undefined, error: undefined }
}

/** Envía una acción y expone si está en curso y qué falló. Evita el doble clic. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await action()
      refresh()
      return result
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo completar la acción.')
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { run, busy, error, setError }
}

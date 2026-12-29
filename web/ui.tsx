import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { can, type Permission } from '../shared/permissions.ts'
import type { Loaded } from './api.ts'
import { label, parseDecimal, parseMoney, kg, money, temp } from './format.ts'
import type { LotStatus, User } from './types.ts'

// ---------------------------------------------------------------- Sesión y rutas

export const UserContext = createContext<User | null>(null)
export function useUser(): User {
  const user = useContext(UserContext)
  if (!user) throw new Error('Falta la sesión')
  return user
}
export const useCan = () => {
  const { role } = useUser()
  return (permission: Permission) => can(role, permission)
}

export function useRoute(): [section: string, param: string] {
  const hash = useSyncExternalStore(
    (notify) => { addEventListener('hashchange', notify); return () => removeEventListener('hashchange', notify) },
    () => location.hash,
  )
  const [section = '', param = ''] = hash.replace(/^#\/?/, '').split('/')
  return [section, decodeURIComponent(param)]
}

// ---------------------------------------------------------------- Sello de lote

/** El código de lote como sello de inspección. Lleva a su historia; en rojo y con el estado escrito si no está liberado. */
export function Stamp({ id, code, status = 'liberado', large = false }: { id?: number; code: string; status?: LotStatus; large?: boolean }) {
  const allowed = useCan()('trazabilidad.ver')
  const className = `stamp stamp-${status}${large ? ' stamp-large' : ''}`
  const content = <><span className="stamp-code">{code}</span>{status !== 'liberado' && <span className="stamp-status">{label(status)}</span>}</>
  return id !== undefined && allowed && !large
    ? <a className={className} href={`#/trazabilidad/${id}`} title={`Ver la historia del lote ${code}`}>{content}</a>
    : <span className={className}>{content}</span>
}

// ---------------------------------------------------------------- Estructura

export function Page({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} | Romaneo` }, [title])
  return (
    <>
      <header className="page-head">
        <div><h1>{title}</h1>{lead && <p>{lead}</p>}</div>
        {actions && <div className="actions">{actions}</div>}
      </header>
      {children}
    </>
  )
}

export function Panel({ title, aside, children, className = '' }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {title && <div className="panel-head"><h2>{title}</h2>{aside && <div className="panel-aside">{aside}</div>}</div>}
      {children}
    </section>
  )
}

export function Tabs<T extends string>({ value, onChange, options, label: name }: { value: T; onChange: (value: T) => void; options: [T, string][]; label: string }) {
  return (
    <div className="tabs" role="group" aria-label={name}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  )
}

export function Load<T>({ from, children }: { from: Loaded<T>; children: (data: T) => ReactNode }) {
  if (from.data !== undefined) return <>{from.error && <Problem>{from.error}</Problem>}{children(from.data)}</>
  if (from.error) return <Problem>{from.error}</Problem>
  return <p className="loading" role="status">Cargando…</p>
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>
export const Problem = ({ children }: { children: ReactNode }) => <p className="problem" role="alert">{children}</p>
export const Table = ({ children }: { children: ReactNode }) => <div className="table-wrap"><table>{children}</table></div>

export type Tone = 'good' | 'warn' | 'bad' | 'plain'
export const Tag = ({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) => <span className={`tag tag-${tone}`}>{children}</span>

export function Button({ kind = 'plain', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'plain' | 'danger' | 'quiet' }) {
  return <button type="button" {...props} className={`button button-${kind} ${className}`} />
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
    // showModal() enfoca el primer botón ("Cerrar"): el foco tiene que ir al primer campo o a la acción principal.
    const target = dialog.querySelector<HTMLElement>('[data-focus]')
      ?? dialog.querySelector<HTMLElement>('input:not([type=radio], [type=checkbox]), select, textarea')
      ?? dialog.querySelector<HTMLElement>('.button-primary')
    target?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <div className="dialog-head"><h2 id={id}>{title}</h2><Button kind="quiet" onClick={onClose}>Cerrar</Button></div>
      {children}
    </dialog>
  )
}

// ---------------------------------------------------------------- Campos

export function Field({ label: text, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="field-label">{text}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>
}

const UNITS = {
  kg: { parse: (t: string) => parseDecimal(t, 1000), show: kg, example: '12,5' },
  temp: { parse: (t: string) => parseDecimal(t, 10), show: temp, example: '3,5' },
  money: { parse: parseMoney, show: money, example: '50.000' },
}

/** Número escrito a mano. Muestra cómo se interpretó, para que "1.500" no pase por otra cosa. */
export function NumberField({ label: text, unit, value, onChange, autoFocus, hint }: {
  label: string; unit: keyof typeof UNITS; value: string; onChange: (value: string) => void; autoFocus?: boolean; hint?: ReactNode
}) {
  const { parse, show, example } = UNITS[unit]
  const parsed = parse(value)
  return (
    <label className="field">
      <span className="field-label">{text}</span>
      <input inputMode={unit === 'temp' ? 'text' : 'decimal'} value={value} placeholder={example} autoFocus={autoFocus} data-focus={autoFocus || undefined} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
      <span className={`field-hint${value.trim() !== '' && parsed === null ? ' field-bad' : ''}`}>
        {value.trim() === '' ? hint ?? ' ' : parsed === null ? `Escribilo como ${example}` : `Se registra ${show(parsed)}`}
      </span>
    </label>
  )
}

/** Confirma una acción que necesita una explicación escrita. */
export function ReasonDialog({ title, explain, field, action, kind = 'danger', onClose, onSubmit, busy, error }: {
  title: string; explain: ReactNode; field: string; action: string; kind?: 'primary' | 'danger'
  onClose: () => void; onSubmit: (reason: string) => void; busy: boolean; error?: string | undefined
}) {
  const [reason, setReason] = useState('')
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(reason) }}>
        <p>{explain}</p>
        <Field label={field}><textarea rows={3} required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error && <Problem>{error}</Problem>}
        <div className="form-actions"><Button type="submit" kind={kind} disabled={busy || reason.trim() === ''}>{action}</Button></div>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Avisos

let message: { text: string; id: number } | null = null
const listeners = new Set<() => void>()
const emit = () => { for (const l of listeners) l() }

export function toast(text: string): void {
  const id = Date.now()
  message = { text, id }
  emit()
  setTimeout(() => { if (message?.id === id) { message = null; emit() } }, 4500)
}

export function Toaster() {
  const current = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => message)
  return <div className="toaster" role="status" aria-live="polite">{current && <div className="toast" key={current.id}>{current.text}</div>}</div>
}

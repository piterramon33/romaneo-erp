import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import './styles.css'
import { can, ROLES, type Permission } from '../shared/permissions.ts'
import { time } from './format.ts'
import { connectLive, get, post, setSessionLostHandler, useApi } from './api.ts'
import { Cashier } from './screens/cashier.tsx'
import { DashboardScreen } from './screens/dashboard.tsx'
import { Haccp, Incidents } from './screens/haccp.tsx'
import { Login } from './screens/login.tsx'
import { Customers, Orders } from './screens/orders.tsx'
import { Production, Receptions } from './screens/plant.tsx'
import { Poes } from './screens/poes.tsx'
import { Audit, Staff } from './screens/staff.tsx'
import { StockScreen } from './screens/stock.tsx'
import { Temperatures } from './screens/temperatures.tsx'
import { TraceScreen } from './screens/trace.tsx'
import type { Incident, User } from './types.ts'
import { Button, Problem, Toaster, useCan, useRoute, UserContext, useUser } from './ui.tsx'

interface Section { path: string; name: string; permission: Permission; screen: () => React.JSX.Element }

const GROUPS: { name: string; sections: Section[] }[] = [
  { name: 'Ventas', sections: [
    { path: 'caja', name: 'Caja', permission: 'caja.operar', screen: Cashier },
    { path: 'pedidos', name: 'Pedidos', permission: 'pedidos.ver', screen: Orders },
    { path: 'clientes', name: 'Clientes', permission: 'clientes.ver', screen: Customers },
  ] },
  { name: 'Planta', sections: [
    { path: 'stock', name: 'Stock', permission: 'stock.ver', screen: StockScreen },
    { path: 'recepcion', name: 'Recepción', permission: 'planta.ver', screen: Receptions },
    { path: 'produccion', name: 'Producción', permission: 'planta.ver', screen: Production },
  ] },
  { name: 'Inocuidad', sections: [
    { path: 'trazabilidad', name: 'Trazabilidad', permission: 'trazabilidad.ver', screen: TraceScreen },
    { path: 'temperaturas', name: 'Temperaturas', permission: 'temperaturas.ver', screen: Temperatures },
    { path: 'poes', name: 'POES', permission: 'poes.ver', screen: Poes },
    { path: 'haccp', name: 'HACCP', permission: 'haccp.ver', screen: Haccp },
    { path: 'desvios', name: 'Desvíos', permission: 'haccp.ver', screen: Incidents },
  ] },
  { name: 'Gestión', sections: [
    { path: 'personal', name: 'Personal', permission: 'personal.ver', screen: Staff },
    { path: 'auditoria', name: 'Auditoría', permission: 'auditoria.ver', screen: Audit },
  ] },
]
const HOME: Section = { path: '', name: 'Tablero', permission: 'tablero.ver', screen: DashboardScreen }
const ALL = [HOME, ...GROUPS.flatMap((g) => g.sections)]

function Shell({ onLogout }: { onLogout: () => void }) {
  const user = useUser()
  const allowed = useCan()
  const [path, param] = useRoute()
  const [open, setOpen] = useState(false)
  const section = ALL.find((s) => s.path === path)
  const demo = useApi<{ resetsAt: string } | null>('/demo').data
  const incidents = useApi<Incident[]>(allowed('haccp.ver') ? '/incidents' : null)
  const pending = incidents.data?.filter((i) => !i.closed_at).length ?? 0
  useEffect(() => connectLive(), [])
  useEffect(() => { setOpen(false); scrollTo(0, 0) }, [path, param])

  const link = (s: Section) => (
    <a key={s.path} href={`#/${s.path}`} aria-current={s.path === path ? 'page' : undefined}>
      {s.name}
      {s.path === 'desvios' && pending > 0 && <span className="count" aria-label={`${pending} abiertos`}>{pending}</span>}
    </a>
  )
  return (
    <div className="shell">
      <div className={`side${open ? ' open' : ''}`}>
        <div className="side-top">
          <a className="brand" href="#/"><Mark /><span><strong>Romaneo</strong><small>Frigorífico Las Acacias</small></span></a>
          <Button className="menu-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>Menú</Button>
        </div>
        <nav className="nav" aria-label="Secciones">
          {link(HOME)}
          {GROUPS.map((group) => {
            const visible = group.sections.filter((s) => allowed(s.permission))
            return visible.length > 0 && <div key={group.name}><h2>{group.name}</h2>{visible.map(link)}</div>
          })}
        </nav>
        <div className="who"><strong>{user.name}</strong><span>{ROLES[user.role]}</span><br /><Button onClick={onLogout}>Salir</Button></div>
      </div>
      <main className="main">
        {demo && <p className="demo-note">Demo pública: compartís los datos con otros visitantes y vuelven a empezar a las {time(demo.resetsAt)} (hora argentina).</p>}
        {!section ? <Problem>Esa sección no existe. Elegí una del menú.</Problem>
          : !can(user.role, section.permission) ? <Problem>Tu rol no tiene acceso a {section.name}.</Problem>
          : <section.screen key={section.path} />}
      </main>
    </div>
  )
}

const Mark = () => (
  <svg width="42" height="30" viewBox="0 0 42 30" aria-hidden="true">
    <ellipse cx="21" cy="15" rx="20" ry="14" fill="var(--ink)" />
    <ellipse cx="21" cy="15" rx="16.5" ry="10.5" fill="none" stroke="#fff" strokeWidth="1.5" />
    <path d="M15 20V10h6.5a3.2 3.2 0 0 1 0 6.4H15m6 0 5 3.6" fill="none" stroke="#fff" strokeWidth="2.4" />
  </svg>
)

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  useEffect(() => {
    setSessionLostHandler(() => setUser(null))
    get<User | null>('/me').then(setUser, () => setUser(null))
  }, [])
  if (user === undefined) return <p className="loading">Cargando…</p>
  if (user === null) return <Login onLogin={(u) => { location.hash = '#/'; setUser(u) }} />
  const logout = () => { post('/logout').catch(() => {}).finally(() => setUser(null)) }
  return <UserContext value={user}><Shell key={user.id} onLogout={logout} /><Toaster /></UserContext>
}

createRoot(document.getElementById('root')!).render(<App />)

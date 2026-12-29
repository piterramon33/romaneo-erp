import { useState } from 'react'
import { ROLES, type Role } from '../../shared/permissions.ts'
import { post, useAction, useApi } from '../api.ts'
import { dateTime } from '../format.ts'
import type { AuditEntry, StaffUser } from '../types.ts'
import { Button, Dialog, Field, Load, Page, Panel, Problem, Table, Tag, toast, useCan, useUser } from '../ui.tsx'

const ROLE_OPTIONS = Object.entries(ROLES) as [Role, string][]

export function Staff() {
  const from = useApi<StaffUser[]>('/users')
  const [role, setRole] = useState<Role | ''>('')
  const [editing, setEditing] = useState<StaffUser | 'nuevo' | null>(null)
  const demo = useApi<object | null>('/demo').data
  const canEdit = useCan()('personal.editar') && demo === null
  const me = useUser()
  return (
    <Page title="Personal" lead="El rol decide qué secciones ve cada persona y qué puede registrar." actions={canEdit && <Button kind="primary" onClick={() => setEditing('nuevo')}>Agregar persona</Button>}>
      <Load from={from}>{(all) => (
        <Panel title={`${all.filter((u) => u.active).length} personas activas`} aside={
          <select aria-label="Filtrar por rol" value={role} onChange={(e) => setRole(e.target.value as Role | '')}><option value="">Todos los roles</option>{ROLE_OPTIONS.map(([key, name]) => <option key={key} value={key}>{name}, {all.filter((u) => u.role === key && u.active).length}</option>)}</select>
        }>
          <Table>
            <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Sector</th><th>Estado</th>{canEdit && <th />}</tr></thead>
            <tbody>{all.filter((u) => role === '' || u.role === role).map((u) => (
              <tr key={u.id}><td><strong>{u.name}</strong></td><td>{u.username}</td><td>{ROLES[u.role]}</td><td>{u.sector}</td><td><Tag tone={u.active ? 'good' : 'plain'}>{u.active ? 'Activo' : 'Inactivo'}</Tag></td>
                {canEdit && <td className="num">{u.id !== me.id && <Button kind="quiet" onClick={() => setEditing(u)}>Editar</Button>}</td>}</tr>
            ))}</tbody>
          </Table>
        </Panel>
      )}</Load>
      {editing === 'nuevo' && <NewUser onClose={() => setEditing(null)} />}
      {editing !== null && editing !== 'nuevo' && <EditUser user={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function EditUser({ user, onClose }: { user: StaffUser; onClose: () => void }) {
  const [role, setRole] = useState(user.role)
  const [active, setActive] = useState(user.active === 1)
  const { run, busy, error } = useAction()
  return (
    <Dialog title={user.name} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => post(`/users/${user.id}`, { role, active }))) { toast(`${user.name} actualizado`); onClose() } }}>
        <Field label="Rol"><select value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLE_OPTIONS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        <label className="choice"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><span>Puede ingresar al sistema<br /><span className="muted">Al desactivarla se cierra su sesión. Sus registros quedan.</span></span></label>
        {error && <Problem>{error}</Problem>}
        <div className="form-actions"><Button type="submit" kind="primary" disabled={busy}>Guardar cambios</Button></div>
      </form>
    </Dialog>
  )
}

function NewUser({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: '', username: '', password: '', role: 'produccion', sector: '' })
  const { run, busy, error } = useAction()
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  return (
    <Dialog title="Agregar persona" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => post('/users', form))) { toast(`${form.name} ya puede ingresar`); onClose() } }}>
        <div className="form-grid">
          <Field label="Nombre y apellido"><input required autoFocus value={form.name} onChange={set('name')} /></Field>
          <Field label="Sector"><input required value={form.sector} onChange={set('sector')} /></Field>
          <Field label="Usuario"><input required autoComplete="off" value={form.username} onChange={set('username')} /></Field>
          <Field label="Contraseña" hint="Al menos 10 caracteres"><input required type="password" autoComplete="new-password" minLength={10} value={form.password} onChange={set('password')} /></Field>
          <Field label="Rol"><select value={form.role} onChange={set('role')}>{ROLE_OPTIONS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        </div>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy}>Agregar persona</Button>
      </form>
    </Dialog>
  )
}

export function Audit() {
  const from = useApi<AuditEntry[]>('/audit')
  const [query, setQuery] = useState('')
  const text = query.toLowerCase()
  return (
    <Page title="Auditoría" lead="Quién hizo qué y cuándo. La base de datos rechaza cualquier intento de editar o borrar estas líneas.">
      <p style={{ marginBottom: '.9rem' }}><input className="search" aria-label="Filtrar" placeholder="Filtrar por persona, acción o detalle" value={query} onChange={(e) => setQuery(e.target.value)} /></p>
      <Panel title="Últimas 200 acciones">
        <Load from={from}>{(rows) => (
          <Table>
            <thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Detalle</th></tr></thead>
            <tbody>{rows.filter((r) => `${r.user} ${r.action} ${r.detail}`.toLowerCase().includes(text)).map((r) => <tr key={r.id}><td className="nowrap">{dateTime(r.at)}</td><td>{r.user ?? 'Sistema'}</td><td>{r.action}</td><td>{r.detail}</td></tr>)}</tbody>
          </Table>
        )}</Load>
      </Panel>
    </Page>
  )
}

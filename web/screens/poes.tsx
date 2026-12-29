import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { dayLong, time, today } from '../format.ts'
import type { PoesTask } from '../types.ts'
import { Button, Load, Page, Panel, Problem, ReasonDialog, Tag, toast, useCan, useUser } from '../ui.tsx'

interface Day { day: string; today: string; tasks: PoesTask[] }

const PHASES = [
  ['preoperacional', 'Antes de empezar', 'Se controla antes de arrancar la producción'],
  ['operacional', 'Durante el turno', 'Se hace sin frenar la producción'],
] as const

export function Poes() {
  const [chosen, setChosen] = useState(today())
  const from = useApi<Day>(`/poes?day=${chosen}`)
  return (
    <Page title="POES" lead="Procedimientos operativos estandarizados de saneamiento. Quien limpia lo registra, y otra persona de Calidad lo verifica."
      actions={<label className="actions">Día <input type="date" style={{ width: 'auto' }} max={today()} value={chosen} onChange={(e) => { if (e.target.value) setChosen(e.target.value) }} /></label>}>
      <Load from={from}>{(d) => (
        <>
          {d.day !== d.today && <p className="warning">Estás viendo el {dayLong(d.day)}. Los registros de días anteriores no se modifican.</p>}
          {PHASES.map(([phase, title, hint]) => {
            const tasks = d.tasks.filter((t) => t.phase === phase)
            const done = tasks.filter((t) => t.ok === 1 && t.check_ok !== 0).length
            return <Panel key={phase} title={title} aside={`${hint}. ${done} de ${tasks.length} hechas`}><ul className="checks">{tasks.map((t) => <Task key={t.id} task={t} editable={d.day === d.today} />)}</ul></Panel>
          })}
        </>
      )}</Load>
    </Page>
  )
}

function Task({ task, editable }: { task: PoesTask; editable: boolean }) {
  const allowed = useCan()
  const user = useUser()
  const { run, busy, error, setError } = useAction()
  const [asking, setAsking] = useState<'fallo' | 'rechazo' | null>(null)
  const failed = task.ok === 0 || task.check_ok === 0
  const waiting = task.record_id !== null && task.ok === 1 && task.check_ok === null
  const canRecord = editable && allowed('poes.registrar') && (task.record_id === null || failed)
  const canVerify = editable && waiting && allowed('poes.verificar') && task.done_by_id !== user.id
  const state = failed ? 'failed' : task.check_ok === 1 ? 'verified' : waiting ? 'done' : ''
  const record = async (ok: boolean, note = '') => { if (await run(() => post(`/poes/${task.id}`, { ok, note }))) { toast(ok ? 'Limpieza registrada' : 'No conforme registrado: hay que repetirla'); setAsking(null) } }
  const verify = async (ok: boolean, note = '') => { if (await run(() => post(`/poes/records/${task.record_id}/verify`, { ok, note }))) { toast(ok ? 'Limpieza verificada' : 'Limpieza rechazada: se abrió un desvío'); setAsking(null) } }
  return (
    <li className={`check ${state}`}>
      <div>
        <h3>{task.name} <span className="muted" style={{ fontWeight: 450 }}>en {task.sector}</span></h3>
        {task.done_at && (
          <p className="muted">
            {task.ok ? 'Hecha' : 'No conforme'} por {task.done_by} a las {time(task.done_at)}.
            {task.check_at && ` ${task.check_ok ? 'Verificó' : 'Rechazó'} ${task.check_by} a las ${time(task.check_at)}.`}
            {(task.check_note || task.note) && ` ${task.check_note || task.note}`}
          </p>
        )}
        <details><summary>Cómo se hace</summary><p>{task.procedure}</p><p className="muted">Producto: {task.chemical}.</p></details>
        {error && !asking && <Problem>{error}</Problem>}
      </div>
      <div className="row-actions">
        {!canRecord && !canVerify && (failed ? <Tag tone="bad">Para repetir</Tag> : task.check_ok === 1 ? <Tag tone="good">Verificada</Tag> : waiting ? <Tag tone="warn">Espera a Calidad</Tag> : <Tag>Sin hacer</Tag>)}
        {canRecord && <>
          {failed && <Tag tone="bad">Para repetir</Tag>}
          <Button kind="primary" disabled={busy} onClick={() => record(true)}>Conforme</Button>
          <Button disabled={busy} onClick={() => { setError(undefined); setAsking('fallo') }}>No conforme</Button>
        </>}
        {canVerify && <>
          <Button kind="primary" disabled={busy} onClick={() => verify(true)}>Verificar</Button>
          <Button disabled={busy} onClick={() => { setError(undefined); setAsking('rechazo') }}>Rechazar</Button>
        </>}
      </div>
      {asking === 'fallo' && <ReasonDialog title={task.name} explain="Contá qué falló. La tarea queda pendiente para repetirse." field="Qué falló" action="Registrar no conforme" busy={busy} error={error} onClose={() => setAsking(null)} onSubmit={(note) => record(false, note)} />}
      {asking === 'rechazo' && <ReasonDialog title={`Rechazar ${task.name.toLowerCase()}`} explain="Se abre un desvío y la limpieza vuelve a quedar pendiente." field="Qué observaste" action="Rechazar limpieza" busy={busy} error={error} onClose={() => setAsking(null)} onSubmit={(note) => verify(false, note)} />}
    </li>
  )
}

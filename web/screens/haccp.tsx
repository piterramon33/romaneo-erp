import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { dateTime, kg, label, parseDecimal, plain } from '../format.ts'
import type { Incident, Pcc, PccRecord, StockLot } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, Page, Panel, Problem, Stamp, Table, Tabs, Tag, toast, useCan } from '../ui.tsx'

export function Haccp() {
  const from = useApi<{ pccs: Pcc[]; records: PccRecord[] }>('/haccp')
  const [measuring, setMeasuring] = useState<{ pcc: Pcc; corrects?: PccRecord } | null>(null)
  const canRecord = useCan()('haccp.registrar')
  return (
    <Page title="HACCP" lead="Los puntos críticos de control del proceso. Un valor fuera del límite abre un desvío y retiene el lote medido.">
      <Load from={from}>{({ pccs, records }) => (
        <>
          <Panel title="Puntos críticos de control">
            {pccs.map((p) => (
              <article className="pcc" key={p.id}>
                <div>
                  <h3>{p.code}, {p.step.toLowerCase()}</h3>
                  <dl><dt>Peligro</dt><dd>{p.hazard}</dd><dt>Control</dt><dd>{p.monitoring}</dd><dt>Si falla</dt><dd>{p.corrective}</dd></dl>
                </div>
                <div className="limit"><small>{p.comparison === 'max' ? 'Máximo' : 'Mínimo'}</small>{plain(p.limit_value)} {p.unit}
                  {canRecord && <div><Button onClick={() => setMeasuring({ pcc: p })}>Registrar control</Button></div>}
                </div>
              </article>
            ))}
          </Panel>
          <Panel title="Últimos controles" aside="Un error se corrige con otro registro; el original queda a la vista">
            {records.length === 0 ? <Empty>Todavía no hay controles.</Empty> : (
              <Table>
                <thead><tr><th>Cuándo</th><th>Punto crítico</th><th>Lote</th><th className="num">Valor</th><th>Resultado</th><th>Quién</th><th /></tr></thead>
                <tbody>{records.map((r) => (
                  <tr key={r.id} className={r.corrected_by ? 'voided' : ''}>
                    <td className="nowrap">{dateTime(r.at)}</td><td>{r.pcc_code}, {r.step.toLowerCase()}{r.note && <small>{r.corrects_id ? 'Corrección: ' : ''}{r.note}</small>}</td>
                    <td>{r.lot && r.lot_id ? <Stamp id={r.lot_id} code={r.lot} /> : 'Sin lote'}</td><td className="num">{plain(r.value)} {r.unit}</td>
                    <td><Tag tone={r.ok ? 'good' : 'bad'}>{r.ok ? 'Dentro del límite' : 'Fuera del límite'}</Tag></td><td>{r.user}</td>
                    <td className="num">{r.corrected_by ? <Tag>Corregido</Tag> : canRecord && <Button kind="quiet" onClick={() => setMeasuring({ pcc: pccs.find((p) => p.id === r.pcc_id)!, corrects: r })}>Corregir</Button>}</td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </Panel>
        </>
      )}</Load>
      {measuring && <Measure {...measuring} onClose={() => setMeasuring(null)} />}
    </Page>
  )
}

function Measure({ pcc, corrects, onClose }: { pcc: Pcc; corrects?: PccRecord; onClose: () => void }) {
  const lots = useApi<StockLot[]>('/stock/lots')
  const [lotId, setLotId] = useState(corrects?.lot_id ? String(corrects.lot_id) : '')
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const { run, busy, error } = useAction()
  const value = parseDecimal(text, 10)
  const outside = value !== null && (pcc.comparison === 'max' ? value > pcc.limit_value : value < pcc.limit_value)
  const options = new Map((lots.data ?? []).filter((l) => l.status === 'liberado' || l.status === 'retenido').map((l) => [l.id, `${l.code}, ${l.product}`]))
  if (corrects?.lot_id && corrects.lot) options.set(corrects.lot_id, corrects.lot)
  return (
    <Dialog title={corrects ? `Corregir control de ${pcc.code}` : `${pcc.code}, ${pcc.step.toLowerCase()}`} onClose={onClose}>
      <p className="muted">{corrects ? `Se registró ${plain(corrects.value)} ${pcc.unit} el ${dateTime(corrects.at)}. Ese registro queda visible, tachado.` : pcc.monitoring}</p>
      <form style={{ marginTop: '1rem' }} onSubmit={async (e) => {
        e.preventDefault()
        const result = await run(() => post<{ ok: boolean }>(`/haccp/${pcc.id}`, { lotId: lotId ? Number(lotId) : null, value, note, ...(corrects ? { correctsId: corrects.id } : {}) }))
        if (result) { toast(result.ok ? 'Control registrado, dentro del límite' : 'Fuera del límite: se abrió un desvío'); onClose() }
      }}>
        <Field label="Lote"><select required value={lotId} disabled={Boolean(corrects)} onChange={(e) => setLotId(e.target.value)}><option value="">Elegí un lote</option>{[...options].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label={`${pcc.measure} (${pcc.unit})`} hint={`${pcc.comparison === 'max' ? 'Máximo' : 'Mínimo'} ${plain(pcc.limit_value)} ${pcc.unit}`}><input required autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></Field>
        {outside && <p className="warning">Está fuera del límite. Al registrar se abre un desvío y el lote queda retenido. {pcc.corrective}</p>}
        <Field label={corrects ? 'Motivo de la corrección' : 'Observación (opcional)'}><textarea rows={2} required={Boolean(corrects)} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind={outside ? 'danger' : 'primary'} disabled={busy || value === null}>{corrects ? 'Registrar corrección' : 'Registrar control'}</Button>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Desvíos

export function Incidents() {
  const from = useApi<Incident[]>('/incidents')
  const [view, setView] = useState<'abiertos' | 'cerrados'>('abiertos')
  const [closing, setClosing] = useState<Incident | null>(null)
  const canClose = useCan()('desvios.cerrar')
  return (
    <Page title="Desvíos" lead="Todo lo que se salió de control: frío, puntos críticos, limpieza, recepción y retiros. Sus lotes quedan fuera de la venta hasta que Calidad cierra el caso."
      actions={<Tabs label="Estado" value={view} onChange={setView} options={[['abiertos', 'Abiertos'], ['cerrados', 'Cerrados']]} />}>
      <Load from={from}>{(all) => {
        const rows = all.filter((i) => (i.closed_at === null) === (view === 'abiertos'))
        return (
          <Panel>
            {rows.length === 0 ? <Empty>{view === 'abiertos' ? 'No hay desvíos abiertos.' : 'Todavía no se cerró ningún desvío.'}</Empty> : rows.map((i) => (
              <article key={i.id} className={`incident${i.closed_at ? ' closed' : ''}`}>
                <div className="incident-head">
                  <div><h2>{i.title}</h2><p className="muted">{label(i.source)}. Se abrió el {dateTime(i.opened_at)}, {i.opened_by_name ? `por ${i.opened_by_name}` : 'por un sensor'}.</p></div>
                  {canClose && !i.closed_at && <Button kind="primary" onClick={() => setClosing(i)}>Resolver</Button>}
                </div>
                {i.lots.length > 0 && <div className="stamps">{i.lots.map((l) => <Stamp key={l.id} id={l.id} code={l.code} status={l.status} />)}</div>}
                {i.closed_at && <p><strong>{i.lots.length === 0 ? 'Cerrado' : i.disposition === 'decomisar' ? 'Lotes decomisados' : 'Lotes liberados'}</strong> por {i.closed_by_name} el {dateTime(i.closed_at)}. {i.corrective_action}</p>}
              </article>
            ))}
          </Panel>
        )
      }}</Load>
      {closing && <Resolve incident={closing} onClose={() => setClosing(null)} />}
    </Page>
  )
}

function Resolve({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const [action, setAction] = useState('')
  const [disposition, setDisposition] = useState<'' | 'liberar' | 'decomisar'>(incident.lots.length === 0 ? 'liberar' : '')
  const { run, busy, error } = useAction()
  const held = incident.lots.filter((l) => l.status !== 'decomisado')
  const total = held.reduce((sum, l) => sum + l.qty_g, 0)
  return (
    <Dialog title="Resolver desvío" onClose={onClose}>
      <p>{incident.title}</p>
      <form style={{ marginTop: '1rem' }} onSubmit={async (e) => {
        e.preventDefault()
        if (await run(() => post(`/incidents/${incident.id}/close`, { correctiveAction: action, disposition }))) { toast('Desvío cerrado'); onClose() }
      }}>
        <Field label="Acción correctiva" hint="Qué pasó, qué se hizo y con qué dato se decide."><textarea rows={4} required autoFocus value={action} onChange={(e) => setAction(e.target.value)} /></Field>
        {incident.lots.length > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 .8rem' }}>
            <legend className="field-label">Qué hacer con {held.length === 1 ? 'el lote' : `los ${held.length} lotes`} ({kg(total)})</legend>
            <label className="choice"><input type="radio" name="disposition" required checked={disposition === 'liberar'} onChange={() => setDisposition('liberar')} /><span>Liberar: vuelve a la venta, salvo los lotes que otro desvío siga reteniendo</span></label>
            <label className="choice"><input type="radio" name="disposition" checked={disposition === 'decomisar'} onChange={() => setDisposition('decomisar')} /><span>Decomisar: sale del stock y no se puede deshacer</span></label>
          </fieldset>
        )}
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind={disposition === 'decomisar' ? 'danger' : 'primary'} disabled={busy || disposition === '' || action.trim() === ''}>
          {incident.lots.length === 0 ? 'Cerrar desvío' : disposition === 'decomisar' ? `Decomisar ${kg(total)} y cerrar` : disposition === 'liberar' ? 'Liberar y cerrar' : 'Cerrar desvío'}
        </Button>
      </form>
    </Dialog>
  )
}

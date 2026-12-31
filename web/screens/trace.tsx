import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { dateTime, day, kg, kgShort, label, plain, temp } from '../format.ts'
import type { Trace, TraceLot } from '../types.ts'
import { Button, Empty, Load, Page, Panel, ReasonDialog, Stamp, Table, Tag, toast, useCan, useRoute } from '../ui.tsx'

export function TraceScreen() {
  const [, param] = useRoute()
  return /^\d+$/.test(param) ? <LotHistory key={param} id={param} /> : <Search />
}

function Search() {
  const [query, setQuery] = useState('')
  const from = useApi<TraceLot[]>(`/trace?q=${encodeURIComponent(query)}`)
  return (
    <Page title="Trazabilidad" lead="Buscá un lote, un producto, “ticket 120” o “pedido 14”. Desde cualquiera se llega al proveedor y a todos los que recibieron esa carne.">
      <p style={{ marginBottom: '.9rem' }}><input className="search" autoFocus aria-label="Buscar" placeholder="Lote, producto, ticket o pedido" value={query} onChange={(e) => setQuery(e.target.value)} /></p>
      <Panel title={query.trim() ? 'Resultados' : 'Lotes más recientes'}>
        <Load from={from}>{(lots) => lots.length === 0 ? <Empty>No hay lotes que coincidan. Probá con parte del código, por ejemplo “P26”.</Empty> : (
          <Table>
            <thead><tr><th>Lote</th><th>Producto</th><th>Origen</th><th>Creado</th><th>Vence</th><th className="num">Queda en planta</th></tr></thead>
            <tbody>{lots.map((l) => (
              <tr key={l.id}><td><Stamp id={l.id} code={l.code} status={l.status} /></td><td>{l.product}</td><td>{l.supplier ?? 'Producción propia'}</td><td className="nowrap">{dateTime(l.created_at)}</td><td>{day(l.expires_on)}</td><td className="num">{kgShort(l.stock_g)}</td></tr>
            ))}</tbody>
          </Table>
        )}</Load>
      </Panel>
    </Page>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function summary(t: Trace): string {
  const origins = [...new Set(t.receptions.map((r) => r.supplier))]
  const customers = new Set(t.orders.filter((o) => o.status === 'despachado').map((o) => o.customer))
  const tickets = new Set(t.sales.map((s) => s.id))
  const became = t.descendants.length > 0 ? ` Este lote dio origen a ${plural(t.descendants.length, 'lote más', 'lotes más')}.` : ''
  const places = [
    ...(customers.size > 0 ? [plural(customers.size, 'cliente', 'clientes')] : []),
    ...(tickets.size > 0 ? [`${plural(tickets.size, 'ticket', 'tickets')} de mostrador`] : []),
  ]
  const reached = places.length > 0 ? ` Esa carne llegó a ${places.join(' y a ')}.` : ' Todavía no salió de la planta.'
  const left = t.lot.stock_g + t.descendants.reduce((sum, l) => sum + l.stock_g, 0)
  const inPlant = left === 0 ? ' No queda nada en planta.' : ` En planta quedan ${kgShort(left)}${t.descendants.length > 0 ? ', contando lo elaborado con él' : ''}.`
  return `La carne vino de ${origins.join(' y ') || 'un origen sin registrar'}.${became}${reached}${inPlant}`
}

function LotHistory({ id }: { id: string }) {
  const from = useApi<Trace>(`/trace/${id}`)
  const [recalling, setRecalling] = useState(false)
  const { run, busy, error, setError } = useAction()
  const allowed = useCan()
  return (
    <Load from={from}>{(t) => (
      <Page title={t.lot.product} lead={<a href="#/trazabilidad">Volver a buscar</a>} actions={<>
        <Button onClick={() => print()}>Imprimir informe</Button>
        {allowed('trazabilidad.retirar') && (t.lot.status === 'liberado' || t.lot.status === 'retenido') && <Button kind="danger" onClick={() => { setError(undefined); setRecalling(true) }}>Retirar del mercado</Button>}
      </>}>
        <Panel>
          <div className="lot-hero">
            <Stamp code={t.lot.code} status={t.lot.status} large />
            <div>
              <h2>{t.lot.origin === 'recepcion' ? 'Recibido' : 'Producido'} el {dateTime(t.lot.created_at)}, vence el {day(t.lot.expires_on)}</h2>
              <p>{summary(t)}</p>
            </div>
          </div>
        </Panel>

        {t.ancestors.length + t.descendants.length > 0 && <Panel title="Recorrido"><Chain trace={t} /></Panel>}

        <Panel title="Origen">
          {t.receptions.length === 0 ? <Empty>No hay un ingreso registrado para este lote.</Empty> : (
            <Table>
              <thead><tr><th>Lote</th><th>Proveedor</th><th>Producto</th><th>Ingreso</th><th className="num">Kilos</th><th className="num">Temperatura</th></tr></thead>
              <tbody>{t.receptions.map((r) => <tr key={r.code}><td>{r.code}</td><td>{r.supplier}<small>Establecimiento {r.establishment_no}, guía {r.guide_no}</small></td><td>{r.product}</td><td>{dateTime(r.at)}<small>{r.user}</small></td><td className="num">{kg(r.weight_g)}</td><td className="num">{temp(r.temp_dc)}</td></tr>)}</tbody>
            </Table>
          )}
        </Panel>

        <Panel title="Clientes que la recibieron" aside="Incluye lo elaborado con este lote">
          {t.orders.length === 0 ? <Empty>Ningún pedido lleva esta carne.</Empty> : (
            <Table>
              <thead><tr><th>Cliente</th><th>Pedido</th><th>Producto</th><th>Lote</th><th className="num">Kilos</th></tr></thead>
              <tbody>{t.orders.map((o) => <tr key={`${o.id}-${o.code}`}><td><strong>{o.customer}</strong><small>{o.phone}, {o.address}</small></td><td>{o.id}<small>{o.dispatched_at ? `Salió el ${dateTime(o.dispatched_at)}` : label(o.status)}</small></td><td>{o.product}</td><td>{o.code}</td><td className="num">{kg(o.qty_g)}</td></tr>)}</tbody>
            </Table>
          )}
        </Panel>

        <Panel title="Tickets de mostrador">
          {t.sales.length === 0 ? <Empty>No se vendió en el mostrador.</Empty> : (
            <details className="panel-body"><summary>{plural(new Set(t.sales.map((s) => s.id)).size, 'ticket', 'tickets')}, {kg(t.sales.reduce((sum, s) => sum + s.qty_g, 0))}</summary>
              <Table>
                <thead><tr><th>Ticket</th><th>Cuándo</th><th>Producto</th><th>Lote</th><th className="num">Kilos</th></tr></thead>
                <tbody>{t.sales.map((s) => <tr key={`${s.id}-${s.code}`}><td>{s.id}</td><td>{dateTime(s.at)}</td><td>{s.product}</td><td>{s.code}</td><td className="num">{kg(s.qty_g)}</td></tr>)}</tbody>
              </Table>
            </details>
          )}
        </Panel>

        <div className="columns">
          <Panel title="Controles y desvíos">
            {t.checks.length + t.incidents.length === 0 ? <Empty>Sin controles de punto crítico ni desvíos en este lote.</Empty> : (
              <ul className="plain-list">
                {t.incidents.map((i) => <li key={`i${i.id}`}><span>{i.title}{i.corrective_action && <><br /><span className="muted">{i.corrective_action}</span></>}</span><Tag tone={i.closed_at ? 'plain' : 'bad'}>{i.closed_at ? 'Cerrado' : 'Abierto'}</Tag></li>)}
                {t.checks.map((c) => <li key={`c${c.id}`}><span>{c.code}, {c.step.toLowerCase()}<br /><span className="muted">{plain(c.value)} {c.unit}, {dateTime(c.at)}, {c.user}</span></span><Tag tone={c.ok ? 'good' : 'bad'}>{c.ok ? 'Dentro del límite' : 'Fuera del límite'}</Tag></li>)}
              </ul>
            )}
          </Panel>
          <Panel title="Movimientos del lote">
            <Table><tbody>{t.movements.map((m) => <tr key={m.id}><td>{label(m.type)}<small>{dateTime(m.at)}, {m.user}</small></td><td>{m.room}</td><td className="num">{m.qty_g > 0 ? '+' : '-'}{kg(Math.abs(m.qty_g))}</td></tr>)}</tbody></Table>
          </Panel>
        </div>

        {recalling && (
          <ReasonDialog title={`Retirar ${t.lot.code} del mercado`} field="Motivo del retiro" action="Retirar del mercado" busy={busy} error={error} onClose={() => setRecalling(false)}
            explain={<>Se {t.descendants.length > 0 ? `bloquean este lote y ${plural(t.descendants.length, 'lote elaborado', 'lotes elaborados')} con él` : 'bloquea este lote'}. No se van a poder vender, usar ni despachar. Después tenés que avisar a los clientes de la lista.</>}
            onSubmit={async (reason) => { if (await run(() => post(`/trace/${t.lot.id}/recall`, { reason }))) { toast('Retiro iniciado: avisá a los clientes de la lista'); setRecalling(false) } }} />
        )}
      </Page>
    )}</Load>
  )
}

/** Diagrama del recorrido: cada columna es un paso de transformación, de izquierda a derecha. */
function Chain({ trace }: { trace: Trace }) {
  const box = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<number, HTMLElement>())
  const [paths, setPaths] = useState<string[]>([])

  const columns = useMemo(() => {
    const lots: TraceLot[] = [...trace.ancestors, trace.lot, ...trace.descendants]
    const depth = new Map(lots.map((l) => [l.id, 0]))
    for (let pass = 0; pass < lots.length; pass++) {
      let changed = false
      for (const link of trace.links) {
        const next = depth.get(link.from_lot)! + 1
        if (next > depth.get(link.to_lot)!) { depth.set(link.to_lot, next); changed = true }
      }
      if (!changed) break
    }
    const result: TraceLot[][] = []
    for (const lot of lots) (result[depth.get(lot.id)!] ??= []).push(lot)
    return result.filter(Boolean)
  }, [trace])

  useLayoutEffect(() => {
    const draw = () => {
      const origin = box.current!.getBoundingClientRect()
      setPaths(trace.links.flatMap((link) => {
        const from = nodes.current.get(link.from_lot)?.getBoundingClientRect()
        const to = nodes.current.get(link.to_lot)?.getBoundingClientRect()
        if (!from || !to) return []
        const x1 = from.right - origin.left, y1 = from.top + from.height / 2 - origin.top
        const x2 = to.left - origin.left, y2 = to.top + to.height / 2 - origin.top
        const bend = (x2 - x1) / 2
        return [`M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`]
      }))
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [trace, columns])

  return (
    <div className="chain-wrap">
      <div className="chain" ref={box}>
        <svg aria-hidden="true">{paths.map((d, i) => <path key={i} d={d} />)}</svg>
        {columns.map((lots, i) => (
          <div className="chain-step" key={i}>
            {lots.map((lot) => (
              <div key={lot.id} className={`chain-lot${lot.id === trace.lot.id ? ' is-current' : ''}`}>
                <span ref={(el) => { if (el) nodes.current.set(lot.id, el); else nodes.current.delete(lot.id) }}>
                  {lot.id === trace.lot.id ? <Stamp code={lot.code} status={lot.status} /> : <Stamp id={lot.id} code={lot.code} status={lot.status} />}
                </span>
                <small>{lot.product}{lot.supplier && <><br />{lot.supplier}</>}</small>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

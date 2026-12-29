import { useApi } from '../api.ts'
import { SalesChart } from '../charts.tsx'
import { dateTime, day, dayLong, kgShort, label, money, temp } from '../format.ts'
import type { Dashboard } from '../types.ts'
import { Empty, Load, Page, Panel, Stamp, Table, Tag, useCan } from '../ui.tsx'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function DashboardScreen() {
  const from = useApi<Dashboard>('/dashboard')
  const allowed = useCan()
  return (
    <Load from={from}>{(d) => {
      const today = d.days.at(-1)!
      const plant = allowed('temperaturas.ver')
      return (
        <Page title={capital(dayLong(d.today))} lead={
          d.incidents.length > 0
            ? `Hay ${d.incidents.length === 1 ? 'un desvío abierto' : `${d.incidents.length} desvíos abiertos`} y ${kgShort(d.held_g)} retenidos, fuera de la venta.`
            : 'La planta está en orden: sin desvíos abiertos ni mercadería retenida.'
        }>
          {plant && (
            <div className="plant-state">
              {d.rooms.map((room) => (
                <a key={room.id} href={`#/temperaturas/${room.id}`} className={`room-cell is-${room.last?.level ?? 'normal'}${room.open_incident ? ' has-incident' : ''}`}>
                  <span>{room.name}</span>
                  <strong>{room.last ? temp(room.last.value_dc) : 'Sin lectura'}</strong>
                  <small>{room.open_incident ? 'Desvío abierto' : room.last && room.last.level !== 'normal' ? label(room.last.level) : `Máximo ${temp(room.alert_dc)}`}</small>
                </a>
              ))}
            </div>
          )}

          <Panel title="Ventas de los últimos 14 días" aside={
            <div className="legend"><span><i style={{ background: 'var(--series-counter)' }} />Mostrador</span><span><i style={{ background: 'var(--series-orders)' }} />Pedidos despachados</span></div>
          }>
            <SalesChart days={d.days} />
            <div className="chart-table">
              <p>Hoy van {today.tickets} tickets por {money(today.counter_cents)} y {money(today.orders_cents)} en pedidos despachados.</p>
              <details>
                <summary>Ver como tabla</summary>
                <Table>
                  <thead><tr><th>Día</th><th className="num">Tickets</th><th className="num">Mostrador</th><th className="num">Pedidos</th></tr></thead>
                  <tbody>{d.days.toReversed().map((x) => <tr key={x.day}><td>{day(x.day)}</td><td className="num">{x.tickets}</td><td className="num">{money(x.counter_cents)}</td><td className="num">{money(x.orders_cents)}</td></tr>)}</tbody>
                </Table>
              </details>
            </div>
          </Panel>

          <div className="board">
            {plant && (
              <Panel title="Desvíos abiertos" aside={<a href="#/desvios">Ver todos</a>}>
                {d.incidents.length === 0 ? <Empty>No hay desvíos abiertos.</Empty> : (
                  <ul className="plain-list incident-list">{d.incidents.map((i) => <li key={i.id}><a href="#/desvios">{i.title}</a><span className="muted nowrap">{dateTime(i.opened_at)}</span></li>)}</ul>
                )}
              </Panel>
            )}
            {plant && (
              <Panel title="Limpieza de hoy" aside={<a href="#/poes">Abrir POES</a>}>
                <div className="panel-body">
                  <p>{d.poes.done} de {d.poes.total} tareas hechas, {d.poes.verified} verificadas por Calidad.</p>
                  <div className="meter" aria-hidden="true">
                    <i style={{ width: `${(d.poes.verified / d.poes.total) * 100}%` }} />
                    <i className="pending" style={{ width: `${((d.poes.done - d.poes.verified) / d.poes.total) * 100}%` }} />
                  </div>
                  {d.poes.failed > 0 && <Tag tone="bad">{d.poes.failed} para repetir</Tag>}
                </div>
              </Panel>
            )}
            <Panel title="Vencido o por vencer" aside="Hasta pasado mañana">
              {d.expiring.length === 0 ? <Empty>Nada vence en los próximos días.</Empty> : (
                <ul className="plain-list">{d.expiring.map((l) => (
                  <li key={l.id}><span><strong>{l.product}</strong><br /><span className="muted">{kgShort(l.qty_g)}, {l.expires_on < d.today ? 'venció' : 'vence'} el {day(l.expires_on)}</span></span><Stamp id={l.id} code={l.code} /></li>
                ))}</ul>
              )}
            </Panel>
            <Panel title="Por debajo del mínimo" aside={<a href="#/stock">Abrir stock</a>}>
              {d.low_stock.length === 0 ? <Empty>Todos los productos superan su mínimo.</Empty> : (
                <ul className="plain-list">{d.low_stock.map((p) => <li key={p.id}><strong>{p.name}</strong><span className="nowrap">{kgShort(p.available_g)} de {kgShort(p.min_stock_g)}</span></li>)}</ul>
              )}
            </Panel>
            {allowed('pedidos.ver') && (
              <Panel title="Pedidos por entregar" aside={<a href="#/pedidos">Abrir pedidos</a>}>
                {d.orders.length === 0 ? <Empty>No hay pedidos pendientes.</Empty> : (
                  <ul className="plain-list">{d.orders.map((o) => (
                    <li key={o.id}><span><strong>{o.customer}</strong><br /><span className="muted">Pedido {o.id}, entrega {day(o.deliver_on)}</span></span><Tag tone={o.deliver_on < d.today ? 'warn' : 'plain'}>{label(o.status)}</Tag></li>
                  ))}</ul>
                )}
              </Panel>
            )}
          </div>
        </Page>
      )
    }}</Load>
  )
}

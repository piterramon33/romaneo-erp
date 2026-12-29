import { useMemo, useRef, useState } from 'react'
import { REGISTERS } from '../../shared/demo.ts'
import { post, useAction, useApi } from '../api.ts'
import { dateTime, day, kg, kgShort, label, money, parseDecimal, parseMoney, time } from '../format.ts'
import type { Method, Order, Product, Sale, SaleDetail, Shift } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, NumberField, Page, Panel, Problem, ReasonDialog, Table, Tabs, Tag, toast, useCan } from '../ui.tsx'

const METHODS: [Method, string][] = [['efectivo', 'Efectivo'], ['debito', 'Débito'], ['credito', 'Crédito'], ['transferencia', 'Transferencia']]
type View = 'mostrador' | 'pedidos' | 'tickets' | 'cierre'

export function Cashier() {
  const shift = useApi<Shift | null>('/shift')
  const [view, setView] = useState<View>('mostrador')
  const canVoid = useCan()('caja.anular')
  return (
    <Load from={shift}>{(current) => current === null ? <><OpenShift />{canVoid && <Tickets />}</> : (
      <Page title={current.register} lead={`Turno abierto desde las ${time(current.opened_at)}, ${current.tickets} ${current.tickets === 1 ? 'ticket' : 'tickets'}.`} actions={
        <Tabs label="Tareas de caja" value={view} onChange={setView} options={[['mostrador', 'Mostrador'], ['pedidos', 'Cobrar pedidos'], ['tickets', 'Tickets'], ['cierre', 'Cerrar caja']]} />
      }>
        {view === 'mostrador' && <Counter />}
        {view === 'pedidos' && <OrderPayments />}
        {view === 'tickets' && <Tickets />}
        {view === 'cierre' && <CloseShift shift={current} />}
      </Page>
    )}</Load>
  )
}

function OpenShift() {
  const [register, setRegister] = useState<string>(REGISTERS[0])
  const [opening, setOpening] = useState('50.000')
  const { run, busy, error } = useAction()
  const cents = parseMoney(opening)
  return (
    <Page title="Abrir caja" lead="Contá el fondo con el que arrancás. Todo lo que cobres queda en este turno hasta que lo cierres.">
      <Panel>
        <form className="panel-body" style={{ maxWidth: 420 }} onSubmit={(e) => { e.preventDefault(); if (cents !== null) void run(() => post('/shift/open', { register, openingCents: cents })) }}>
          <Field label="Puesto"><select value={register} onChange={(e) => setRegister(e.target.value)}>{REGISTERS.map((r) => <option key={r}>{r}</option>)}</select></Field>
          <NumberField label="Fondo inicial en efectivo" unit="money" value={opening} onChange={setOpening} />
          {error && <Problem>{error}</Problem>}
          <Button type="submit" kind="primary" disabled={busy || cents === null}>Abrir caja</Button>
        </form>
      </Panel>
    </Page>
  )
}

// ---------------------------------------------------------------- Mostrador

interface TicketLine { key: number; product: Product; qtyG: number }
const newRef = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

function Counter() {
  const products = useApi<Product[]>('/stock/products')
  const [query, setQuery] = useState('')
  const [species, setSpecies] = useState('todas')
  const [chosen, setChosen] = useState<number | null>(null)
  const [weight, setWeight] = useState('')
  const [lines, setLines] = useState<TicketLine[]>([])
  const [method, setMethod] = useState<Method>('efectivo')
  const [cash, setCash] = useState('')
  const [receipt, setReceipt] = useState<SaleDetail | null>(null)
  const { run, busy, error, setError } = useAction()
  const ref = useRef(newRef())
  const search = useRef<HTMLInputElement>(null)

  const sellable = useMemo(() => (products.data ?? []).filter((p) => p.kind !== 'materia_prima'), [products.data])
  const text = query.trim().toLowerCase()
  const visible = sellable.filter((p) => (species === 'todas' || p.species === species) && (text === '' || p.code.startsWith(text) || p.name.toLowerCase().includes(text)))
  const left = (id: number) => (sellable.find((p) => p.id === id)?.available_g ?? 0) - lines.filter((l) => l.product.id === id).reduce((sum, l) => sum + l.qtyG, 0)
  const product = sellable.find((p) => p.id === chosen)
  const grams = parseDecimal(weight, 1000)
  const lineCents = (l: { product: Product; qtyG: number }) => Math.round((l.product.price_cents * l.qtyG) / 1000)
  const total = lines.reduce((sum, l) => sum + lineCents(l), 0)
  const received = parseMoney(cash)

  // Un ticket distinto lleva otra referencia; reintentar el mismo, no.
  const change = (next: TicketLine[]) => { setLines(next); ref.current = newRef(); setError(undefined) }
  const choose = (id: number) => { setChosen(id); setWeight('') }
  const add = () => {
    if (!product || grams === null || grams <= 0 || grams > left(product.id)) return
    change([...lines, { key: Date.now(), product, qtyG: grams }])
    setChosen(null); setWeight(''); setQuery('')
    search.current?.focus()
  }
  const charge = async () => {
    const sale = await run(() => post<SaleDetail>('/sales', { clientRef: ref.current, method, lines: lines.map((l) => ({ productId: l.product.id, qtyG: l.qtyG })) }))
    if (sale) { setReceipt(sale); change([]); setCash('') }
  }

  return (
    <Load from={products}>{() => (
      <div className="till">
        <div>
          <form className="till-tools" onSubmit={(e) => { e.preventDefault(); const first = visible.find((p) => left(p.id) > 0); if (first) choose(first.id) }}>
            <input ref={search} className="search" autoFocus aria-label="Buscar por código o nombre" placeholder="Código o nombre, y Enter" value={query} onChange={(e) => setQuery(e.target.value)} />
            <Tabs label="Especie" value={species} onChange={setSpecies} options={[['todas', 'Todas'], ['vacuno', 'Vacuno'], ['porcino', 'Porcino'], ['aviar', 'Aviar']]} />
          </form>
          <div className="goods">
            {visible.map((p) => (
              <button key={p.id} type="button" className={`good ${p.species}`} aria-pressed={chosen === p.id} disabled={left(p.id) <= 0} onClick={() => choose(p.id)}>
                <span><small>{p.code}</small><br /><strong>{p.name}</strong></span>
                <span>{money(p.price_cents)}<br /><small>{left(p.id) > 0 ? `${kgShort(left(p.id))} disponibles` : 'Sin stock para vender'}</small></span>
              </button>
            ))}
          </div>
          {visible.length === 0 && <Empty>Ningún producto coincide con la búsqueda.</Empty>}
        </div>

        <aside className="ticket" aria-label="Ticket">
          {product && (
            <form className="weigh" onSubmit={(e) => { e.preventDefault(); add() }}>
              <strong>{product.name}</strong>
              <div className="row">
                <NumberField key={product.id} autoFocus label="Peso en kilos" unit="kg" value={weight} onChange={setWeight} hint={`Hasta ${kg(left(product.id))}`} />
                <Button type="submit" kind="primary" disabled={grams === null || grams <= 0 || grams > left(product.id)}>Agregar</Button>
              </div>
              {grams !== null && grams > left(product.id) && <p className="field-bad">Solo quedan {kg(left(product.id))}.</p>}
              <Button kind="quiet" onClick={() => setWeight(((40 + Math.floor(Math.random() * 280)) / 100).toFixed(2).replace('.', ','))}>Leer balanza (simulada)</Button>
            </form>
          )}
          {lines.length === 0 ? <Empty>Elegí un producto y pesalo para empezar el ticket.</Empty> : (
            <ul className="ticket-lines">
              {lines.map((l) => (
                <li key={l.key}>
                  <span><strong>{l.product.name}</strong><br /><span className="muted">{kg(l.qtyG)} a {money(l.product.price_cents)}</span></span>
                  <span>{money(lineCents(l))}</span>
                  <Button kind="quiet" aria-label={`Quitar ${l.product.name}`} onClick={() => change(lines.filter((x) => x.key !== l.key))}>Quitar</Button>
                </li>
              ))}
            </ul>
          )}
          <div className="ticket-total"><span>Total</span><strong>{money(total)}</strong></div>
          <div className="ticket-pay">
            <Tabs label="Medio de pago" value={method} onChange={setMethod} options={METHODS} />
            {method === 'efectivo' && total > 0 && (
              <NumberField label="Con cuánto paga (opcional)" unit="money" value={cash} onChange={setCash} />
            )}
            {method === 'efectivo' && received !== null && total > 0 && (
              <p style={{ marginBottom: '.7rem' }}>{received >= total ? <>Vuelto: <strong>{money(received - total)}</strong></> : <>Faltan <strong>{money(total - received)}</strong></>}</p>
            )}
            {error && <Problem>{error}</Problem>}
            <Button kind="primary" className="pay" disabled={busy || lines.length === 0} onClick={charge}>{total > 0 ? `Cobrar ${money(total)}` : 'Cobrar'}</Button>
          </div>
        </aside>
        {receipt && <Receipt sale={receipt} onClose={() => { setReceipt(null); search.current?.focus() }} />}
      </div>
    )}</Load>
  )
}

function Receipt({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  return (
    <Dialog title={`Ticket ${sale.id}`} onClose={onClose}>
      <p className="muted">{dateTime(sale.at)}, {sale.cashier}, {label(sale.method).toLowerCase()}</p>
      <Table>
        <thead><tr><th>Producto</th><th className="num">Peso</th><th className="num">Importe</th></tr></thead>
        <tbody>
          {sale.items.map((i) => (
            <tr key={i.id}><td>{i.name}<small>Lote {i.lots.map((l) => l.code).join(', ')}</small></td><td className="num">{kg(i.qty_g)}</td><td className="num">{money(i.total_cents)}</td></tr>
          ))}
          <tr><td><strong>Total</strong></td><td /><td className="num"><strong>{money(sale.total_cents)}</strong></td></tr>
        </tbody>
      </Table>
      {sale.voided_at && <Problem>Anulado: {sale.void_reason}</Problem>}
      <div className="form-actions"><Button kind="primary" autoFocus onClick={onClose}>Listo</Button></div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Pedidos, tickets y cierre

function OrderPayments() {
  const orders = useApi<Order[]>('/orders')
  const [paying, setPaying] = useState<Order | null>(null)
  const [method, setMethod] = useState<Method>('transferencia')
  const { run, busy, error, setError } = useAction()
  return (
    <Panel title="Pedidos sin cobrar">
      <Load from={orders}>{(all) => {
        const unpaid = all.filter((o) => !o.paid_at && o.status !== 'cancelado')
        return unpaid.length === 0 ? <Empty>No quedan pedidos por cobrar.</Empty> : (
          <Table>
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th>Estado</th><th className="num">Importe</th><th /></tr></thead>
            <tbody>{unpaid.map((o) => (
              <tr key={o.id}><td>{o.id}</td><td>{o.customer}</td><td>{day(o.deliver_on)}</td><td>{label(o.status)}</td><td className="num">{money(o.total_cents)}</td>
                <td className="num"><Button onClick={() => { setError(undefined); setPaying(o) }}>Cobrar</Button></td></tr>
            ))}</tbody>
          </Table>
        )
      }}</Load>
      {paying && (
        <Dialog title={`Cobrar pedido ${paying.id}`} onClose={() => setPaying(null)}>
          <p>{paying.customer} paga <strong>{money(paying.total_cents)}</strong>.</p>
          <div style={{ margin: '1rem 0' }}><Tabs label="Medio de pago" value={method} onChange={setMethod} options={METHODS} /></div>
          {error && <Problem>{error}</Problem>}
          <Button kind="primary" disabled={busy} onClick={async () => {
            if (await run(() => post(`/orders/${paying.id}/pay`, { method }))) { toast(`Pedido ${paying.id} cobrado`); setPaying(null) }
          }}>Cobrar {money(paying.total_cents)}</Button>
        </Dialog>
      )}
    </Panel>
  )
}

function Tickets() {
  const sales = useApi<Sale[]>('/sales')
  const [open, setOpen] = useState<number | null>(null)
  const [voiding, setVoiding] = useState<Sale | null>(null)
  const detail = useApi<SaleDetail>(open === null ? null : `/sales/${open}`)
  const canVoid = useCan()('caja.anular')
  const { run, busy, error, setError } = useAction()
  return (
    <Panel title="Últimos tickets" aside={canVoid ? undefined : 'Para anular uno, pedíselo a Supervisión'}>
      <Load from={sales}>{(rows) => rows.length === 0 ? <Empty>Todavía no hay tickets.</Empty> : (
        <Table>
          <thead><tr><th>Ticket</th><th>Hora</th><th>Productos</th><th>Pago</th><th className="num">Total</th><th /></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className={s.voided_at ? 'voided' : ''}>
              <td>{s.id}</td><td className="nowrap">{dateTime(s.at)}</td><td>{s.products}</td><td>{label(s.method)}</td><td className="num">{money(s.total_cents)}</td>
              <td className="num">
                {s.voided_at && <Tag>Anulado</Tag>} <Button kind="quiet" onClick={() => setOpen(s.id)}>Ver</Button>
                {canVoid && !s.voided_at && !s.shift_closed && <Button kind="quiet" onClick={() => { setError(undefined); setVoiding(s) }}>Anular</Button>}
              </td>
            </tr>
          ))}</tbody>
        </Table>
      )}</Load>
      {open !== null && detail.data && <Receipt sale={detail.data} onClose={() => setOpen(null)} />}
      {voiding && (
        <ReasonDialog title={`Anular ticket ${voiding.id}`} field="Motivo" action="Anular ticket" busy={busy} error={error} onClose={() => setVoiding(null)}
          explain={<>Los productos vuelven al stock, al mismo lote y cámara, y {money(voiding.total_cents)} salen del turno.</>}
          onSubmit={async (reason) => { if (await run(() => post(`/sales/${voiding.id}/void`, { reason }))) { toast(`Ticket ${voiding.id} anulado`); setVoiding(null) } }} />
      )}
    </Panel>
  )
}

function CloseShift({ shift }: { shift: Shift }) {
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const { run, busy, error } = useAction()
  const cents = parseMoney(counted)
  const difference = cents === null ? null : cents - shift.expected_now_cents
  const of = (m: Method) => shift.by_method.find((x) => x.method === m)?.cents ?? 0
  return (
    <div className="columns">
      <Panel title="Cobrado en el turno">
        <Table><tbody>
          <tr><td>Fondo inicial</td><td className="num">{money(shift.opening_cents)}</td></tr>
          {METHODS.map(([m, name]) => <tr key={m}><td>{name}</td><td className="num">{money(of(m))}</td></tr>)}
          <tr><td><strong>Efectivo que debería haber</strong></td><td className="num"><strong>{money(shift.expected_now_cents)}</strong></td></tr>
        </tbody></Table>
      </Panel>
      <Panel title="Contar el efectivo">
        <form className="panel-body" onSubmit={async (e) => {
          e.preventDefault()
          if (cents !== null && await run(() => post('/shift/close', { countedCents: cents, note }))) toast('Caja cerrada')
        }}>
          <NumberField label="Efectivo contado" unit="money" value={counted} onChange={setCounted} />
          {difference !== null && <p style={{ marginBottom: '.8rem' }}>{difference === 0 ? <Tag tone="good">Coincide</Tag> : <Tag tone="warn">{difference > 0 ? 'Sobran' : 'Faltan'} {money(Math.abs(difference))}</Tag>}</p>}
          {difference !== null && difference !== 0 && <Field label="Qué explica la diferencia"><textarea rows={2} required value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
          {error && <Problem>{error}</Problem>}
          <Button type="submit" kind="primary" disabled={busy || cents === null}>Cerrar caja</Button>
        </form>
      </Panel>
    </div>
  )
}

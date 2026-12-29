import { useLayoutEffect, useRef, useState } from 'react'
import { day, dayLong, dateTime, money, moneyShort, temp, time } from './format.ts'
import type { Dashboard, Reading, Room } from './types.ts'

/** Ancho real del contenedor, para dibujar a escala 1:1 y que el texto no se deforme. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const element = ref.current!
    const measure = () => {
      const style = getComputedStyle(element)
      setWidth(Math.max(240, element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

function niceStep(max: number, ticks: number): number {
  const raw = max / ticks
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((m) => m * power).find((step) => step >= raw)!
}

/** Ventas de 14 días: mostrador y pedidos despachados, apilados. */
export function SalesChart({ days }: { days: Dashboard['days'] }) {
  const [ref, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const height = 230, left = 54, bottom = 24, top = 8
  const max = Math.max(1, ...days.map((d) => d.counter_cents + d.orders_cents))
  const step = niceStep(max, 4)
  const top100 = Math.ceil(max / step) * step
  const plot = height - bottom - top
  const y = (cents: number) => top + plot - (cents / top100) * plot
  const band = (width - left) / days.length
  const bar = Math.min(24, band * 0.62)
  const x = (i: number) => left + band * i + (band - bar) / 2
  const cap = (px: number, yTop: number, h: number) => {
    const r = Math.min(4, h)
    return `M${px} ${yTop + h}V${yTop + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${yTop + h}z`
  }
  const hovered = active === null ? null : days[active]!
  return (
    <div className="chart" ref={ref}>
      <svg height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Ventas por día de los últimos 14 días. Los valores están en la tabla de abajo.">
        {Array.from({ length: Math.round(top100 / step) + 1 }, (_, i) => i * step).map((tick) => (
          <g key={tick}>
            <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--line-soft)" />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end">{moneyShort(tick)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const base = y(0)
          const counter = base - y(d.counter_cents)
          const orders = base - y(d.orders_cents)
          return (
            <g key={d.day} opacity={active === null || active === i ? 1 : 0.55}>
              {counter > 0 && (orders > 0
                ? <rect x={x(i)} y={base - counter} width={bar} height={counter} fill="var(--series-counter)" />
                : <path d={cap(x(i), base - counter, counter)} fill="var(--series-counter)" />)}
              {orders > 0 && <path d={cap(x(i), base - counter - orders, Math.max(1, orders - (counter > 0 ? 2 : 0)))} fill="var(--series-orders)" />}
              {(band > 44 || i % 2 === 1) && <text x={x(i) + bar / 2} y={height - 6} textAnchor="middle">{day(d.day)}</text>}
              <rect x={left + band * i} y={top} width={band} height={plot} fill="transparent" onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)} />
            </g>
          )
        })}
      </svg>
      {hovered && active !== null && (
        <div className="tip" style={{ left: Math.min(width - 70, Math.max(100, x(active) + bar / 2 + 16)), top: y(hovered.counter_cents + hovered.orders_cents) + 6 }}>
          <strong>{dayLong(hovered.day)}</strong>Mostrador {money(hovered.counter_cents)}<br />Pedidos {money(hovered.orders_cents)}
        </div>
      )}
    </div>
  )
}

/** Lecturas de una cámara contra sus límites. */
export function TemperatureChart({ room, readings, hours }: { room: Room; readings: Reading[]; hours: number }) {
  const [ref, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const height = 290, left = 48, bottom = 26, top = 12, right = 8
  const end = Date.now()
  const start = end - hours * 3600_000
  const values = readings.map((r) => r.value_dc)
  const low = Math.min(room.min_dc, ...values)
  const high = Math.max(room.critical_dc, ...values)
  const pad = (high - low) * 0.1
  const min = low - pad, max = high + pad
  const x = (iso: string) => left + ((Date.parse(iso) - start) / (end - start)) * (width - left - right)
  const y = (dc: number) => top + (1 - (dc - min) / (max - min)) * (height - top - bottom)
  const step = niceStep((max - min) / 10, 5) * 10
  const ticks = Array.from({ length: 12 }, (_, i) => (Math.ceil(min / step) + i) * step).filter((t) => t < max)
  const point = active === null ? null : readings[active]
  const nearest = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * width
    let best = 0
    readings.forEach((r, i) => { if (Math.abs(x(r.at) - px) < Math.abs(x(readings[best]!.at) - px)) best = i })
    setActive(readings.length > 0 ? best : null)
  }
  const limits = [
    { at: room.critical_dc, text: `Límite crítico ${temp(room.critical_dc)}`, color: 'var(--bad)' },
    { at: room.alert_dc, text: `Aviso ${temp(room.alert_dc)}`, color: 'var(--steel-soft)' },
    { at: room.min_dc, text: `Mínimo ${temp(room.min_dc)}`, color: 'var(--steel-soft)' },
  ]
  return (
    <div className="chart" ref={ref}>
      <svg height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Temperatura de ${room.name}. Las lecturas están en la tabla de abajo.`}
        onPointerMove={(e) => nearest(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <g key={t}><line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke="var(--line-soft)" /><text x={left - 8} y={y(t) + 4} textAnchor="end">{Math.round(t / 10)} °C</text></g>
        ))}
        {Array.from({ length: 7 }, (_, i) => start + ((end - start) * i) / 6).map((t, i) => (
          <text key={i} x={x(new Date(t).toISOString())} y={height - 6} textAnchor={i === 0 ? 'start' : i === 6 ? 'end' : 'middle'}>
            {hours <= 48 ? time(new Date(t).toISOString()) : dateTime(new Date(t).toISOString()).slice(0, 5)}
          </text>
        ))}
        {limits.map((l) => (
          <g key={l.text}>
            <line x1={left} x2={width - right} y1={y(l.at)} y2={y(l.at)} stroke={l.color} strokeWidth="1.5" strokeDasharray="6 4" />
            <text x={width - right} y={y(l.at) - 5} textAnchor="end" style={{ fill: l.color, fontWeight: 600 }}>{l.text}</text>
          </g>
        ))}
        <path d={readings.map((r, i) => `${i ? 'L' : 'M'}${x(r.at).toFixed(1)} ${y(r.value_dc).toFixed(1)}`).join('')} fill="none" stroke="var(--cold)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {readings.filter((r) => r.level === 'critico').map((r) => <circle key={r.id} cx={x(r.at)} cy={y(r.value_dc)} r="6" fill="var(--bad)" stroke="var(--surface)" strokeWidth="2" />)}
        {point && <><line x1={x(point.at)} x2={x(point.at)} y1={top} y2={height - bottom} stroke="var(--steel-soft)" /><circle cx={x(point.at)} cy={y(point.value_dc)} r="5" fill="var(--cold)" stroke="var(--surface)" strokeWidth="2" /></>}
      </svg>
      {point && (
        <div className="tip" style={{ left: Math.min(width - 60, Math.max(110, x(point.at) + 16)), top: y(point.value_dc) }}>
          <strong>{temp(point.value_dc)}</strong>{dateTime(point.at)}{point.note && <><br />{point.note}</>}
        </div>
      )}
    </div>
  )
}

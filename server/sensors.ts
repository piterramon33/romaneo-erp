import type { Store } from './db.ts'
import { recordTemperature } from './domain/quality.ts'

export interface SensorRoom { id: number; min_dc: number; alert_dc: number }

/** Lectura verosímil para una cámara: ciclo diario suave más ruido, siempre dentro del límite operativo. */
export function plausibleReading(room: SensorRoom, at: Date, random: () => number): number {
  const span = room.alert_dc - room.min_dc
  const hour = at.getTime() / 3600_000
  const wave = Math.sin((hour / 24) * 2 * Math.PI + room.id) * 0.14 + Math.sin(hour * 1.3 + room.id * 2) * 0.08
  return Math.round(room.min_dc + span * (0.52 + wave + (random() - 0.5) * 0.12))
}

/** Reemplaza a los sensores reales en la demostración. Un sensor de verdad llamaría a recordTemperature igual que acá. */
export function startSensors(s: Store, onReading: () => void, everyMs = 5 * 60_000): NodeJS.Timeout {
  return setInterval(() => {
    for (const room of s.all<SensorRoom>('SELECT id, min_dc, alert_dc FROM rooms')) {
      recordTemperature(s, { roomId: room.id, valueDc: plausibleReading(room, s.now(), Math.random), source: 'sensor', userId: null })
    }
    onReading()
  }, everyMs)
}

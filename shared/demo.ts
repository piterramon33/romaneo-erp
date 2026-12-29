import type { Role } from './permissions.ts'

/** Puestos de cobro del salón. */
export const REGISTERS = ['Caja 1', 'Caja 2', 'Caja 3', 'Caja 4'] as const

// Cuentas de demostración, una por rol. Todos los datos son ficticios.
export const DEMO_PASSWORD = 'romaneo-demo'

export const DEMO_ACCOUNTS: { username: string; role: Role; does: string }[] = [
  { username: 'caja', role: 'cajero', does: 'Abre turno, cobra por peso y cierra caja' },
  { username: 'ventas', role: 'vendedor', does: 'Toma pedidos que reservan stock al instante' },
  { username: 'deposito', role: 'deposito', does: 'Recibe, mueve lotes y despacha pedidos' },
  { username: 'produccion', role: 'produccion', does: 'Transforma lotes y registra puntos críticos' },
  { username: 'calidad', role: 'calidad', does: 'Verifica POES, cierra desvíos y retira lotes' },
  { username: 'supervision', role: 'supervisor', does: 'Sigue la planta, anula tickets y ajusta stock' },
  { username: 'admin', role: 'admin', does: 'Ve todo y administra al personal' },
]

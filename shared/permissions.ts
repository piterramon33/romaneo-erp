// Única fuente de verdad de roles y permisos. La usan el servidor (para
// autorizar) y la web (para decidir qué mostrar).

export const ROLES = {
  admin: 'Administración',
  supervisor: 'Supervisión',
  cajero: 'Caja',
  vendedor: 'Ventas',
  deposito: 'Depósito',
  produccion: 'Producción',
  calidad: 'Calidad',
} as const

export type Role = keyof typeof ROLES

export const PERMISSIONS = {
  'tablero.ver': ['admin', 'supervisor', 'cajero', 'vendedor', 'deposito', 'produccion', 'calidad'],
  'caja.operar': ['admin', 'supervisor', 'cajero'],
  'caja.anular': ['admin', 'supervisor'],
  'pedidos.ver': ['admin', 'supervisor', 'cajero', 'vendedor', 'deposito'],
  'pedidos.crear': ['admin', 'supervisor', 'vendedor'],
  'pedidos.preparar': ['admin', 'supervisor', 'deposito'],
  'clientes.ver': ['admin', 'supervisor', 'cajero', 'vendedor'],
  'clientes.editar': ['admin', 'supervisor', 'vendedor'],
  'stock.ver': ['admin', 'supervisor', 'cajero', 'vendedor', 'deposito', 'produccion', 'calidad'],
  'stock.mover': ['admin', 'supervisor', 'deposito'],
  'stock.ajustar': ['admin', 'supervisor'],
  'productos.editar': ['admin', 'supervisor'],
  'recepcion.registrar': ['admin', 'supervisor', 'deposito'],
  'produccion.registrar': ['admin', 'supervisor', 'produccion'],
  'planta.ver': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'trazabilidad.ver': ['admin', 'supervisor', 'vendedor', 'deposito', 'produccion', 'calidad'],
  'trazabilidad.retirar': ['admin', 'calidad'],
  'temperaturas.ver': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'temperaturas.registrar': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'poes.ver': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'poes.registrar': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'poes.verificar': ['admin', 'calidad'],
  'haccp.ver': ['admin', 'supervisor', 'deposito', 'produccion', 'calidad'],
  'haccp.registrar': ['admin', 'supervisor', 'produccion', 'calidad'],
  'desvios.cerrar': ['admin', 'calidad'],
  'personal.ver': ['admin', 'supervisor'],
  'personal.editar': ['admin'],
  'auditoria.ver': ['admin', 'calidad'],
} as const satisfies Record<string, readonly Role[]>

export type Permission = keyof typeof PERMISSIONS

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role)
}

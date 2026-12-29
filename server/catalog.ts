// Datos maestros de la demostración: empresa, personas, clientes y proveedores ficticios.
// Los límites de temperatura y de los puntos críticos son ilustrativos.
import type { Role } from '../shared/permissions.ts'

export const USERS: [name: string, username: string, role: Role, sector: string][] = [
  ['Marina Quiroga', 'admin', 'admin', 'Administración'],
  ['Tomás Echagüe', 'tomas.echague', 'admin', 'Administración'],
  ['Silvia Barrionuevo', 'supervision', 'supervisor', 'Planta'],
  ['Hernán Luque', 'hernan.luque', 'supervisor', 'Planta'],
  ['Noelia Farías', 'noelia.farias', 'supervisor', 'Salón de ventas'],
  ['Camila Ocampo', 'caja', 'cajero', 'Salón de ventas'],
  ['Bruno Salinas', 'bruno.salinas', 'cajero', 'Salón de ventas'],
  ['Julieta Rivas', 'julieta.rivas', 'cajero', 'Salón de ventas'],
  ['Ezequiel Mansilla', 'ezequiel.mansilla', 'cajero', 'Salón de ventas'],
  ['Rocío Paz', 'rocio.paz', 'cajero', 'Salón de ventas'],
  ['Damián Ferreyra', 'ventas', 'vendedor', 'Ventas'],
  ['Lucía Montiel', 'lucia.montiel', 'vendedor', 'Ventas'],
  ['Gastón Arrieta', 'gaston.arrieta', 'vendedor', 'Ventas'],
  ['Paula Cisneros', 'paula.cisneros', 'vendedor', 'Ventas'],
  ['Facundo Neme', 'facundo.neme', 'vendedor', 'Ventas'],
  ['Carolina Bustos', 'carolina.bustos', 'vendedor', 'Ventas'],
  ['Ramiro Toledo', 'ramiro.toledo', 'vendedor', 'Ventas'],
  ['Norma Villagra', 'deposito', 'deposito', 'Cámaras'],
  ['Cristian Ojeda', 'cristian.ojeda', 'deposito', 'Cámaras'],
  ['Walter Sosa', 'walter.sosa', 'deposito', 'Recepción'],
  ['Elena Maidana', 'elena.maidana', 'deposito', 'Expedición'],
  ['Leandro Ponce', 'leandro.ponce', 'deposito', 'Expedición'],
  ['Vanesa Coria', 'vanesa.coria', 'deposito', 'Recepción'],
  ['Matías Roldán', 'matias.roldan', 'deposito', 'Expedición'],
  ['Oscar Medina', 'produccion', 'produccion', 'Desposte'],
  ['Graciela Páez', 'graciela.paez', 'produccion', 'Desposte'],
  ['Iván Carrizo', 'ivan.carrizo', 'produccion', 'Desposte'],
  ['Mónica Heredia', 'monica.heredia', 'produccion', 'Desposte'],
  ['Sergio Almada', 'sergio.almada', 'produccion', 'Elaborados'],
  ['Yamila Godoy', 'yamila.godoy', 'produccion', 'Elaborados'],
  ['Raúl Vergara', 'raul.vergara', 'produccion', 'Elaborados'],
  ['Antonella Brizuela', 'antonella.brizuela', 'produccion', 'Elaborados'],
  ['Pablo Leguizamón', 'pablo.leguizamon', 'produccion', 'Cocción'],
  ['Débora Funes', 'debora.funes', 'produccion', 'Cocción'],
  ['Nicolás Aguada', 'nicolas.aguada', 'produccion', 'Envasado'],
  ['Teresa Luna', 'teresa.luna', 'produccion', 'Envasado'],
  ['Verónica Saldaño', 'calidad', 'calidad', 'Calidad'],
  ['Joaquín Peralta', 'joaquin.peralta', 'calidad', 'Calidad'],
  ['Ailén Zárate', 'ailen.zarate', 'calidad', 'Calidad'],
  ['Federico Moyano', 'federico.moyano', 'calidad', 'Calidad'],
]

export const SUPPLIERS: [name: string, establishment: string][] = [
  ['Ganadera El Chañar', 'Demo 1001'],
  ['Porcinos La Cañada', 'Demo 1002'],
  ['Avícola Tres Lagunas', 'Demo 1003'],
  ['Hacienda Los Molles', 'Demo 1004'],
]

export const CUSTOMERS: [name: string, taxId: string, address: string, channel: 'carniceria' | 'supermercado' | 'gastronomia' | 'distribuidor'][] = [
  ['Carnicería La Esquina', '30-00000001-0', 'Belgrano 412', 'carniceria'],
  ['Carnicería Don Ángel', '30-00000002-0', 'San Martín 1180', 'carniceria'],
  ['Súper Barrio Norte', '30-00000003-0', 'Av. Libertad 2300', 'supermercado'],
  ['Autoservicio El Trébol', '30-00000004-0', 'Mitre 77', 'supermercado'],
  ['Parrilla El Quebracho', '30-00000005-0', 'Ruta 9 km 4', 'gastronomia'],
  ['Restó Doña Elvira', '30-00000006-0', 'Sarmiento 650', 'gastronomia'],
  ['Distribuidora Sierra Chica', '30-00000007-0', 'Parque industrial, lote 14', 'distribuidor'],
  ['Carnicería Los Hermanos', '30-00000008-0', 'Rivadavia 935', 'carniceria'],
  ['Catering Punto Justo', '30-00000009-0', 'Colón 1501', 'gastronomia'],
  ['Mercado San Roque', '30-00000010-0', 'Plaza San Roque, puesto 6', 'supermercado'],
]

type Product = [
  code: string, name: string, species: 'vacuno' | 'porcino' | 'aviar', kind: 'materia_prima' | 'corte' | 'elaborado',
  storage: 'refrigerado' | 'congelado', pesosPerKg: number, shelfDays: number, minKg: number,
]
export const PRODUCTS: Product[] = [
  ['001', 'Media res vacuna', 'vacuno', 'materia_prima', 'refrigerado', 8200, 10, 800],
  ['002', 'Media res porcina', 'porcino', 'materia_prima', 'refrigerado', 4900, 8, 300],
  ['003', 'Pollo entero', 'aviar', 'materia_prima', 'refrigerado', 3600, 7, 150],
  ['101', 'Asado de tira', 'vacuno', 'corte', 'refrigerado', 14500, 21, 120],
  ['102', 'Vacío', 'vacuno', 'corte', 'refrigerado', 16200, 21, 80],
  ['103', 'Bife de chorizo', 'vacuno', 'corte', 'refrigerado', 18900, 21, 60],
  ['104', 'Lomo', 'vacuno', 'corte', 'refrigerado', 23500, 21, 25],
  ['105', 'Nalga', 'vacuno', 'corte', 'refrigerado', 16800, 21, 80],
  ['106', 'Cuadril', 'vacuno', 'corte', 'refrigerado', 16400, 21, 60],
  ['107', 'Paleta', 'vacuno', 'corte', 'refrigerado', 13200, 21, 100],
  ['108', 'Osobuco', 'vacuno', 'corte', 'refrigerado', 9800, 21, 50],
  ['201', 'Bondiola', 'porcino', 'corte', 'refrigerado', 11800, 14, 40],
  ['202', 'Pechito de cerdo', 'porcino', 'corte', 'refrigerado', 9600, 14, 60],
  ['203', 'Carré de cerdo', 'porcino', 'corte', 'refrigerado', 10200, 14, 50],
  ['301', 'Pata y muslo', 'aviar', 'corte', 'refrigerado', 5200, 7, 60],
  ['302', 'Suprema', 'aviar', 'corte', 'refrigerado', 9400, 7, 50],
  ['401', 'Chorizo parrillero', 'porcino', 'elaborado', 'refrigerado', 9900, 10, 60],
  ['402', 'Picada especial', 'vacuno', 'elaborado', 'refrigerado', 12400, 3, 30],
  ['403', 'Hamburguesa congelada', 'vacuno', 'elaborado', 'congelado', 11200, 120, 80],
  ['404', 'Jamón cocido', 'porcino', 'elaborado', 'refrigerado', 15800, 30, 30],
]

export const ROOMS: [name: string, kind: 'refrigerado' | 'congelado' | 'proceso', min: number, alert: number, critical: number][] = [
  ['Cámara 1, medias reses', 'refrigerado', 0, 50, 70],
  ['Cámara 2, cortes vacunos', 'refrigerado', -10, 40, 50],
  ['Cámara 3, cerdo y aves', 'refrigerado', -10, 30, 40],
  ['Cámara 4, elaborados', 'refrigerado', 0, 40, 50],
  ['Cámara 5, congelados', 'congelado', -260, -180, -150],
  ['Sala de desposte', 'proceso', 60, 100, 120],
]

export const POES_TASKS: [sector: string, name: string, phase: 'preoperacional' | 'operacional', weekday: number | null, procedure: string, chemical: string][] = [
  ['Desposte', 'Mesas y tablas de corte', 'preoperacional', null, 'Retirar restos, enjuagar con agua a 45 °C, aplicar detergente y cepillar, enjuagar, desinfectar y dejar escurrir.', 'Detergente alcalino clorado al 2 % y amonio cuaternario a 200 ppm'],
  ['Desposte', 'Sierras y cuchillos', 'preoperacional', null, 'Desarmar la sierra, retirar aserrín de hueso, lavar cada pieza, sumergir los cuchillos en el esterilizador a 82 °C.', 'Detergente alcalino al 2 %'],
  ['Desposte', 'Pisos y desagües', 'preoperacional', null, 'Barrer sólidos, levantar rejillas, lavar de la zona limpia a la sucia y desinfectar los desagües.', 'Hipoclorito de sodio a 400 ppm'],
  ['Elaborados', 'Picadora y embutidora', 'preoperacional', null, 'Cortar energía, desarmar, retirar restos, lavar y desinfectar las partes en contacto con el producto.', 'Detergente alcalino clorado al 2 % y ácido peracético a 150 ppm'],
  ['Elaborados', 'Cutter y amasadora', 'preoperacional', null, 'Cortar energía, retirar cuchillas, lavar cuba y tapa, desinfectar y revisar que no queden restos.', 'Detergente alcalino al 2 % y ácido peracético a 150 ppm'],
  ['Envasado', 'Envasadora al vacío', 'preoperacional', null, 'Limpiar la campana y las barras de sellado con paño descartable. No usar agua a presión.', 'Alcohol al 70 %'],
  ['Recepción', 'Rieles y ganchos', 'preoperacional', null, 'Retirar grasa, lavar los ganchos y sumergirlos en el esterilizador a 82 °C.', 'Desengrasante alcalino al 3 %'],
  ['Desposte', 'Cambio de cuchillos al mediodía', 'operacional', null, 'Reemplazar los cuchillos en uso por un juego esterilizado y limpiar las mesas entre especies.', 'Agua a 82 °C'],
  ['Elaborados', 'Limpieza entre productos', 'operacional', null, 'Retirar restos y enjuagar la línea antes de cambiar de especie o de receta.', 'Amonio cuaternario a 200 ppm'],
  ['Expedición', 'Andén y vehículos de reparto', 'operacional', null, 'Lavar el piso del vehículo, desinfectar y verificar que cierre bien antes de cargar.', 'Amonio cuaternario a 200 ppm'],
  ['Salón de ventas', 'Exhibidoras y balanzas', 'operacional', null, 'Vaciar por sectores, lavar bandejas, desinfectar platos de balanza y manijas.', 'Amonio cuaternario a 200 ppm'],
  ['Cámaras', 'Paredes y evaporadores', 'operacional', 1, 'Mover la mercadería a otra cámara, lavar paredes y bandejas del evaporador, secar antes de volver a cargar.', 'Detergente neutro y amonio cuaternario a 200 ppm'],
]

export const PCCS: [code: string, step: string, hazard: string, measure: string, comparison: 'max' | 'min', limit: number, unit: string, monitoring: string, corrective: string][] = [
  ['PCC 1', 'Enfriado de medias reses', 'Crecimiento de patógenos por enfriado insuficiente', 'Temperatura en el centro de la pieza', 'max', 70, '°C', 'Termómetro de pinche en una pieza de cada lote, antes del desposte', 'Volver a cámara y medir de nuevo a la hora. Calidad decide el destino del lote.'],
  ['PCC 2', 'Cocción', 'Supervivencia de patógenos en el producto cocido', 'Temperatura en el centro del producto', 'min', 720, '°C', 'Sonda en el punto más frío del horno, en cada horneada', 'Extender la cocción hasta alcanzar el límite. Si no se alcanza, decomisar.'],
  ['PCC 3', 'Enfriado después de la cocción', 'Germinación de esporas durante un enfriado lento', 'Temperatura a las 6 horas', 'max', 50, '°C', 'Sonda en una pieza por lote a las 6 horas de terminada la cocción', 'Retener el lote y evaluar tiempo y temperatura acumulados.'],
  ['PCC 4', 'Detección de metales', 'Fragmentos metálicos de sierras y cuchillas', 'Patrones de prueba no detectados', 'max', 0, 'patrones', 'Pasar los patrones ferroso, no ferroso e inoxidable al inicio y al final de cada lote', 'Detener la línea, recalibrar y volver a pasar todo el producto desde el último control correcto.'],
]

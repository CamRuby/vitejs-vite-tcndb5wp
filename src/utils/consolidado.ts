// src/utils/consolidado.ts
// Datos y cálculos del reporte "Consolidado anual" (Reportes).
//
// Reglas (dic 2026):
//  - Una clase CUENTA para el cliente si es "dada" (no cortesía) o es inasistencia tarde
//    (cancelada, no por la academia, cancelado_tarde). Misma regla de Clientes / numeración.
//  - Valor consumido de una clase = valor del plan / total de clases × fracción (duración clase / duración plan).
//  - Honorario causado: misma regla de la cuenta de cobro (getHonorarioPDF en Reportes):
//      dada → honorario_valor o tarifa del profesor; inasistencia → honorario_valor (pendiente = 0);
//      cortesía dada → se paga (baja la utilidad).
//  - Utilidad = consumido − honorarios. Cada clase tiene su profesor, así que en planes con varios
//    profesores la utilidad se reparte sola por clase (utilidad por profesor = suma de sus clases).
//  - Talleres: NO entran en este reporte (dic 2026). Solo planes. INCLUIR_TALLERES = true los vuelve a sumar
//    (mismo cálculo de Inicio → Talleres → Por taller).
//  - Pagos adicionales a profesores (transporte, concierto…): NO se restan de la utilidad de planes;
//    van en una línea aparte.
//  - Los datos financieros confiables empiezan el 1 jun 2026 (CORTE): antes de esa fecha = "sin datos".

import { supabase } from '../supabase'
import { fechasDelTaller } from './utilidadTalleres'

export const CORTE_CONSOLIDADO = '2026-06-01'
export const INCLUIR_TALLERES = false

// ── Tipos ────────────────────────────────────────────────────────────────────
export type Plan = {
  id: string; cliente_id: string; cliente: string; sede_id: string | null; estado: string
  fecha_inicio: string | null; total_clases: number; duracion_min: number; valor_plan: number
  profesor_id: string | null; instrumento: string
}
export type Clase = {
  id: string; contrato_id: string; profesor_id: string | null; fecha: string; estado: string
  es_cortesia: boolean; cancelado_por_academia: boolean; cancelado_tarde: boolean
  duracion_min: number | null; modalidad: string | null; honorario_valor: number | null; sede_id: string | null
}
export type Pago = { contrato_id: string | null; inscripcion_id: string | null; fecha: string; monto: number }
export type Taller = { id: string; nombre: string; tipo: string | null; fecha_unica: string | null; dia_semana: string | null; profesor_id: string | null; sede_id: string | null }
export type Inscripcion = {
  id: string; taller_id: string; cliente_id: string; cliente: string; fecha_inicio: string | null; fecha_fin: string | null
  num_sesiones: number; valor_plan: number; estado: string
}
export type Sesion = { taller_id: string; fecha: string; estado: string; honorario_valor: number | null; profesor_id: string | null }
export type Adicional = { profesor_id: string; sede_id: string | null; mes: string; concepto: string; valor: number }

export type DatosConsolidado = {
  anio: number
  sedes: { id: string; nombre: string }[]
  profesores: Record<string, string>
  planes: Record<string, Plan>
  clases: Clase[]                       // TODAS las clases de los planes relevantes (no solo del año)
  pagosPorPlan: Record<string, number>  // pagado total (cualquier fecha) por plan
  pagosAnio: Pago[]                     // pagos con fecha en el año (dinero recibido)
  sedeDePlanExtra: Record<string, string | null> // sede de planes que solo aparecen por un pago del año
  talleres: Record<string, Taller>
  inscripciones: Inscripcion[]
  pagosPorInscripcion: Record<string, number>
  sesiones: Sesion[]
  adicionales: Adicional[]
  tarifas: any[]
}

// ── Utilidades básicas ───────────────────────────────────────────────────────
export const nombreCliente = (c: any) => c?.nombre || `${c?.nombres || ''} ${c?.apellidos || ''}`.trim() || '—'

/** ¿La fecha entra en los cálculos financieros del año? (dentro del año y desde el corte) */
export function fechaValida(fecha: string | null | undefined, anio: number) {
  if (!fecha) return false
  return fecha.slice(0, 4) === String(anio) && fecha >= CORTE_CONSOLIDADO
}
/** Mes (0-11) sin datos confiables: antes del corte. */
export function mesSinDatos(anio: number, m: number) {
  const ini = `${anio}-${String(m + 1).padStart(2, '0')}-31`
  return ini < CORTE_CONSOLIDADO
}
export const mesDe = (fecha: string) => Number(fecha.slice(5, 7)) - 1

export function cuentaCliente(c: Clase) {
  return (c.estado === 'dada' && !c.es_cortesia) || (c.estado === 'cancelada' && !c.cancelado_por_academia && c.cancelado_tarde)
}
export function fraccion(c: Clase, p: Plan) {
  const durPlan = p.duracion_min || 60
  return parseFloat(((Number(c.duracion_min) || durPlan) / durPlan).toFixed(4))
}
/** Clases tomadas de un plan: misma regla de Clientes (recalcularClasesTomadas): dadas sin cortesía +
 *  inasistencias tarde, cada una por su fracción de duración (una clase de 30 min en plan de 60 = 0,5). */
export function tomadasPlan(clases: Clase[], p: Plan) {
  return parseFloat(clases.filter(cuentaCliente).reduce((t, c) => t + fraccion(c, p), 0).toFixed(2))
}
export function consumoClase(c: Clase, p: Plan | undefined) {
  if (!p || !cuentaCliente(c) || !p.total_clases || !p.valor_plan) return 0
  return (p.valor_plan / p.total_clases) * fraccion(c, p)
}
export function honorarioClase(c: Clase, tarifas: any[]) {
  const esInasistencia = c.estado === 'cancelada' && !c.cancelado_por_academia
  if (c.estado !== 'dada' && !esInasistencia) return 0
  if (c.honorario_valor !== null && c.honorario_valor !== undefined) return Number(c.honorario_valor)
  if (c.estado !== 'dada') return 0 // inasistencia pendiente
  const tp = tarifas.filter((t: any) => t.profesor_id === c.profesor_id)
  const mod = (c.modalidad || 'presencial').toLowerCase()
  const dur = Number(c.duracion_min)
  let t = tp.find((x: any) => x.modalidad?.toLowerCase() === mod && Number(x.duracion_min) === dur)
  if (!t && (mod === 'presencial' || mod === 'virtual'))
    t = tp.find((x: any) => ['presencial', 'virtual'].includes(x.modalidad?.toLowerCase()) && Number(x.duracion_min) === dur)
  return t ? Number(t.valor) : 0
}

// ── Carga ────────────────────────────────────────────────────────────────────
// Trae todas las filas en páginas de 1000. Cada consulta va ordenada por id: sin orden fijo, la base de datos
// puede repetir o saltarse filas entre una página y otra (eso cortaba barras de clientes).
async function todas(q: (desde: number) => any): Promise<any[]> {
  const out: any[] = []
  for (let d = 0; ; d += 1000) {
    const { data, error } = await q(d)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}
async function porLotes(ids: string[], q: (lote: string[], desde: number) => any, tam = 150): Promise<any[]> {
  const out: any[] = []
  for (let i = 0; i < ids.length; i += tam) {
    const lote = ids.slice(i, i + tam)
    out.push(...await todas(d => q(lote, d)))
  }
  return out
}

const SELECT_PLAN = 'id, cliente_id, sede_id, estado, fecha_inicio, total_clases, duracion_min, valor_plan, profesor_id, instrumentos(nombre), clientes(nombre, nombres, apellidos)'
const aPlan = (c: any): Plan => ({
  id: c.id, cliente_id: c.cliente_id, cliente: nombreCliente(c.clientes), sede_id: c.sede_id || null, estado: c.estado || '',
  fecha_inicio: c.fecha_inicio || null, total_clases: Number(c.total_clases || 0), duracion_min: Number(c.duracion_min || 60),
  valor_plan: Number(c.valor_plan || 0), profesor_id: c.profesor_id || null, instrumento: c.instrumentos?.nombre || '',
})

export async function cargarConsolidado(anio: number): Promise<DatosConsolidado> {
  const desde = `${anio}-01-01`, hasta = `${anio}-12-31`

  const [sedes, profs, tarifas, idsClasesAnio, planesIniciados, planesActivos, pagosAnio, talleresRaw, inscRaw, sesionesRaw, adicionalesRaw] = await Promise.all([
    supabase.from('sedes').select('id, nombre').order('nombre').then((r: any) => r.data || []),
    supabase.from('profesores').select('id, nombre').then((r: any) => r.data || []),
    supabase.from('profesor_tarifas').select('profesor_id, modalidad, duracion_min, valor').eq('taller_grupal', false).then((r: any) => r.data || []),
    todas(d => supabase.from('clases').select('contrato_id').gte('fecha', desde).lte('fecha', hasta).order('id').range(d, d + 999)),
    todas(d => supabase.from('contratos').select(SELECT_PLAN).gte('fecha_inicio', desde).lte('fecha_inicio', hasta).order('id').range(d, d + 999)),
    todas(d => supabase.from('contratos').select(SELECT_PLAN).eq('estado', 'activo').lte('fecha_inicio', hasta).order('id').range(d, d + 999)),
    todas(d => supabase.from('pagos').select('contrato_id, inscripcion_id, fecha, monto').gte('fecha', desde).lt('fecha', `${anio + 1}-01-01`).order('id').range(d, d + 999)),
    !INCLUIR_TALLERES ? Promise.resolve([] as any[]) : todas(d => supabase.from('talleres').select('id, nombre, tipo, fecha_unica, dia_semana, profesor_id, salones(sede_id)').order('id').range(d, d + 999)),
    !INCLUIR_TALLERES ? Promise.resolve([] as any[]) : todas(d => supabase.from('taller_inscripciones')
      .select('id, taller_id, cliente_id, fecha_inicio, fecha_fin, num_sesiones, valor_plan, estado, clientes(nombre, nombres, apellidos)')
      .lte('fecha_inicio', hasta).or(`fecha_fin.gte.${desde},fecha_fin.is.null`).order('id').range(d, d + 999)),
    !INCLUIR_TALLERES ? Promise.resolve([] as any[]) : todas(d => supabase.from('taller_sesiones').select('taller_id, fecha, estado, honorario_valor, profesor_id').gte('fecha', desde).lte('fecha', hasta).order('id').range(d, d + 999)),
    todas(d => supabase.from('profesor_pagos_adicionales').select('profesor_id, sede_id, mes, concepto, valor').gte('mes', `${anio}-01`).lte('mes', `${anio}-12-31`).order('id').range(d, d + 999)),
  ])

  // Planes relevantes: con clases en el año, iniciados en el año o activos
  const planes: Record<string, Plan> = {}
  ;[...planesIniciados, ...planesActivos].forEach((c: any) => { planes[c.id] = aPlan(c) })
  const faltan = [...new Set(idsClasesAnio.map((c: any) => c.contrato_id).filter((id: string) => id && !planes[id]))] as string[]
  if (faltan.length) {
    const extra = await porLotes(faltan, (l, d) => supabase.from('contratos').select(SELECT_PLAN).in('id', l).order('id').range(d, d + 999))
    extra.forEach((c: any) => { planes[c.id] = aPlan(c) })
  }
  const idsPlanes = Object.keys(planes)

  // Todas las clases de esos planes (para "18/40", días sin clase y barras)
  const clasesRaw = await porLotes(idsPlanes, (l, d) => supabase.from('clases')
    .select('id, contrato_id, profesor_id, fecha, estado, es_cortesia, cancelado_por_academia, cancelado_tarde, duracion_min, modalidad, honorario_valor, salones(sede_id)')
    .in('contrato_id', l).order('id').range(d, d + 999))
  const clases: Clase[] = clasesRaw.map((c: any) => ({
    id: c.id, contrato_id: c.contrato_id, profesor_id: c.profesor_id || null, fecha: (c.fecha || '').slice(0, 10), estado: c.estado,
    es_cortesia: !!c.es_cortesia, cancelado_por_academia: !!c.cancelado_por_academia, cancelado_tarde: !!c.cancelado_tarde,
    duracion_min: c.duracion_min ?? null, modalidad: c.modalidad || null,
    honorario_valor: c.honorario_valor === null || c.honorario_valor === undefined ? null : Number(c.honorario_valor),
    sede_id: c.salones?.sede_id || planes[c.contrato_id]?.sede_id || null,
  }))

  // Pagado por plan (cualquier fecha)
  const pagosPlanes = await porLotes(idsPlanes, (l, d) => supabase.from('pagos').select('contrato_id, monto').in('contrato_id', l).order('id').range(d, d + 999))
  const pagosPorPlan: Record<string, number> = {}
  pagosPlanes.forEach((p: any) => { pagosPorPlan[p.contrato_id] = (pagosPorPlan[p.contrato_id] || 0) + Number(p.monto || 0) })

  // Sede de planes que solo aparecen por un pago del año
  const sinSede = [...new Set(pagosAnio.map((p: any) => p.contrato_id).filter((id: string) => id && !planes[id]))] as string[]
  const sedeDePlanExtra: Record<string, string | null> = {}
  if (sinSede.length) {
    const r = await porLotes(sinSede, (l, d) => supabase.from('contratos').select('id, sede_id').in('id', l).order('id').range(d, d + 999))
    r.forEach((c: any) => { sedeDePlanExtra[c.id] = c.sede_id || null })
  }

  // Talleres
  const talleres: Record<string, Taller> = {}
  talleresRaw.forEach((t: any) => {
    talleres[t.id] = { id: t.id, nombre: t.nombre || '—', tipo: t.tipo || null, fecha_unica: t.fecha_unica || null, dia_semana: t.dia_semana || null, profesor_id: t.profesor_id || null, sede_id: t.salones?.sede_id || null }
  })
  const inscripciones: Inscripcion[] = inscRaw.map((i: any) => ({
    id: i.id, taller_id: i.taller_id, cliente_id: i.cliente_id, cliente: nombreCliente(i.clientes),
    fecha_inicio: i.fecha_inicio || null, fecha_fin: i.fecha_fin || null, num_sesiones: Number(i.num_sesiones || 0),
    valor_plan: Number(i.valor_plan || 0), estado: i.estado || '',
  }))
  const pagosIns = await porLotes(inscripciones.map(i => i.id), (l, d) => supabase.from('pagos').select('inscripcion_id, monto').in('inscripcion_id', l).order('id').range(d, d + 999))
  const pagosPorInscripcion: Record<string, number> = {}
  pagosIns.forEach((p: any) => { pagosPorInscripcion[p.inscripcion_id] = (pagosPorInscripcion[p.inscripcion_id] || 0) + Number(p.monto || 0) })

  const profesores: Record<string, string> = {}
  profs.forEach((p: any) => { profesores[p.id] = p.nombre })

  return {
    anio, sedes, profesores, planes, clases, pagosPorPlan,
    pagosAnio: pagosAnio.filter((p: any) => INCLUIR_TALLERES || p.contrato_id).map((p: any) => ({ contrato_id: p.contrato_id || null, inscripcion_id: p.inscripcion_id || null, fecha: (p.fecha || '').slice(0, 10), monto: Number(p.monto || 0) })),
    sedeDePlanExtra, talleres, inscripciones, pagosPorInscripcion,
    sesiones: sesionesRaw.map((s: any) => ({ taller_id: s.taller_id, fecha: (s.fecha || '').slice(0, 10), estado: s.estado, honorario_valor: s.honorario_valor ?? null, profesor_id: s.profesor_id || null })),
    adicionales: adicionalesRaw.map((a: any) => ({ profesor_id: a.profesor_id, sede_id: a.sede_id || null, mes: String(a.mes || '').slice(0, 7), concepto: a.concepto || '', valor: Number(a.valor || 0) })),
    tarifas,
  }
}

// ── Talleres por mes ─────────────────────────────────────────────────────────
// Misma regla de utils/utilidadTalleres (ingreso repartido entre las fechas del taller en el periodo
// de cada inscripción; honorarios = sesiones dadas), pero siempre por mes (también vacacionales).
export function tallerPorMes(t: Taller, ins: Inscripcion[], ses: Sesion[]): Record<string, { ingreso: number; honorarios: number }> {
  const out: Record<string, { ingreso: number; honorarios: number }> = {}
  const f = (mes: string) => (out[mes] ||= { ingreso: 0, honorarios: 0 })
  ins.forEach(i => {
    if (!i.valor_plan || !i.fecha_inicio) return
    const fechas = fechasDelTaller(t, i.fecha_inicio, i.fecha_fin || i.fecha_inicio)
    if (!fechas.length) { f(i.fecha_inicio.slice(0, 7)).ingreso += i.valor_plan; return }
    fechas.forEach(fe => { f(fe.slice(0, 7)).ingreso += i.valor_plan / fechas.length })
  })
  ses.forEach(s => { if (s.estado === 'dada') f(s.fecha.slice(0, 7)).honorarios += Number(s.honorario_valor || 0) })
  return out
}
const mesValido = (mes: string, anio: number) => mes.slice(0, 4) === String(anio) && `${mes}-31` >= CORTE_CONSOLIDADO

// ── Agregados del resumen ejecutivo ──────────────────────────────────────────
export type Serie = number[] // 12 meses
const vacia = (): Serie => Array(12).fill(0)

export type FilaSede = {
  sede_id: string
  planesN: Serie; planesValor: Serie; talleresN: Serie; talleresValor: Serie; recibido: Serie
  activos: Serie; consumido: Serie; honorarios: Serie; utilidad: Serie
  tallerIngreso: Serie; tallerHonorarios: Serie; tallerUtilidad: Serie
  adicionales: Serie
}
export function filaVacia(sede_id: string): FilaSede {
  return {
    sede_id, planesN: vacia(), planesValor: vacia(), talleresN: vacia(), talleresValor: vacia(), recibido: vacia(),
    activos: vacia(), consumido: vacia(), honorarios: vacia(), utilidad: vacia(),
    tallerIngreso: vacia(), tallerHonorarios: vacia(), tallerUtilidad: vacia(), adicionales: vacia(),
  }
}

/** Resumen por sede y mes. profesorId (opcional): solo lo que dio ese profesor. */
export function resumenPorSede(D: DatosConsolidado, profesorId = ''): Record<string, FilaSede> {
  const A = D.anio
  const res: Record<string, FilaSede> = {}
  const F = (sede: string | null) => (res[sede || 'sin_sede'] ||= filaVacia(sede || 'sin_sede'))

  // 1. Planes iniciados (vendidos) — no dependen del profesor salvo que se filtre por el profesor principal del plan
  Object.values(D.planes).forEach(p => {
    if (!fechaValida(p.fecha_inicio, A)) return
    if (profesorId && p.profesor_id !== profesorId) return
    const m = mesDe(p.fecha_inicio!)
    F(p.sede_id).planesN[m] += 1
    F(p.sede_id).planesValor[m] += p.valor_plan
  })
  D.inscripciones.forEach(i => {
    if (!fechaValida(i.fecha_inicio, A)) return
    const t = D.talleres[i.taller_id]
    if (profesorId && t?.profesor_id !== profesorId) return
    const m = mesDe(i.fecha_inicio!)
    F(t?.sede_id || null).talleresN[m] += 1
    F(t?.sede_id || null).talleresValor[m] += i.valor_plan
  })
  // Dinero recibido (todo lo que entró en el mes)
  if (!profesorId) {
    const sedeIns: Record<string, string | null> = {}
    D.inscripciones.forEach(i => { sedeIns[i.id] = D.talleres[i.taller_id]?.sede_id || null })
    D.pagosAnio.forEach(p => {
      if (!fechaValida(p.fecha, A)) return
      const sede = p.contrato_id ? (D.planes[p.contrato_id]?.sede_id ?? D.sedeDePlanExtra[p.contrato_id] ?? null)
        : p.inscripcion_id ? (sedeIns[p.inscripcion_id] ?? null) : null
      F(sede).recibido[mesDe(p.fecha)] += p.monto
    })
  }

  // 2. Planes activos: consumo, honorarios y utilidad por clase
  const activos: Record<string, Set<string>[]> = {}
  D.clases.forEach(c => {
    if (!fechaValida(c.fecha, A)) return
    if (profesorId && c.profesor_id !== profesorId) return
    const p = D.planes[c.contrato_id]
    const con = consumoClase(c, p)
    const hon = honorarioClase(c, D.tarifas)
    if (!con && !hon && !cuentaCliente(c)) return
    const m = mesDe(c.fecha)
    const f = F(c.sede_id)
    f.consumido[m] += con; f.honorarios[m] += hon; f.utilidad[m] += con - hon
    const k = c.sede_id || 'sin_sede'
    ;(activos[k] ||= Array.from({ length: 12 }, () => new Set<string>()))[m].add(c.contrato_id)
  })
  Object.entries(activos).forEach(([k, meses]) => meses.forEach((s, m) => { F(k === 'sin_sede' ? null : k).activos[m] = s.size }))

  // Talleres: ingreso repartido por fechas, honorarios de sesiones dadas
  const insPorTaller: Record<string, Inscripcion[]> = {}
  D.inscripciones.forEach(i => { (insPorTaller[i.taller_id] ||= []).push(i) })
  const sesPorTaller: Record<string, Sesion[]> = {}
  D.sesiones.forEach(s => { (sesPorTaller[s.taller_id] ||= []).push(s) })
  Object.values(D.talleres).forEach(t => {
    if (profesorId && t.profesor_id !== profesorId) return
    const ins = insPorTaller[t.id] || [], ses = sesPorTaller[t.id] || []
    if (!ins.length && !ses.length) return
    Object.entries(tallerPorMes(t, ins, ses)).forEach(([mes, v]) => {
      if (!mesValido(mes, A)) return
      const m = Number(mes.slice(5, 7)) - 1
      const f = F(t.sede_id)
      f.tallerIngreso[m] += v.ingreso; f.tallerHonorarios[m] += v.honorarios; f.tallerUtilidad[m] += v.ingreso - v.honorarios
    })
  })

  // Pagos adicionales (aparte)
  D.adicionales.forEach(a => {
    if (profesorId && a.profesor_id !== profesorId) return
    if (!mesValido(a.mes, A)) return
    F(a.sede_id).adicionales[Number(a.mes.slice(5, 7)) - 1] += a.valor
  })
  return res
}

/** Planes activos DISTINTOS en el año (un plan activo varios meses cuenta una sola vez), por sede y total. */
export function activosEnAnio(D: DatosConsolidado, profesorId = ''): { porSede: Record<string, number>; total: number } {
  const porSede: Record<string, Set<string>> = {}, todos = new Set<string>()
  D.clases.forEach(c => {
    if (!fechaValida(c.fecha, D.anio)) return
    if (profesorId && c.profesor_id !== profesorId) return
    if (!consumoClase(c, D.planes[c.contrato_id]) && !honorarioClase(c, D.tarifas) && !cuentaCliente(c)) return
    ;(porSede[c.sede_id || 'sin_sede'] ||= new Set()).add(c.contrato_id)
    todos.add(c.contrato_id)
  })
  const out: Record<string, number> = {}
  Object.entries(porSede).forEach(([k, s]) => { out[k] = s.size })
  return { porSede: out, total: todos.size }
}

export function sumarFilas(filas: FilaSede[], id = 'total'): FilaSede {
  const t = filaVacia(id)
  filas.forEach(f => (Object.keys(t) as (keyof FilaSede)[]).forEach(k => {
    if (k === 'sede_id') return
    ;(t[k] as Serie).forEach((_, m) => { (t[k] as Serie)[m] += (f[k] as Serie)[m] })
  }))
  return t
}
export const total = (s: Serie) => s.reduce((a, b) => a + b, 0)

// ── Utilidad por profesor (planes + talleres) ────────────────────────────────
export type FilaProfesor = { profesor_id: string; consumido: Serie; honorarios: Serie; utilidad: Serie; clases: Serie }
export function resumenPorProfesor(D: DatosConsolidado, sedeId = ''): FilaProfesor[] {
  const A = D.anio
  const res: Record<string, FilaProfesor> = {}
  const F = (id: string) => (res[id] ||= { profesor_id: id, consumido: vacia(), honorarios: vacia(), utilidad: vacia(), clases: vacia() })
  D.clases.forEach(c => {
    if (!fechaValida(c.fecha, A) || !c.profesor_id) return
    if (sedeId && c.sede_id !== sedeId) return
    const con = consumoClase(c, D.planes[c.contrato_id]), hon = honorarioClase(c, D.tarifas)
    if (!con && !hon && !cuentaCliente(c)) return
    const m = mesDe(c.fecha), f = F(c.profesor_id)
    f.consumido[m] += con; f.honorarios[m] += hon; f.utilidad[m] += con - hon
    if (c.estado === 'dada') f.clases[m] += 1
  })
  const insPorTaller: Record<string, Inscripcion[]> = {}
  D.inscripciones.forEach(i => { (insPorTaller[i.taller_id] ||= []).push(i) })
  const sesPorTaller: Record<string, Sesion[]> = {}
  D.sesiones.forEach(s => { (sesPorTaller[s.taller_id] ||= []).push(s) })
  Object.values(D.talleres).forEach(t => {
    if (!t.profesor_id || (sedeId && t.sede_id !== sedeId)) return
    Object.entries(tallerPorMes(t, insPorTaller[t.id] || [], sesPorTaller[t.id] || [])).forEach(([mes, v]) => {
      if (!mesValido(mes, A)) return
      const m = Number(mes.slice(5, 7)) - 1, f = F(t.profesor_id!)
      f.consumido[m] += v.ingreso; f.honorarios[m] += v.honorarios; f.utilidad[m] += v.ingreso - v.honorarios
    })
  })
  return Object.values(res)
}

// ── Planes más vendidos ──────────────────────────────────────────────────────
export type FilaVendidos = { clave: string; orden: number; porSede: Record<string, { n: number; valor: number }> }
export function planesMasVendidos(D: DatosConsolidado, porDuracion: boolean): FilaVendidos[] {
  const res: Record<string, FilaVendidos> = {}
  Object.values(D.planes).forEach(p => {
    if (!fechaValida(p.fecha_inicio, D.anio)) return
    const clave = `${p.total_clases} clases${porDuracion ? ` · ${p.duracion_min} min` : ''}`
    const r = (res[clave] ||= { clave, orden: p.total_clases * 1000 + (porDuracion ? p.duracion_min : 0), porSede: {} })
    const s = (r.porSede[p.sede_id || 'sin_sede'] ||= { n: 0, valor: 0 })
    s.n += 1; s.valor += p.valor_plan
  })
  return Object.values(res).sort((a, b) => b.orden - a.orden)
}

// ── Vista por sede: un registro por cliente ──────────────────────────────────
export type Barra = { inicio: string; fin: string; tipo: 'plan' | 'taller'; vigente: boolean; etiqueta: string; detalle: string }
export type FilaCliente = {
  id: string; nombre: string
  diasSinClase: number | null; ultimaClase: string | null
  clasesDadas: number; clasesContratadas: number; inasistencias: number
  comprado: number; pagado: number; saldo: number; sinValor: boolean
  consumido: number; honorarios: number; utilidad: number
  clasesConProfesor: number; pctProfesor: number
  tienePlanActivo: boolean
  ultimoPlanClases: number   // tamaño del plan más reciente (para filtrar 40, 20, 16…)
  barras: Barra[]
  planes: DetallePlan[]; talleres: DetalleTaller[]
}
export type DetallePlan = {
  id: string; inicio: string | null; fin: string | null; plan: string; estado: string; valor: number; pagado: number
  dadas: number; total: number; consumido: number; honorarios: number; utilidad: number; profesores: string
}
export type DetalleTaller = { id: string; nombre: string; inicio: string | null; fin: string | null; valor: number; pagado: number; estado: string }

function hoyISO() {
  const h = new Date()
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`
}

export function clientesDeSede(D: DatosConsolidado, sedeId: string, profesorId = ''): FilaCliente[] {
  const A = D.anio, hoy = hoyISO()
  const clasesPorPlan: Record<string, Clase[]> = {}
  D.clases.forEach(c => { (clasesPorPlan[c.contrato_id] ||= []).push(c) })

  const porCliente: Record<string, { nombre: string; planes: Plan[]; ins: Inscripcion[] }> = {}
  Object.values(D.planes).forEach(p => {
    if (p.sede_id !== sedeId) return
    // relevante en el año: iniciado en el año, activo, o con clases en el año
    const cl = clasesPorPlan[p.id] || []
    const enAnio = (p.fecha_inicio || '').slice(0, 4) === String(A) || cl.some(c => c.fecha.slice(0, 4) === String(A))
      || (p.estado === 'activo' && (p.fecha_inicio || '') <= `${A}-12-31`)
    if (!enAnio) return
    ;(porCliente[p.cliente_id] ||= { nombre: p.cliente, planes: [], ins: [] }).planes.push(p)
  })
  D.inscripciones.forEach(i => {
    if (D.talleres[i.taller_id]?.sede_id !== sedeId) return
    ;(porCliente[i.cliente_id] ||= { nombre: i.cliente, planes: [], ins: [] }).ins.push(i)
  })

  const filas: FilaCliente[] = []
  Object.entries(porCliente).forEach(([cid, g]) => {
    const todas = g.planes.flatMap(p => clasesPorPlan[p.id] || [])
    const mias = profesorId ? todas.filter(c => c.profesor_id === profesorId) : todas
    if (profesorId && !mias.some(c => c.fecha.slice(0, 4) === String(A))) return

    const dadas = mias.filter(c => c.estado === 'dada')
    const ultimaClase = dadas.map(c => c.fecha).sort().pop() || null
    const diasSinClase = ultimaClase ? Math.floor((new Date(hoy + 'T12:00:00').getTime() - new Date(ultimaClase + 'T12:00:00').getTime()) / 86400000) : null

    let consumido = 0, honorarios = 0, inasistencias = 0
    mias.forEach(c => {
      if (!fechaValida(c.fecha, A)) return
      const con = consumoClase(c, D.planes[c.contrato_id]), hon = honorarioClase(c, D.tarifas)
      consumido += con; honorarios += hon
      if (c.estado === 'cancelada' && !c.cancelado_por_academia && c.cancelado_tarde) inasistencias += 1
    })

    // Comprado / pagado: planes y talleres iniciados en el año (desde el corte)
    let comprado = 0, pagado = 0, saldo = 0, sinValor = false
    g.planes.forEach(p => {
      if (!fechaValida(p.fecha_inicio, A)) return
      const pg = D.pagosPorPlan[p.id] || 0
      comprado += p.valor_plan; pagado += pg; saldo += Math.max(0, p.valor_plan - pg)
      if (!p.valor_plan) sinValor = true
    })
    g.ins.forEach(i => {
      if (!fechaValida(i.fecha_inicio, A)) return
      const pg = D.pagosPorInscripcion[i.id] || 0
      comprado += i.valor_plan; pagado += pg; saldo += Math.max(0, i.valor_plan - pg)
      if (!i.valor_plan) sinValor = true
    })

    const dadasAnio = (lista: Clase[]) => lista.filter(c => c.estado === 'dada' && c.fecha.slice(0, 4) === String(A)).length
    const barras: Barra[] = []
    const planesDet: DetallePlan[] = g.planes
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''))
      .map(p => {
        const cl = (clasesPorPlan[p.id] || []).filter(c => c.estado !== 'aplazada')
        const fechas = cl.map(c => c.fecha).sort()
        const inicio = p.fecha_inicio || fechas[0] || null
        const fin = fechas[fechas.length - 1] || inicio
        const vigente = p.estado === 'activo'
        if (inicio) barras.push({ inicio, fin: fin || inicio, tipo: 'plan', vigente, etiqueta: `${p.total_clases} cl`, detalle: `${p.instrumento || 'Plan'} · ${p.total_clases} clases · ${p.duracion_min} min · ${inicio} a ${fin}` })
        let con = 0, hon = 0
        const porProf: Record<string, number> = {}
        cl.forEach(c => {
          if (c.estado === 'dada' && c.profesor_id) porProf[c.profesor_id] = (porProf[c.profesor_id] || 0) + 1
          if (!fechaValida(c.fecha, A)) return
          if (profesorId && c.profesor_id !== profesorId) return
          con += consumoClase(c, p); hon += honorarioClase(c, D.tarifas)
        })
        const totDadas = Object.values(porProf).reduce((a, b) => a + b, 0)
        const profesores = Object.entries(porProf).sort((a, b) => b[1] - a[1])
          .map(([id, n]) => `${D.profesores[id] || '—'}${Object.keys(porProf).length > 1 ? ` ${Math.round(n * 100 / totDadas)}%` : ''}`).join(', ')
        return {
          id: p.id, inicio, fin, plan: `${p.instrumento ? p.instrumento + ' · ' : ''}${p.total_clases} clases · ${p.duracion_min} min`,
          estado: p.estado, valor: p.valor_plan, pagado: D.pagosPorPlan[p.id] || 0,
          dadas: tomadasPlan(cl, p), total: p.total_clases,
          consumido: con, honorarios: hon, utilidad: con - hon, profesores: profesores || '—',
        }
      })
    const talleresDet: DetalleTaller[] = g.ins.map(i => {
      const t = D.talleres[i.taller_id]
      const inicio = i.fecha_inicio, fin = i.fecha_fin || i.fecha_inicio
      const vigente = i.estado === 'activo' && (!i.fecha_fin || i.fecha_fin >= hoy)
      if (inicio) barras.push({ inicio, fin: fin || inicio, tipo: 'taller', vigente, etiqueta: 'T', detalle: `Taller ${t?.nombre || ''} · ${inicio} a ${fin}` })
      return { id: i.id, nombre: t?.nombre || '—', inicio, fin, valor: i.valor_plan, pagado: D.pagosPorInscripcion[i.id] || 0, estado: i.estado }
    })

    const dadasTodas = dadasAnio(todas)
    const conProf = profesorId ? dadasAnio(mias) : 0
    filas.push({
      id: cid, nombre: g.nombre, diasSinClase, ultimaClase,
      clasesDadas: parseFloat(g.planes.reduce((s, p) => s + tomadasPlan(clasesPorPlan[p.id] || [], p), 0).toFixed(2)),
      tienePlanActivo: g.planes.some(p => p.estado === 'activo'),
      clasesContratadas: g.planes.reduce((s, p) => s + p.total_clases, 0),
      inasistencias, comprado, pagado, saldo, sinValor,
      consumido, honorarios, utilidad: consumido - honorarios,
      clasesConProfesor: conProf, pctProfesor: dadasTodas > 0 ? Math.round(conProf * 100 / dadasTodas) : 0,
      ultimoPlanClases: g.planes.length ? g.planes[g.planes.length - 1].total_clases : 0,   // g.planes ya va ordenado por fecha de inicio
      barras, planes: planesDet, talleres: talleresDet,
    })
  })
  return filas
}

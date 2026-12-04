import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '../supabase'
import { patronSinTildes } from '../utils/busqueda'
import { auditar } from '../auditoria'
import { resolverInasistenciaATiempo, recalcularTomadasPlan } from '../utils/inasistencias'
import { calcularNumeracion } from '../utils/numeracionClases'
import { hoyLocal } from '../utils/accionesPago'
import ModalAplazar from './ModalAplazar'
import { semanasSeguidas, claveSlot, fechaMinimaHistorial, MAX_SEMANAS } from '../utils/semanasSeguidas'
const TEAL = '#1a8a8a'
const TEAL_LIGHT = '#e8f5f5'
const TEAL_MID = '#b2d8d8'
const ROW_H = 20  

const TALLER_BG     = '#f3e8ff'
const TALLER_COLOR  = '#7c3aed'
const TALLER_BORDER = '#d8b4fe'

const HORAS = Array.from({ length: 57 }, (_, i) => {
  const totalMin = 7 * 60 + i * 15
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
})

const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const DIAS_LARGO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
const DURACIONES = ['30', '45', '60', '90', '120']
// Talleres: además pueden durar 3 horas (ej. vacacionales)
const DURACIONES_TALLER = [...DURACIONES, '180']
const MODALIDADES_CLASE = ['presencial', 'virtual', 'domicilio'] as const

const DIA_NUM: Record<string, number> = {
  'domingo': 0, 'lunes': 1, 'martes': 2, 'miércoles': 3, 'jueves': 4, 'viernes': 5, 'sábado': 6
}
function formatFecha(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseFechaLocal(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function getFechasSemana(fechaBase: Date) {
  const dia = fechaBase.getDay()
  const diff = dia === 0 ? -6 : 1 - dia
  const lunes = new Date(fechaBase)
  lunes.setDate(fechaBase.getDate() + diff)
  return DIAS.map((_, i) => {
    const d = new Date(lunes)
    d.setDate(lunes.getDate() + i)
    return d
  })
}

function formatFechaMostrar(d: Date): string {
  return `${d.getDate()} de ${MESES[d.getMonth()]}`
}

function formatFechaLarga(d: Date): string {
  const nombreDia = DIAS_LARGO[d.getDay()]
  const cap = nombreDia.charAt(0).toUpperCase() + nombreDia.slice(1)
  return `${cap}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`
}

function horaAMinutos(hora: string): number {
  const parts = (hora || '').split(':').map(Number)
  return (parts[0] || 0) * 60 + (parts[1] || 0)
}

function esPasado(fechaStr: string): boolean {
  return fechaStr < formatFecha(new Date())
}
function esBloqueada(clase: any): boolean {
  return clase?.estado === 'dada'
}
// Inasistencia resuelta con 0% (= cancelación a tiempo, honorario $0): no cuenta al cliente ni se paga → se puede borrar
function esCeroATiempo(c: any): boolean {
  return c?.estado === 'cancelada' && !c.cancelado_por_academia && !c.cancelado_tarde
    && c.honorario_valor !== null && c.honorario_valor !== undefined && Number(c.honorario_valor) === 0
}

const fieldStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', border: `1px solid ${TEAL_MID}`,
  borderRadius: '8px', fontSize: '14px', boxSizing: 'border-box'
}
const labelStyle: React.CSSProperties = {
  display: 'block', fontWeight: '500', fontSize: '13px', marginBottom: '5px', color: '#555'
}
// Estilos compactos de la ventana "Editar clase" (pensados para celular)
const fieldCompacto: React.CSSProperties = { ...fieldStyle, padding: '7px 9px', fontSize: '14px', minWidth: 0 }
const labelCompacto: React.CSSProperties = { display: 'block', fontWeight: '600', fontSize: '11px', marginBottom: '3px', color: '#6b7280' }
// Dos columnas que se apilan solas si la pantalla es muy angosta
const filaDoble: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '8px', marginBottom: '10px' }

// ── FIX 5: removed duplicate cancelada condition ──
// Color de la etiqueta "N sem" (semanas seguidas en el mismo horario) y del aviso de clase recurrente
const RECURRENTE_COLOR = '#db2777'

function getColorEstado(estado: string, revision?: boolean) {
  if (revision) return { bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' }
  switch (estado) {
    case 'programada': return { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' }
    case 'confirmada': return { bg: '#dcfce7', color: '#166534', border: '#bbf7d0' }
    case 'dada':       return { bg: '#fefce8', color: '#854d0e', border: '#fde68a' }
    case 'cancelada':  return { bg: '#fee2e2', color: '#991b1b', border: '#fecaca' }
    default:           return { bg: '#f8fafc', color: '#64748b', border: '#e2e8f0' }
  }
}

export default function Horarios() {
  const [vista, setVista] = useState<'semana' | 'dia'>('dia')
  const [fechaBase, setFechaBase] = useState(new Date())
  const [diaSeleccionado, setDiaSeleccionado] = useState(new Date())
  const [sedeSeleccionada, setSedeSeleccionada] = useState('')
  const [filtroProfesorId, setFiltroProfesorId] = useState('')
  const [sedes, setSedes] = useState<any[]>([])
  const [salones, setSalones] = useState<any[]>([])
  const [profesores, setProfesores] = useState<any[]>([])
  const [clases, setClases] = useState<any[]>([])
  const [talleres, setTalleres] = useState<any[]>([])
  const [inscritosPorTaller, setInscritosPorTaller] = useState<Record<string, number>>({})
  const [cargando, setCargando] = useState(false)

  const [tipoModal, setTipoModal] = useState<'clase' | 'taller'>('clase')
  const [modalAbierto, setModalAbierto] = useState(false)
  const [slotSeleccionado, setSlotSeleccionado] = useState<any>(null)

  const [busquedaCliente, setBusquedaCliente] = useState('')
  const [clientesBuscados, setClientesBuscados] = useState<any[]>([])
  const [clienteSeleccionado, setClienteSeleccionado] = useState<any>(null)
  const [contratos, setContratos] = useState<any[]>([])
  // Mientras se cargan los planes del cliente no se muestra "Sin plan activo" (evita renovar por error)
  const [cargandoContratos, setCargandoContratos] = useState(false)
  const [contratoSeleccionado, setContratoSeleccionado] = useState<any>(null)
  const [duracion, setDuracion] = useState('60')
  const [profesorId, setProfesorId] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const [recurrente, setRecurrente] = useState(false)
  // Semanas seguidas en el mismo día y hora, por clase (etiqueta rosada ↻)
  const [semanasMap, setSemanasMap] = useState<Record<string, number>>({})
  const [fechaFinRecurrencia, setFechaFinRecurrencia] = useState(`${new Date().getFullYear()}-12-31`)
  const [avisoCrear, setAvisoCrear] = useState<string[]>([])
  const [confirmarSedeDiferente, setConfirmarSedeDiferente] = useState(false)
  const [modalidadClase, setModalidadClase] = useState<'presencial' | 'virtual' | 'domicilio'>('presencial')

  const [tallerNombre, setTallerNombre] = useState('')
  const [tallerProfesorId, setTallerProfesorId] = useState('')
  const [tallerDuracion, setTallerDuracion] = useState('60')
  const [tallerValor, setTallerValor] = useState('')
  const [tallerError, setTallerError] = useState('')
  const [tallerGuardando, setTallerGuardando] = useState(false)
  const [tallerVacacional, setTallerVacacional] = useState(false)
  const [tallerFechaFin, setTallerFechaFin] = useState('')

  const [modalVerTaller, setModalVerTaller] = useState(false)
  const [tallerViendo, setTallerViendo] = useState<any>(null)
  const [sesionesEstadoMap, setSesionesEstadoMap] = useState<Record<string, string>>({})
  const [sesionesHoraMap, setSesionesHoraMap] = useState<Record<string, string>>({})
  const [sesionesSalonMap, setSesionesSalonMap] = useState<Record<string, string>>({})
  const [sesionFechaOverride, setSesionFechaOverride] = useState('')
  const [sesionHoraOverride, setSesionHoraOverride] = useState('')
  const [sesionSalonOverride, setSesionSalonOverride] = useState('')
  const [inscritosDelTaller, setInscritosDelTaller] = useState<any[]>([])
  const [sesionActual, setSesionActual] = useState<any>(null)
  const [asistenciasSesion, setAsistenciasSesion] = useState<Record<string, boolean | null>>({})
  const [confirmacionesSesion, setConfirmacionesSesion] = useState<Set<string>>(new Set())
  const [guardandoConfirmacion, setGuardandoConfirmacion] = useState(false)
  const [guardandoAsistencia, setGuardandoAsistencia] = useState(false)
  const [fechaSesionViendo, setFechaSesionViendo] = useState<string>('')
  const [guardandoSesion, setGuardandoSesion] = useState(false)
  const [modoEdicionTaller, setModoEdicionTaller] = useState(false)
  const [teNombre, setTeNombre] = useState('')
  const [teProfesorId, setTeProfesorId] = useState('')
  const [teSalonId, setTeSalonId] = useState('')
  const [teDiaSemana, setTeDiaSemana] = useState('')
  const [teHora, setTeHora] = useState('')
  const [teDuracion, setTeDuracion] = useState('60')
  const [teValor, setTeValor] = useState('')
  const [teFechaUnica, setTeFechaUnica] = useState('')
  const [teFechaFin, setTeFechaFin] = useState('')
  const [teGuardando, setTeGuardando] = useState(false)
  const [teError, setTeError] = useState('')
  const [confirmarBorrarTaller, setConfirmarBorrarTaller] = useState(false)
  const [todosSalones, setTodosSalones] = useState<any[]>([])

  const [modalEditar, setModalEditar] = useState(false)
  const [claseEditando, setClaseEditando] = useState<any>(null)
  const [editProfesorId, setEditProfesorId] = useState('')
  const [editDuracion, setEditDuracion] = useState('60')
  const [editHora, setEditHora] = useState('')
  const [editFecha, setEditFecha] = useState('')
  const [editSalonId, setEditSalonId] = useState('')
  const [editEstado, setEditEstado] = useState('programada')
  const [editError, setEditError] = useState('')
  const [editGuardando, setEditGuardando] = useState(false)
  const [confirmarBorrar, setConfirmarBorrar] = useState(false)
  const [confirmarDada, setConfirmarDada] = useState(false)
  const [planCompleto, setPlanCompleto] = useState(false)
  const [usadasPlan, setUsadasPlan] = useState<number | null>(null)
  const cargaIdRef = useRef(0)   // evita que una carga vieja (más lenta) pise a la nueva
  const [procesandoRevision, setProcesandoRevision] = useState(false)
  const [motivoCancelacion, setMotivoCancelacion] = useState<string>('academia')
  const [honorarioCancelacion, setHonorarioCancelacion] = useState<number>(0)
  const [tarifaBase, setTarifaBase] = useState<number>(0)
  const [clienteInasistenciaPerdonada, setClienteInasistenciaPerdonada] = useState(false)
  const fechasSemana = getFechasSemana(fechaBase)
  const [renovando, setRenovando] = useState(false)
  const [aplazandoCliente, setAplazandoCliente] = useState<{ id: string; nombre: string; desde: string } | null>(null)
  const columns = useMemo(() => {
    if (vista === 'semana') {
      return fechasSemana.flatMap((fecha, i) =>
        salones.map((salon: any) => ({
          salon, fecha: formatFecha(fecha),
          header: `${DIAS[i]} ${formatFechaMostrar(fecha)}`,
          subheader: salon.nombre
        }))
      )
    }
    return salones.map((salon: any) => ({
      salon, fecha: formatFecha(diaSeleccionado),
      header: salon.nombre, subheader: ''
    }))
  }, [vista, salones, fechasSemana, diaSeleccionado])

  const skipSet = useMemo(() => {
    const skip = new Set<string>()
    clases.forEach((c: any) => {
      const salonId = c.salones?.id
      if (!salonId || !c.fecha || !c.hora || c.estado === 'cancelada') return
      const cInicio = horaAMinutos(c.hora.substring(0, 5))
      const numSlots = Math.max(1, Math.round((c.duracion_min || 60) / 15))
      for (let i = 1; i < numSlots; i++) {
        const min = cInicio + i * 15
        const hh = Math.floor(min / 60)
        const mm = min % 60
        skip.add(`${salonId}-${c.fecha}-${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`)
      }
    })
    talleres.forEach((t: any) => {
      if (!t.hora) return
      const numSlots = Math.max(1, Math.round((t.duracion_min || 60) / 15))
      columns.forEach(col => {
        const tieneExcepcion = sesionesEstadoMap[`${t.id}-${col.fecha}`] !== undefined &&
          (sesionesHoraMap[`${t.id}-${col.fecha}`] || sesionesSalonMap[`${t.id}-${col.fecha}`])
        const horaEfectiva = (tieneExcepcion && sesionesHoraMap[`${t.id}-${col.fecha}`]) || t.hora.substring(0, 5)
        const salonEfectivo = (tieneExcepcion && sesionesSalonMap[`${t.id}-${col.fecha}`]) || t.salon_id
        if (!salonEfectivo || col.salon.id !== salonEfectivo) return
        // Para taller vacacional: muestra en todos los días del rango excepto sábados. Para regular: solo si el día coincide.
        const esNormalEsteDia = (t as any).fecha_fin_vacacional
          ? col.fecha >= (t as any).fecha_unica && col.fecha <= (t as any).fecha_fin_vacacional && ![0,6].includes(new Date(col.fecha + 'T12:00:00').getDay())
          : parseFechaLocal(col.fecha).getDay() === DIA_NUM[t.dia_semana]
        // Si no es su día normal Y tampoco hay una excepción que lo traiga a este día, no ocupa nada aquí.
        if (!esNormalEsteDia && !tieneExcepcion) return
        // En cualquier otro caso (día normal sin cambios, día normal con hora/salón movidos, o excepción que trae
        // el taller a un día que no es el suyo), reservamos el espacio combinado en la hora/salón EFECTIVOS reales.
        const tInicio = horaAMinutos(horaEfectiva)
        for (let i = 1; i < numSlots; i++) {
          const min = tInicio + i * 15
          const hh = Math.floor(min / 60)
          const mm = min % 60
          const slotHora = `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`
          // No bloquear si hay una clase regular que empieza exactamente en ese slot
          const hayClaseAhi = clases.some((c: any) =>
            c.salones?.id === salonEfectivo &&
            c.fecha === col.fecha &&
            c.hora?.substring(0, 5) === slotHora
          )
          if (!hayClaseAhi) {
            skip.add(`${salonEfectivo}-${col.fecha}-${slotHora}`)
          }
        }
      })
    })
    return skip
  }, [clases, talleres, columns, sesionesEstadoMap, sesionesHoraMap, sesionesSalonMap])

  useEffect(() => { cargarSedes(); cargarProfesores(); cargarTodosSalones() }, [])
  useEffect(() => { if (sedeSeleccionada) { setTalleres([]); setInscritosPorTaller({}); cargarSalones(); cargarClases() } }, [sedeSeleccionada, fechaBase, diaSeleccionado, vista])
  useEffect(() => { if (salones.length > 0 && sedeSeleccionada) cargarTalleres() }, [salones])

  // ── Atajos de teclado para cambiar sede ──────────────────────────────────
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      // No activar si el foco está en un input, textarea o select
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (!e.shiftKey) return
      const key = e.key.toUpperCase()
      const ATAJOS: Record<string, string> = { T: 'Tunja', C: 'Chicó', R: 'Rosales' }
      const nombreBuscado = ATAJOS[key]
      if (!nombreBuscado) return
      const sede = sedes.find((s: any) =>
        s.nombre.toLowerCase().includes(nombreBuscado.toLowerCase())
      )
      if (sede && sede.id !== sedeSeleccionada) {
        setSedeSeleccionada(sede.id)
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [sedes, sedeSeleccionada])
 useEffect(() => {
  if (!claseEditando) return
  if (editEstado !== 'cancelada' && claseEditando.estado !== 'cancelada') return
    if (claseEditando.profesores?.id && claseEditando.duracion_min) {
      supabase.from('profesor_tarifas').select('valor')
        .eq('profesor_id', claseEditando.profesores.id)
        .eq('duracion_min', claseEditando.duracion_min)
        .eq('modalidad', claseEditando.modalidad || 'presencial')
        .single()
        .then(({ data }) => {
          if (data) { setTarifaBase(Number(data.valor)); setHonorarioCancelacion(Number(data.valor)) }
        })
    }
    if (claseEditando.contratos?.id) {
      supabase.from('clases').select('id').eq('inasistencia_perdonada', true)
        .eq('contrato_id', claseEditando.contratos.id).limit(1)
        .then(({ data }) => setClienteInasistenciaPerdonada((data || []).length > 0))
      }
    }, [claseEditando, editEstado])
  
  async function cargarTodosSalones() {
    const { data } = await supabase.from('salones').select('id, nombre, sede_id').order('nombre')
    setTodosSalones(data || [])
  }

  async function cargarSedes() {
    const { data } = await supabase.from('sedes').select('id, nombre').order('nombre')
    setSedes(data || [])
    if (data?.length) setSedeSeleccionada(data[0].id)
  }

  async function cargarProfesores() {
  const { data } = await supabase.from('profesores').select('id, nombre').eq('activo', true).order('nombre')
  setProfesores(data || [])
}

  async function cargarSalones() {
    const { data } = await supabase.from('salones').select('id, nombre, sede_id').eq('sede_id', sedeSeleccionada).order('orden').order('nombre')
    setSalones(data || [])
  }

  async function cargarClases(silencioso = false) {
    const miCarga = ++cargaIdRef.current
    if (!silencioso) setCargando(true)   // silencioso: actualiza en segundo plano, sin poner el horario en blanco
    const fechaInicio = vista === 'semana' ? formatFecha(fechasSemana[0]) : formatFecha(diaSeleccionado)
    const fechaFin = vista === 'semana' ? formatFecha(fechasSemana[5]) : formatFecha(diaSeleccionado)
    const { data } = await supabase
      .from('clases_con_numero')
      .select(`
      id, fecha, hora, duracion_min, estado, es_cortesia, patron_id, recurrente, cancelado_por_academia, numero_calculado, modalidad, honorario_valor,
        contratos (id, clases_tomadas, total_clases, sede_id, duracion_min, clientes (id, nombre), instrumentos (nombre)),
        profesores (id, nombre),
        salones (id, nombre, sede_id)
      `)
      .gte('fecha', fechaInicio)
      .lte('fecha', fechaFin)
      .not('hora', 'is', null)
      .neq('estado', 'aplazada')   // clases aplazadas (cliente ausente) no se muestran
    const clasesFiltradas = (data || []).filter((c: any) => c.salones?.sede_id === sedeSeleccionada)
const contratosUnicos = [...new Set(clasesFiltradas.map((c: any) => c.contratos?.id).filter(Boolean))]
let numeracionMap: Map<string, number> = new Map()
let usadasPorContrato: Record<string, number> = {}   // dadas (sin cortesía) + inasistencias, por plan
if (contratosUnicos.length > 0) {
  // Se lee por páginas: la base de datos entrega máximo 1000 filas por consulta
  const todasClases: any[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data: pagina } = await supabase
      .from('clases')
      .select('id, fecha, hora, duracion_min, estado, cancelado_por_academia, cancelado_tarde, es_cortesia, inasistencia_perdonada, contrato_id, contratos(duracion_min)')
      .in('contrato_id', contratosUnicos)
      .order('fecha', { ascending: true })
      .order('hora', { ascending: true })
      .order('id', { ascending: true })
      .range(desde, desde + 999)
    todasClases.push(...(pagina || []))
    if (!pagina || pagina.length < 1000) break
  }
  if (miCarga !== cargaIdRef.current) return
  const porContrato: Record<string, any[]> = {}
  ;(todasClases || []).forEach((c: any) => {
    if (!porContrato[c.contrato_id]) porContrato[c.contrato_id] = []
    porContrato[c.contrato_id].push(c)
  })
  const numeracionReal: Record<string, number> = {}
  Object.entries(porContrato).forEach(([contratoId, clases]) => {
    const durPlan = clases[0]?.contratos?.duracion_min || 60
    const numMap = calcularNumeracion(clases, durPlan)
    let max = 0
    numMap.forEach((num, id) => { numeracionMap.set(id, num); if (num > max) max = num })
    numeracionReal[contratoId] = max
  })
  usadasPorContrato = { ...numeracionReal }
  // Calcular proyectados para confirmadas
  const confirmadas = clasesFiltradas
    .filter((c: any) => c.estado === 'confirmada' && c.contratos?.id)
    .sort((a: any, b: any) => `${a.fecha}${a.hora}`.localeCompare(`${b.fecha}${b.hora}`))
  confirmadas.forEach((c: any) => {
    const durPlan = porContrato[c.contratos.id]?.[0]?.contratos?.duracion_min || 60
    const fraccion = parseFloat(((c.duracion_min || durPlan) / durPlan).toFixed(4))
    const base = numeracionReal[c.contratos.id] || 0
    const proyectado = parseFloat((base + fraccion).toFixed(4))
    numeracionReal[c.contratos.id] = proyectado
    numeracionMap.set(c.id, proyectado)
    c.numero_proyectado = proyectado
  })
  // Número guía para programadas: sigue después de la última confirmada (en orden cronológico).
  // Es solo una guía para pedir la confirmación de la siguiente clase; no se guarda.
  clasesFiltradas
    .filter((c: any) => c.estado === 'programada' && c.contratos?.id && !c.es_cortesia)
    .sort((a: any, b: any) => `${a.fecha}${a.hora}`.localeCompare(`${b.fecha}${b.hora}`))
    .forEach((c: any) => {
      const durPlan = porContrato[c.contratos.id]?.[0]?.contratos?.duracion_min || 60
      const fraccion = parseFloat(((c.duracion_min || durPlan) / durPlan).toFixed(4))
      const proyectado = parseFloat(((numeracionReal[c.contratos.id] || 0) + fraccion).toFixed(4))
      numeracionReal[c.contratos.id] = proyectado
      c.numero_guia = proyectado
    })
}
const clasesConNumero = clasesFiltradas.map((c: any) => ({
  ...c,
  numero_calculado: numeracionMap.get(c.id) ?? c.numero_calculado ?? null,
  usadas_plan: c.contratos?.id ? (usadasPorContrato[c.contratos.id] ?? null) : null
}))
if (miCarga !== cargaIdRef.current) return
setClases(clasesConNumero)
setCargando(false)
cargarSemanasSeguidas(clasesFiltradas, fechaInicio, fechaFin, miCarga)
  }

  // Cuenta cuántas semanas seguidas lleva cada estudiante en el mismo día y hora (utils/semanasSeguidas).
  // Se carga después de mostrar el horario para no hacerlo más lento.
  async function cargarSemanasSeguidas(clasesVista: any[], fechaInicio: string, fechaFin: string, miCarga: number) {
    const clientes = [...new Set(clasesVista.map((c: any) => c.contratos?.clientes?.id).filter(Boolean))] as string[]
    if (clientes.length === 0) { setSemanasMap({}); return }
    // Solo importan las clases a las mismas horas que se ven en pantalla (consulta mucho más liviana)
    const horas = [...new Set(clasesVista.map((c: any) => c.hora).filter(Boolean))] as string[]
    const historial = new Set<string>()
    for (let k = 0; k < clientes.length; k += 100) {
      const lote = clientes.slice(k, k + 100)
      for (let desde = 0; ; desde += 1000) {
        const { data, error } = await supabase.from('clases')
          .select('fecha, hora, contratos!inner(cliente_id)')
          .in('contratos.cliente_id', lote)
          .gte('fecha', fechaMinimaHistorial(fechaInicio)).lte('fecha', fechaFin)
          .in('hora', horas)
          .order('id', { ascending: true })
          .range(desde, desde + 999)
        if (miCarga !== cargaIdRef.current) return
        if (error) { setSemanasMap({}); return }
        ;(data || []).forEach((c: any) => historial.add(claveSlot(c.contratos?.cliente_id, c.fecha, c.hora)))
        if (!data || data.length < 1000) break
      }
    }
    const mapa: Record<string, number> = {}
    clasesVista.forEach((c: any) => {
      const cli = c.contratos?.clientes?.id
      if (cli && c.hora) mapa[c.id] = semanasSeguidas({ clienteId: cli, fecha: c.fecha, hora: c.hora }, historial)
    })
    if (miCarga !== cargaIdRef.current) return
    setSemanasMap(mapa)
  }

  async function cargarTalleres() {
    const ids = salones.map((s: any) => s.id)
    if (!ids.length) return
    const { data } = await supabase
      .from('talleres')
      .select('id, nombre, profesor_id, salon_id, dia_semana, hora, duracion_min, valor_mensual, tipo, fecha_unica, fecha_fin_vacacional, profesores(nombre), salones(id, nombre, sede_id)')
      .in('salon_id', ids).neq('estado', 'archivado')
    setTalleres(data || [])
    if (data?.length) {
      const hoy = new Date()
      const mes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`
      const hoyStr = formatFecha(hoy)
      const [{ data: ins }, { data: sesiones }] = await Promise.all([
        supabase.from('taller_inscripciones').select('taller_id, mes, fecha_inicio, fecha_fin')
          .in('taller_id', data.map((t: any) => t.id)).eq('estado', 'activo'),
        supabase.from('taller_sesiones').select('taller_id, fecha, estado, hora, salon_id')
          .in('taller_id', data.map((t: any) => t.id))
      ])
      const conteo: Record<string, number> = {}
      ;(ins || []).forEach((i: any) => {
        const vigente = i.fecha_inicio
          ? (!i.fecha_fin || i.fecha_fin >= hoyStr)
          : (i.mes && i.mes >= mes)
        if (vigente) conteo[i.taller_id] = (conteo[i.taller_id] || 0) + 1
      })
      setInscritosPorTaller(conteo)
      const sMap: Record<string, string> = {}
      const horaMap: Record<string, string> = {}
      const salonMap: Record<string, string> = {}
      ;(sesiones || []).forEach((s: any) => {
        sMap[`${s.taller_id}-${s.fecha}`] = s.estado
        if (s.hora) horaMap[`${s.taller_id}-${s.fecha}`] = s.hora.substring(0,5)
        if (s.salon_id) salonMap[`${s.taller_id}-${s.fecha}`] = s.salon_id
      })
      setSesionesEstadoMap(sMap)
      setSesionesHoraMap(horaMap)
      setSesionesSalonMap(salonMap)
    }
  }
async function verificarConflictosEnMemoria(
  salonId: string, profId: string,
  fechas: string[], hora: string, durMin: number, excluirIds?: string[]
): Promise<Record<string, string>> {
  const fechaMin = fechas[0]
  const fechaMax = fechas[fechas.length - 1]

  const [{ data: clasesSalon }, { data: clasesProfesor }, { data: talleresProfesor }, { data: talleresSalon }] = await Promise.all([
    supabase.from('clases').select('id, fecha, hora, duracion_min, contratos(clientes(nombre))')
      .eq('salon_id', salonId).not('estado', 'in', '(cancelada,aplazada)').gte('fecha', fechaMin).lte('fecha', fechaMax),
    profId ? supabase.from('clases').select('id, fecha, hora, duracion_min, contratos(clientes(nombre))')
      .eq('profesor_id', profId).not('estado', 'in', '(cancelada,aplazada)').gte('fecha', fechaMin).lte('fecha', fechaMax) : Promise.resolve({ data: [] }),
    profId ? supabase.from('talleres').select('id, nombre, hora, duracion_min, dia_semana, fecha_unica, fecha_fin_vacacional')
      .eq('profesor_id', profId).neq('estado', 'archivado') : Promise.resolve({ data: [] }),
    supabase.from('talleres').select('id, nombre, salon_id, hora, duracion_min, dia_semana, fecha_unica, fecha_fin_vacacional')
      .eq('salon_id', salonId).neq('estado', 'archivado')
  ])

  const idsTalleresProfesor = (talleresProfesor || []).map((t: any) => t.id)
  const { data: sesionesTalleresProfesor } = idsTalleresProfesor.length
    ? await supabase.from('taller_sesiones').select('taller_id, fecha, hora, salon_id, estado')
        .in('taller_id', idsTalleresProfesor).gte('fecha', fechaMin).lte('fecha', fechaMax)
    : { data: [] }
  const sesionesTallerProfesorMap: Record<string, any> = {}
  ;(sesionesTalleresProfesor || []).forEach((s: any) => { sesionesTallerProfesorMap[`${s.taller_id}-${s.fecha}`] = s })

  const idsTalleresSalon = (talleresSalon || []).map((t: any) => t.id)
  const [{ data: sesionesTalleresSalon }, { data: sesionesMovidasASalon }] = await Promise.all([
    idsTalleresSalon.length
      ? supabase.from('taller_sesiones').select('taller_id, fecha, hora, salon_id, estado')
          .in('taller_id', idsTalleresSalon).gte('fecha', fechaMin).lte('fecha', fechaMax)
      : Promise.resolve({ data: [] }),
    // Sesiones de talleres con salón base DIFERENTE que fueron movidas a este salón
    supabase.from('taller_sesiones')
      .select('taller_id, fecha, hora, salon_id, estado, talleres(id, nombre, duracion_min)')
      .eq('salon_id', salonId).not('estado', 'in', '(cancelada,aplazada)')
      .gte('fecha', fechaMin).lte('fecha', fechaMax)
  ])
  const sesionesTallerMap: Record<string, any> = {}
  ;(sesionesTalleresSalon || []).forEach((s: any) => { sesionesTallerMap[`${s.taller_id}-${s.fecha}`] = s })

  const inicio = horaAMinutos(hora)
  const fin = inicio + durMin
  const conflictos: Record<string, string> = {}

  for (const fecha of fechas) {
    // Verificar salón
    for (const c of (clasesSalon || [])) {
      if (c.fecha !== fecha || (excluirIds && excluirIds.includes(c.id))) continue
      const cI = horaAMinutos((c.hora || '').substring(0, 5))
      const cF = cI + ((c as any).duracion_min || 60)
      if (inicio < cF && fin > cI) {
        conflictos[fecha] = `Conflicto de salón con ${(c as any).contratos?.clientes?.nombre || 'otra clase'}`
        break
      }
    }
    if (conflictos[fecha]) continue

    // Verificar salón contra talleres (clases grupales) que usan ese mismo espacio
    const diaSemanaSalon = DIAS_LARGO[parseFechaLocal(fecha).getDay()]
    for (const t of (talleresSalon || [])) {
      const sesion = sesionesTallerMap[`${t.id}-${fecha}`]
      let ocupa = false
      let horaEf = (t as any).hora?.substring(0, 5)
      let salonEf = (t as any).salon_id
      if (sesion) {
        if (sesion.estado === 'cancelada') continue
        ocupa = true
        horaEf = sesion.hora ? sesion.hora.substring(0, 5) : horaEf
        salonEf = sesion.salon_id || salonEf
      } else {
        ocupa = (t as any).fecha_fin_vacacional
          ? (fecha >= (t as any).fecha_unica && fecha <= (t as any).fecha_fin_vacacional && ![0, 6].includes(parseFechaLocal(fecha).getDay()))
          : (t as any).dia_semana === diaSemanaSalon
      }
      if (!ocupa || salonEf !== salonId) continue
      const tI = horaAMinutos(horaEf || '00:00')
      const tF = tI + ((t as any).duracion_min || 60)
      if (inicio < tF && fin > tI) {
        conflictos[fecha] = `Choca con el taller "${(t as any).nombre}" en ese salón`
        break
      }
    }
    if (conflictos[fecha]) continue

    // Verificar talleres cuya sesión fue movida a este salón (salón base distinto)
    for (const sesion of (sesionesMovidasASalon || [])) {
      if (sesion.fecha !== fecha) continue
      // Si ya fue cubierto por talleresSalon (mismo salón base), saltar
      if (idsTalleresSalon.includes(sesion.taller_id)) continue
      const horaEf = (sesion.hora || '').substring(0, 5)
      const durMin2 = (sesion as any).talleres?.duracion_min || 60
      const tI = horaAMinutos(horaEf)
      const tF = tI + durMin2
      if (inicio < tF && fin > tI) {
        conflictos[fecha] = `Choca con el taller "${(sesion as any).talleres?.nombre || 'un taller'}" (movido a este salón)`
        break
      }
    }
    if (conflictos[fecha]) continue

    // Verificar profesor en clases
    if (profId) {
      for (const c of (clasesProfesor || [])) {
        if (c.fecha !== fecha || (excluirIds && excluirIds.includes(c.id))) continue
        const cI = horaAMinutos((c.hora || '').substring(0, 5))
        const cF = cI + ((c as any).duracion_min || 60)
        if (inicio < cF && fin > cI) {
          conflictos[fecha] = `Profesor ya tiene clase con ${(c as any).contratos?.clientes?.nombre || 'otro cliente'}`
          break
        }
      }
      if (conflictos[fecha]) continue

      // Verificar profesor en talleres
      const diaSemana = DIAS_LARGO[parseFechaLocal(fecha).getDay()]
      for (const t of (talleresProfesor || [])) {
        const sesion = sesionesTallerProfesorMap[`${t.id}-${fecha}`]
        let ocupa = false
        let horaEf = (t as any).hora?.substring(0, 5)
        if (sesion) {
          if (sesion.estado === 'cancelada') continue
          ocupa = true
          horaEf = sesion.hora ? sesion.hora.substring(0, 5) : horaEf
        } else {
          ocupa = (t as any).fecha_fin_vacacional
            ? (fecha >= (t as any).fecha_unica && fecha <= (t as any).fecha_fin_vacacional && ![0, 6].includes(parseFechaLocal(fecha).getDay()))
            : (t as any).dia_semana === diaSemana
        }
        if (!ocupa) continue
        const tI = horaAMinutos(horaEf || '00:00')
        const tF = tI + ((t as any).duracion_min || 60)
        if (inicio < tF && fin > tI) {
          conflictos[fecha] = `Profesor tiene taller "${(t as any).nombre}" ese día`
          break
        }
      }
    }
  }
  return conflictos
}
  
  function calcularAvisosCrear(contrato: any, profIdActual: string, durActual: string, salonSede: string) {
    if (!contrato) { setAvisoCrear([]); return }
    const avisos: string[] = []
    if (contrato.profesor_id && profIdActual && contrato.profesor_id !== profIdActual) {
      const nombrePlan = profesores.find(p => p.id === contrato.profesor_id)?.nombre || 'del plan'
      const nombreActual = profesores.find(p => p.id === profIdActual)?.nombre || 'seleccionado'
      avisos.push(`el profesor (plan: ${nombrePlan} → esta clase: ${nombreActual})`)
    }
    if (contrato.duracion_min && durActual && String(contrato.duracion_min) !== durActual) {
      avisos.push(`la duración (plan: ${contrato.duracion_min} min → esta clase: ${durActual} min)`)
    }
    setAvisoCrear(avisos)
  }

  async function buscarClientes(texto: string) {
    setBusquedaCliente(texto)
    setClienteSeleccionado(null)
    setContratos([])
    setContratoSeleccionado(null)
    setAvisoCrear([])
    if (texto.length < 2) { setClientesBuscados([]); return }
    const { data } = await supabase.from('clientes').select('id, nombre, grupo_whatsapp')
      .regexIMatch('nombre', patronSinTildes(texto)).eq('estado', 'activo').limit(10)   // sin importar tildes
    setClientesBuscados(data || [])
  }

  async function seleccionarCliente(c: any) {
    setClienteSeleccionado(c)
    setBusquedaCliente(c.nombre)
    setClientesBuscados([])
    setContratos([]); setCargandoContratos(true)
    const { data } = await supabase.from('contratos')
      .select('id, total_clases, clases_tomadas, duracion_min, sede_id, instrumentos(nombre), profesores(id, nombre)')
      .eq('cliente_id', c.id).eq('estado', 'activo')
    setContratos(data || [])
    setCargandoContratos(false)
    if (data?.length) {
      const ct = data[0] as any
      setContratoSeleccionado(ct)
      setDuracion(String(ct.duracion_min || 60))
      setProfesorId(ct.profesores?.id || '')
     calcularAvisosCrear(ct, ct.profesores?.id || '', String(ct.duracion_min || 60), slotSeleccionado?.salon?.sede_id || '')
    }
  }

  async function seleccionarContrato(id: string) {
    const ct = contratos.find((c: any) => c.id === id) as any
    if (ct) {
      setContratoSeleccionado(ct)
      setDuracion(String(ct.duracion_min || 60))
      setProfesorId(ct.profesores?.id || '')
      calcularAvisosCrear(ct, ct.profesores?.id || '', String(ct.duracion_min || 60), slotSeleccionado?.salon?.sede_id || '')
    }
  }

  async function renovarDesdeEdicion() {
    const planActualId = claseEditando?.contratos?.id
    if (!planActualId) return
    setRenovando(true)
    try {
      // Leer el plan actual fresco de BD para copiar sus campos
      const { data: planActual, error: errorBuscar } = await supabase.from('contratos')
        .select('*').eq('id', planActualId).single()
      if (errorBuscar || !planActual) { alert('Error buscando plan: ' + errorBuscar?.message); return }
      // Confirmación con el estado real del plan (clases dadas), para no renovar un plan sin terminar por error
      // Misma cuenta que la numeración: dadas (sin cortesías) + inasistencias
      const { data: clasesPlan } = await supabase.from('clases')
        .select('id, fecha, hora, duracion_min, estado, cancelado_por_academia, cancelado_tarde, es_cortesia, inasistencia_perdonada')
        .eq('contrato_id', planActualId)
      const durP = Number(planActual.duracion_min) || 60
      const numP = calcularNumeracion(clasesPlan || [], durP)
      const dadas = parseFloat((numP.size > 0 ? Math.max(...numP.values()) : 0).toFixed(2))
      const total = Number(planActual.total_clases || 0)
      const aviso = dadas < total
        ? `⚠️ El plan actual lleva ${dadas} de ${total} clases usadas (dadas + inasistencias): NO ha terminado.\n\nRevisa primero las clases confirmadas y sus duraciones.\n\n¿Seguro que quieres archivarlo y crear un plan nuevo?`
        : `El plan actual tiene ${dadas} de ${total} clases usadas (dadas + inasistencias).\n\n¿Crear el plan nuevo?`
      // Si el cliente YA tiene otro plan activo del mismo instrumento, no se crea uno nuevo (evita planes duplicados):
      // la clase y las programadas de este plan pasan a ese plan activo, y este se archiva.
      // Solo planes del MISMO instrumento (un cliente puede tener, por ejemplo, piano y guitarra a la vez)
      let consultaActivos = supabase.from('contratos')
        .select('id, fecha_inicio, total_clases, clases_tomadas, instrumentos(nombre)')
        .eq('cliente_id', planActual.cliente_id).eq('estado', 'activo').neq('id', planActualId)
      if (planActual.instrumento_id) consultaActivos = consultaActivos.eq('instrumento_id', planActual.instrumento_id)
      const { data: otrosActivos } = await consultaActivos.order('fecha_inicio', { ascending: false })
      if (otrosActivos && otrosActivos.length > 0) {
        const destino: any = otrosActivos[0]
        const mensaje =
          `Este cliente ya tiene otro plan activo: ${destino.instrumentos?.nombre || 'plan'}, desde ${destino.fecha_inicio}, ` +
          `${Number(destino.clases_tomadas || 0)}/${destino.total_clases} clases.\n\n` +
          `NO se creará un plan nuevo. Esta clase y las programadas de este plan se pasarán a ese plan activo, ` +
          `y este plan (${dadas} de ${total} usadas) se archivará.` +
          (dadas < total ? `\n\n⚠️ Ojo: este plan NO ha terminado.` : '') +
          `\n\n¿Continuar?`
        if (!window.confirm(mensaje)) return
        await supabase.from('contratos').update({ estado: 'archivado' }).eq('id', planActualId)
        await supabase.from('clases').update({ contrato_id: destino.id })
          .eq('contrato_id', planActualId).eq('estado', 'programada')
        if (claseEditando?.id) {
          await supabase.from('clases').update({ contrato_id: destino.id }).eq('id', claseEditando.id)
        }
        auditar('mover_a_plan_activo', 'contratos', destino.id, {
          cliente: claseEditando?.contratos?.clientes?.nombre || '—', desde: 'horarios_limite_del_plan',
          plan_anterior: planActualId, dadas_plan_anterior: dadas, total_plan_anterior: total
        })
        alert('Listo: la clase se pasó al plan activo que ya tenía el cliente. No se creó un plan nuevo.')
        setModalEditar(false)
        cargarClases()
        return
      }
      if (!window.confirm(aviso)) return
      const { id: _id, created_at: _ca, clases_tomadas: _ct, estado: _est,
              fecha_inicio: _fi, fecha_fin: _ff, updated_at: _ua, ...camposCopiados } = planActual
      const hoy = hoyLocal()
      // Crear nuevo plan
      const { data: nuevoContrato, error } = await supabase.from('contratos').insert({
        ...camposCopiados,
        estado: 'activo',
        clases_tomadas: 0,
        fecha_inicio: hoy,
        fecha_fin: null,
      }).select().single()
      if (error || !nuevoContrato) { alert('Error al renovar el plan: ' + (error?.message || '')); return }
      auditar('renovar_plan', 'contratos', nuevoContrato.id, {
        cliente: claseEditando?.contratos?.clientes?.nombre || '—', desde: 'horarios_limite_del_plan',
        plan_anterior: planActualId, dadas_plan_anterior: dadas, total_plan_anterior: total
      })
      // Archivar el plan viejo
      await supabase.from('contratos').update({ estado: 'archivado' }).eq('id', planActualId)
      // Mover todas las clases programadas del plan viejo al nuevo
      await supabase.from('clases').update({ contrato_id: nuevoContrato.id })
        .eq('contrato_id', planActualId).eq('estado', 'programada')
      // Mover la clase actual (puede ser confirmada) al nuevo plan
      if (claseEditando?.id) {
        await supabase.from('clases').update({ contrato_id: nuevoContrato.id }).eq('id', claseEditando.id)
      }
      setModalEditar(false)
      cargarClases()
    } finally {
      setRenovando(false)
    }
  }

  async function renovarUltimoPlan() {
    if (!clienteSeleccionado) return
    setRenovando(true)
    try {
      // Buscar el plan completado (o el más reciente no-activo)
      const { data: planes, error: errorBuscar } = await supabase.from('contratos')
        .select('*')
        .eq('cliente_id', clienteSeleccionado.id)
        .neq('estado', 'activo')
      if (errorBuscar) { alert('Error buscando plan: ' + errorBuscar.message); setRenovando(false); return }
      if (!planes || planes.length === 0) {
        alert('No se encontró ningún plan anterior para este cliente.')
        setRenovando(false)
        return
      }
      // Seguridad: si el cliente YA tiene un plan activo, no se crea otro (evita planes fantasma)
      const { data: activos } = await supabase.from('contratos').select('id, fecha_inicio, total_clases')
        .eq('cliente_id', clienteSeleccionado.id).eq('estado', 'activo')
      if (activos && activos.length > 0) {
        alert(`Este cliente ya tiene un plan activo (desde ${activos[0].fecha_inicio}, ${activos[0].total_clases} clases). No se creó un plan nuevo.`)
        await seleccionarCliente(clienteSeleccionado)
        setRenovando(false); return
      }
      // Priorizar 'completado' (el recién terminado); si no hay, el más reciente
      const ordenados = [...planes].sort((a: any, b: any) => (b.fecha_inicio || '').localeCompare(a.fecha_inicio || ''))
      const completado = ordenados.find((p: any) => p.estado === 'completado')
      const ultimo = completado || ordenados[0]
      if (!window.confirm(`¿Crear un plan nuevo de ${ultimo.total_clases} clases para ${clienteSeleccionado.nombre}, copiando el plan del ${ultimo.fecha_inicio}?`)) {
        setRenovando(false); return
      }
      const { id: oldPlanId, created_at: _ca, clases_tomadas: _ct, estado: _est,
              fecha_inicio: _fi, fecha_fin: _ff, updated_at: _ua, ...camposCopiados } = ultimo
      const hoy = hoyLocal()
      // Crear nuevo plan y obtener su ID
      const { data: nuevoContrato, error } = await supabase.from('contratos').insert({
        ...camposCopiados,
        estado: 'activo',
        clases_tomadas: 0,
        fecha_inicio: hoy,
        fecha_fin: null,
      }).select().single()
      if (error || !nuevoContrato) { alert('Error al renovar el plan: ' + error?.message); setRenovando(false); return }
      auditar('renovar_plan', 'contratos', nuevoContrato.id, {
        cliente: clienteSeleccionado.nombre, desde: 'horarios_sin_plan_activo', plan_anterior: oldPlanId,
        plan_anterior_inicio: ultimo.fecha_inicio, total_clases: ultimo.total_clases
      })
      // Archivar el plan viejo
      await supabase.from('contratos').update({ estado: 'archivado' }).eq('id', oldPlanId)
      // Mover todas las clases programadas del plan viejo al nuevo
      await supabase.from('clases').update({ contrato_id: nuevoContrato.id })
        .eq('contrato_id', oldPlanId).eq('estado', 'programada')
      // Refrescar contratos del cliente
      await seleccionarCliente(clienteSeleccionado)
    } finally {
      setRenovando(false)
    }
  }

  function abrirSlot(salon: any, hora: string, fecha: string) {
    setSlotSeleccionado({ salon, hora, fecha })
    setTipoModal('clase')
    setTallerGuardando(false)
    setModalAbierto(true)
    setBusquedaCliente('')
    setClienteSeleccionado(null)
    setClientesBuscados([])
    setContratos([])
    setContratoSeleccionado(null)
    setDuracion('60')
    setProfesorId('')
    setRecurrente(false)
    setFechaFinRecurrencia(`${new Date().getFullYear()}-12-31`)
    setError('')
    setAvisoCrear([])
    setConfirmarSedeDiferente(false)
    setModalidadClase('presencial')
    setTallerNombre('')
    setTallerProfesorId('')
    setTallerVacacional(false)
    setTallerFechaFin('')
    setTallerDuracion('60')
    setTallerValor('')
    setTallerError('')
    setTallerGuardando(false)
  }

 async function abrirClaseExistente(e: React.MouseEvent, clase: any) {
    e.stopPropagation()
    setClaseEditando(clase)
    setEditProfesorId(clase.profesores?.id || '')
    setEditDuracion(String(clase.duracion_min || 60))
    setEditHora(clase.hora?.substring(0, 5) || '')
    setEditFecha(clase.fecha || '')
    setEditSalonId(clase.salones?.id || '')
    setEditEstado(clase.estado || 'programada')
    setEditError('')
    setConfirmarBorrar(false)
    setConfirmarDada(false)
    setPlanCompleto(false)
    setProcesandoRevision(false)
    setMotivoCancelacion('academia')
    setHonorarioCancelacion(0)
    setTarifaBase(0)
    setClienteInasistenciaPerdonada(false)
    setModalEditar(true)
  }

  async function abrirTaller(e: React.MouseEvent, taller: any, fechaCol: string) {
    e.stopPropagation()
    setTallerViendo(taller)
    setFechaSesionViendo(fechaCol)
    setModoEdicionTaller(false)
    setConfirmarBorrarTaller(false)
    setTeNombre(taller.nombre || '')
    setTeProfesorId(taller.profesor_id || '')
    setTeSalonId(taller.salon_id || '')
    setTeDiaSemana(taller.dia_semana || '')
    setTeHora(taller.hora?.substring(0, 5) || '')
    setTeDuracion(String(taller.duracion_min || 60))
    setTeValor(taller.valor_mensual !== null && taller.valor_mensual !== undefined ? String(taller.valor_mensual) : '')
    setTeFechaUnica((taller as any).fecha_unica || '')
    setTeFechaFin((taller as any).fecha_fin_vacacional || '')
    setTeError('')
    // Inscritos cuyo período cubre la fecha de esta sesión
    // Try with fecha_inicio/fecha_fin first; fallback to mes if columns don't exist
    let inscData: any[] = []
    try {
      const { data, error } = await supabase
        .from('taller_inscripciones')
        .select('id, mes, fecha_inicio, fecha_fin, valor_pagado, estado, clientes(nombre, telefono)')
        .eq('taller_id', taller.id)
        .eq('estado', 'activo')
      // Filter client-side to handle nulls gracefully
      const mesCol = fechaCol.substring(0, 7) + '-01'
      inscData = (data || []).filter((ins: any) => {
        if (ins.fecha_inicio) {
          return ins.fecha_inicio <= fechaCol && (!ins.fecha_fin || ins.fecha_fin >= fechaCol)
        }
        // fallback: same month (solo para inscripciones antiguas sin fecha_inicio)
        return ins.mes && ins.mes.substring(0, 7) === fechaCol.substring(0, 7)
      })
    } catch { inscData = [] }
    const { data: sesion } = await supabase
      .from('taller_sesiones')
      .select('id, fecha, estado, profesor_id, hora, salon_id')
      .eq('taller_id', taller.id)
      .eq('fecha', fechaCol)
      .maybeSingle()
    setSesionActual(sesion || null)
    setAsistenciasSesion({})
    setConfirmacionesSesion(new Set())
    if (sesion?.id) {
      const [{ data: asis }, { data: confs }] = await Promise.all([
        supabase.from('taller_asistencias').select('inscripcion_id, asistio').eq('sesion_id', sesion.id),
        supabase.from('taller_confirmaciones').select('inscripcion_id').eq('sesion_id', sesion.id)
      ])
      const map: Record<string, boolean | null> = {}
      ;(asis || []).forEach((a: any) => { map[a.inscripcion_id] = a.asistio })
      setAsistenciasSesion(map)
      setConfirmacionesSesion(new Set((confs || []).map((c: any) => c.inscripcion_id)))
      // Para sesiones 'dada': mostramos todos los inscritos del período para poder registrar asistencias adicionales
    }
    setInscritosDelTaller(inscData)
    setSesionFechaOverride(fechaCol)
    setSesionHoraOverride(sesion?.hora?.substring(0,5) || taller.hora?.substring(0,5) || '')
    setSesionSalonOverride(sesion?.salon_id || taller.salon_id || '')
    setModalVerTaller(true)
  }

  async function toggleConfirmacion(inscripcionId: string) {
    setGuardandoConfirmacion(true)
    // Auto-create sesion as programada if it doesn't exist yet
    let sesId = sesionActual?.id
    if (!sesId) {
      // Check if session already exists in DB (local state might be stale)
      const { data: existing } = await supabase.from('taller_sesiones')
        .select('id, estado').eq('taller_id', tallerViendo.id).eq('fecha', fechaSesionViendo).maybeSingle()
      if (existing) {
        setSesionActual(existing)
        sesId = existing.id
      } else {
        const { data: newSes, error: insError } = await supabase.from('taller_sesiones')
          .insert({ taller_id: tallerViendo.id, fecha: fechaSesionViendo, estado: 'programada' })
          .select().single()
        if (insError || !newSes) { setGuardandoConfirmacion(false); return }
        setSesionActual(newSes)
        setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'programada' }))
        sesId = newSes.id
      }
    }
    const yaConfirmado = confirmacionesSesion.has(inscripcionId)
    if (yaConfirmado) {
      await supabase.from('taller_confirmaciones').delete()
        .eq('sesion_id', sesId).eq('inscripcion_id', inscripcionId)
      const nuevasConfs = new Set(confirmacionesSesion); nuevasConfs.delete(inscripcionId)
      setConfirmacionesSesion(nuevasConfs)
      // If no more confirmed students and session was confirmada, revert to programada
      if (nuevasConfs.size === 0 && sesionActual?.estado === 'confirmada') {
        await supabase.from('taller_sesiones').update({ estado: 'programada' }).eq('id', sesId)
        setSesionActual((prev: any) => ({ ...prev, estado: 'programada' }))
        setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'programada' }))
      }
    } else {
      await supabase.from('taller_confirmaciones').upsert({
        sesion_id: sesId, inscripcion_id: inscripcionId, confirmado: true
      }, { onConflict: 'sesion_id,inscripcion_id' })
      setConfirmacionesSesion(prev => new Set([...prev, inscripcionId]))
      // Marcar la sesión como confirmada si todavía estaba programada
      if (!sesionActual?.estado || sesionActual.estado === 'programada') {
        await supabase.from('taller_sesiones').update({ estado: 'confirmada' }).eq('id', sesId)
        setSesionActual((prev: any) => ({ ...prev, estado: 'confirmada' }))
        setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'confirmada' }))
      }
    }
    setGuardandoConfirmacion(false)
  }

  async function cargarAsistenciasSesion(sesionId: string) {
    const { data } = await supabase
      .from('taller_asistencias').select('inscripcion_id, asistio').eq('sesion_id', sesionId)
    const map: Record<string, boolean | null> = {}
    ;(data || []).forEach((a: any) => { map[a.inscripcion_id] = a.asistio })
    setAsistenciasSesion(map)
  }

  async function toggleAsistenciaSesion(_sesionId: string, inscripcionId: string, asistio: boolean | null) {
    setGuardandoAsistencia(true)
    // Get or create sesion
    let sesionId = sesionActual?.id
    if (!sesionId) {
      // Check if one already exists (avoid duplicates)
      const { data: existing } = await supabase.from('taller_sesiones')
        .select('id, estado').eq('taller_id', tallerViendo.id).eq('fecha', fechaSesionViendo).maybeSingle()
      if (existing) {
        setSesionActual(existing)
        sesionId = existing.id
        // If existing is cancelled, don't allow attendance
        if (existing.estado === 'cancelada' || existing.estado === 'programada') {
          setGuardandoAsistencia(false); return
        }
      } else {
        const { data: newSesion } = await supabase.from('taller_sesiones')
          .insert({ taller_id: tallerViendo.id, fecha: fechaSesionViendo, estado: 'confirmada' })
          .select().single()
        if (!newSesion) { setGuardandoAsistencia(false); return }
        setSesionActual(newSesion)
        setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'confirmada' }))
        sesionId = newSesion.id
      }
    }
    const yaExiste = inscripcionId in asistenciasSesion
    if (asistio === null) {
      await supabase.from('taller_asistencias').delete()
        .eq('sesion_id', sesionId).eq('inscripcion_id', inscripcionId)
      const newMap = { ...asistenciasSesion }; delete newMap[inscripcionId]
      setAsistenciasSesion(newMap)
    } else {
      if (yaExiste) {
        await supabase.from('taller_asistencias').update({ asistio })
          .eq('sesion_id', sesionId).eq('inscripcion_id', inscripcionId)
      } else {
        await supabase.from('taller_asistencias').insert({ sesion_id: sesionId, inscripcion_id: inscripcionId, asistio })
      }
      setAsistenciasSesion(prev => ({ ...prev, [inscripcionId]: asistio }))
    }
    setGuardandoAsistencia(false)
  }

  async function marcarSesion(nuevoEstado: string) {
    // Validate before confirming
    if (nuevoEstado === 'confirmada') {
      if (inscritosDelTaller.length === 0) {
        alert('No hay inscritos activos para esta sesión. Inscribe al menos un estudiante antes de confirmar.')
        return
      }
      if (confirmacionesSesion.size === 0) {
        alert('Selecciona al menos un inscrito que haya confirmado su asistencia.')
        return
      }
    }
    setGuardandoSesion(true)
    let sesionId = sesionActual?.id
    if (sesionActual) {
      const { error } = await supabase.from('taller_sesiones').update({ estado: nuevoEstado }).eq('id', sesionActual.id)
      if (!error) setSesionActual({ ...sesionActual, estado: nuevoEstado })
    } else {
      const { data, error } = await supabase
        .from('taller_sesiones')
        .insert({ taller_id: tallerViendo.id, fecha: fechaSesionViendo, estado: nuevoEstado })
        .select().single()
      if (!error && data) {
        setSesionActual(data)
        sesionId = data.id
      }
    }
    setGuardandoSesion(false)
    if (sesionId) {
      await cargarAsistenciasSesion(sesionId)
      // Update sesionesEstadoMap so the card color updates immediately
      setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: nuevoEstado }))
    }
  }

  async function guardarEdicionTaller() {
    if (!teNombre.trim()) { setTeError('El nombre es obligatorio'); return }
    if (!teProfesorId) { setTeError('Selecciona un profesor'); return }
    if (!teSalonId) { setTeError('Selecciona un salón'); return }
    setTeGuardando(true); setTeError('')
    const esVac = (tallerViendo as any).tipo === 'vacacional'
    const updatePayload: any = {
      nombre: teNombre.trim(), profesor_id: teProfesorId, salon_id: teSalonId,
      hora: teHora + ':00', duracion_min: parseInt(teDuracion),
      valor_mensual: teValor !== '' ? Number(teValor) : null
    }
    if (esVac) {
      updatePayload.fecha_unica = teFechaUnica
      updatePayload.fecha_fin_vacacional = teFechaFin
      updatePayload.tipo = 'vacacional'
    } else {
      updatePayload.dia_semana = teDiaSemana
    }
    const { error } = await supabase.from('talleres').update(updatePayload).eq('id', tallerViendo.id)
    if (error) { setTeError('Error: ' + error.message); setTeGuardando(false); return }
    auditar('editar_taller', 'talleres', tallerViendo.id, { antes: { nombre: tallerViendo.nombre, profesor_id: tallerViendo.profesor_id, salon_id: tallerViendo.salon_id, hora: tallerViendo.hora, duracion_min: tallerViendo.duracion_min, valor_mensual: tallerViendo.valor_mensual }, despues: updatePayload })
    setModalVerTaller(false)
    await cargarTalleres()
    setTeGuardando(false)
  }

  async function borrarTaller() {
    setTeGuardando(true)
    const hoy = new Date().toISOString().split('T')[0]
    // Block if there are active inscriptions
    const { data: inscritos } = await supabase
      .from('taller_inscripciones').select('id, fecha_fin, mes')
      .eq('taller_id', tallerViendo.id).eq('estado', 'activo')
    const activos = (inscritos || []).filter((i: any) => {
      if (i.fecha_fin) return i.fecha_fin >= hoy
      return i.mes >= hoy.substring(0, 7) + '-01'
    })
    if (activos.length > 0) {
      setTeError(`No se puede archivar: tiene ${activos.length} inscrito(s) activo(s).`)
      setConfirmarBorrarTaller(false); setTeGuardando(false); return
    }
    // Archivar: el taller deja de usarse, pero se conserva TODO su historial
    // (sesiones, asistencias, honorarios, inscripciones y pagos). Para reactivarlo se crea uno nuevo.
    const { error } = await supabase.from('talleres').update({ estado: 'archivado' }).eq('id', tallerViendo.id)
    if (error) { setTeError('Error: ' + error.message); setTeGuardando(false); return }
    setModalVerTaller(false)
    setConfirmarBorrarTaller(false)
    await cargarTalleres()
    setTeGuardando(false)
  }

  async function crearTaller() {
    if (!tallerNombre.trim()) { setTallerError('El nombre es obligatorio'); return }
    if (!tallerProfesorId) { setTallerError('Selecciona un profesor'); return }
    if (tallerVacacional && !tallerFechaFin) { setTallerError('Selecciona la fecha fin del taller vacacional'); return }
    setTallerGuardando(true); setTallerError('')
    const diasSem = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado']
    if (tallerVacacional) {
      const fechaIni = parseFechaLocal(slotSeleccionado.fecha)
      const diaPrimero = diasSem[fechaIni.getDay()]
      const { error } = await supabase.from('talleres').insert({
        nombre: tallerNombre.trim(), profesor_id: tallerProfesorId,
        salon_id: slotSeleccionado.salon.id, dia_semana: diaPrimero,
        hora: slotSeleccionado.hora + ':00', duracion_min: parseInt(tallerDuracion),
        valor_mensual: tallerValor !== '' ? Number(tallerValor) : null,
        tipo: 'vacacional', fecha_unica: slotSeleccionado.fecha, fecha_fin_vacacional: tallerFechaFin
      })
      if (error) { setTallerError('Error: ' + error.message); setTallerGuardando(false); return }
      auditar('crear_taller_vacacional', 'talleres', undefined, { nombre: tallerNombre.trim(), desde: slotSeleccionado.fecha, hasta: tallerFechaFin })
    } else {
      const diaSemana = diasSem[parseFechaLocal(slotSeleccionado.fecha).getDay()]
      auditar('crear_taller', 'talleres', undefined, { nombre: tallerNombre.trim() })
      const { error } = await supabase.from('talleres').insert({
        nombre: tallerNombre.trim(), profesor_id: tallerProfesorId,
        salon_id: slotSeleccionado.salon.id, dia_semana: diaSemana,
        hora: slotSeleccionado.hora + ':00', duracion_min: parseInt(tallerDuracion),
        valor_mensual: tallerValor !== '' ? Number(tallerValor) : null
      })
      if (error) { setTallerError('Error: ' + error.message); setTallerGuardando(false); return }
    }
    setTallerGuardando(false)
    setModalAbierto(false)
    await cargarTalleres()
  }

  async function guardarClase() {
    if (!clienteSeleccionado) { setError('Selecciona un cliente'); return }
    if (!contratoSeleccionado) { setError('Selecciona un plan'); return }
    if (!profesorId) { setError('Selecciona un profesor'); return }

    const sedePlan = (contratoSeleccionado as any)?.sede_id
    const sedeSalon = slotSeleccionado?.salon?.sede_id
    if (sedePlan && sedeSalon && sedePlan !== sedeSalon && !confirmarSedeDiferente) {
      setConfirmarSedeDiferente(true); return
    }

    setGuardando(true); setError('')

    if (recurrente) {
      const fechas: string[] = []
      const fechaFin = parseFechaLocal(fechaFinRecurrencia)
      let i = 0
      while (true) {
        const d = parseFechaLocal(slotSeleccionado.fecha)
        d.setDate(d.getDate() + i * 7)
        if (d > fechaFin) break
        fechas.push(formatFecha(d))
        i++
      }
      const conflictos = await verificarConflictosEnMemoria(
        slotSeleccionado.salon.id, profesorId,
        fechas, slotSeleccionado.hora, parseInt(duracion)
      )
      const patronId = crypto.randomUUID()
      const batch: any[] = []
      for (let j = 0; j < fechas.length; j++) {
        const fechaStr = fechas[j]
        if (conflictos[fechaStr]) {
          if (batch.length === 0) { setError(`${conflictos[fechaStr]} — semana 1. No se creó ninguna clase.`); setGuardando(false); return }
          const { error: err } = await supabase.from('clases').insert(batch)
          if (err) setError('Error: ' + err.message)
          else { setError(`${conflictos[fechaStr]} — semana ${j + 1}. Se crearon ${batch.length} clases.`); cargarClases() }
          setGuardando(false); return
        }
        batch.push({
          contrato_id: (contratoSeleccionado as any).id, salon_id: slotSeleccionado.salon.id,
          profesor_id: profesorId, fecha: fechaStr, hora: slotSeleccionado.hora + ':00',
          duracion_min: parseInt(duracion), estado: 'programada',
          confirmada_cliente: false, confirmada_profesor: false,
          patron_id: patronId, recurrente: true,
          modalidad: slotSeleccionado.salon.nombre?.startsWith('Domicilio') ? 'domicilio' : 'presencial',
        })
      }
      const { error: err } = await supabase.from('clases').insert(batch)
      if (err) setError('Error: ' + err.message)
      else { setModalAbierto(false); cargarClases() }
    } else {
      const conflictos = await verificarConflictosEnMemoria(
        slotSeleccionado.salon.id, profesorId,
        [slotSeleccionado.fecha], slotSeleccionado.hora, parseInt(duracion)
      )
      if (conflictos[slotSeleccionado.fecha]) { setError(conflictos[slotSeleccionado.fecha]); setGuardando(false); return }
      auditar('crear_clase', 'clases', undefined, {
        fecha: slotSeleccionado.fecha, hora: slotSeleccionado.hora,
        cliente: (clienteSeleccionado as any)?.nombre || '—',
        profesor: profesores.find((p: any) => p.id === profesorId)?.nombre || '—'
      })
      const { error: err } = await supabase.from('clases').insert({
        contrato_id: (contratoSeleccionado as any).id, salon_id: slotSeleccionado.salon.id,
        profesor_id: profesorId, fecha: slotSeleccionado.fecha, hora: slotSeleccionado.hora + ':00',
        duracion_min: parseInt(duracion), estado: 'programada',
        confirmada_cliente: false, confirmada_profesor: false,
        modalidad: slotSeleccionado.salon.nombre?.startsWith('Domicilio') ? 'domicilio' : 'presencial',
       
      })
if (err) setError('Error: ' + err.message)
      else {
        setModalAbierto(false)
        cargarClases()
      }
    }
    setGuardando(false)
  }

  async function guardarEdicion(alcance: 'esta' | 'futuras') {
    setEditGuardando(true); setEditError('')

    // Si aplica a todas las futuras, buscamos primero esas fechas para revisar choques en TODAS, no solo la actual
    let fechasAVerificar = [editFecha]
    let idsClasesFuturas: string[] | null = null
    if (alcance === 'futuras' && claseEditando.patron_id) {
      const { data: clasesFuturas, error: errorBuscar } = await supabase
        .from('clases').select('id, fecha')
        .eq('patron_id', claseEditando.patron_id)
        .gte('fecha', claseEditando.fecha)
      if (errorBuscar || !clasesFuturas || clasesFuturas.length === 0) {
        setEditError('No se encontraron clases futuras en la serie.')
        setEditGuardando(false); return
      }
      idsClasesFuturas = clasesFuturas.map((c: any) => c.id)
      fechasAVerificar = clasesFuturas.map((c: any) => c.fecha)
    }

    // Si solo cambia el estado (confirmar, dar, etc.) y la clase no se mueve, no hace falta revisar choques:
    // esa revisión hace 7 consultas a la base de datos y era la parte más lenta de confirmar.
    const horaOriginalClase = (claseEditando.hora || '').substring(0, 5)
    const cambiaLugarOHora = alcance === 'futuras'
      || editFecha !== claseEditando.fecha || editHora !== horaOriginalClase
      || parseInt(editDuracion) !== Number(claseEditando.duracion_min || 60)
      || editSalonId !== (claseEditando.salones?.id || claseEditando.salon_id)
      || editProfesorId !== (claseEditando.profesores?.id || claseEditando.profesor_id || '')
    // Al cancelar no tiene sentido validar conflictos de horario
    if (editEstado !== 'cancelada' && cambiaLugarOHora) {
      const conflictos = await verificarConflictosEnMemoria(
        editSalonId, editProfesorId,
        fechasAVerificar, editHora, parseInt(editDuracion), idsClasesFuturas ?? [claseEditando.id]
      )
      const fechaConChoque = fechasAVerificar.find(f => conflictos[f])
      if (fechaConChoque) {
        setEditError(`${conflictos[fechaConChoque]} (fecha: ${fechaConChoque})`)
        setEditGuardando(false); return
      }
    }

    let actualizarSinEspera = false   // true = ya se pintó el cambio; recargar en segundo plano
    let numeroPlan: number | undefined = undefined
   let honorarioCalculado: number | null = null
        if (editEstado === 'dada' && claseEditando.estado !== 'dada' && claseEditando.contratos?.id) {
          const duracionPlan = claseEditando.contratos?.duracion_min || parseInt(editDuracion)
          const fraccion = parseFloat((parseInt(editDuracion) / duracionPlan).toFixed(4))
          const clasesTomadas = parseFloat(((claseEditando.contratos?.clases_tomadas || 0) + fraccion).toFixed(4))
          numeroPlan = clasesTomadas
          const totalClases = claseEditando.contratos?.total_clases || 0
          const updateData: any = { clases_tomadas: clasesTomadas }
          if (totalClases > 0 && clasesTomadas >= totalClases) updateData.estado = 'completado'
          await supabase.from('contratos').update(updateData).eq('id', claseEditando.contratos.id)
          const modalidad = (claseEditando.modalidad || 'presencial').toLowerCase()
          const { data: tarifa } = await supabase.from('profesor_tarifas').select('valor')
            .eq('profesor_id', editProfesorId || claseEditando.profesores?.id)
            .eq('duracion_min', parseInt(editDuracion))
            .eq('modalidad', modalidad)
            .maybeSingle()
          if (tarifa) honorarioCalculado = Number(tarifa.valor)
        }
        
        if (alcance === 'futuras' && claseEditando.patron_id && idsClasesFuturas) {
      // Hora/duración/profesor/salón sí se aplican a todas las futuras.
      // El estado NO se copia a todas — "Confirmada" o "Dada" solo tiene sentido para la clase que se está editando ahora mismo.
      // La excepción es "Cancelada": ahí sí tiene sentido cancelar toda la serie futura de una vez.
      const payloadFuturas: any = { hora: editHora + ':00', duracion_min: parseInt(editDuracion), profesor_id: editProfesorId, salon_id: editSalonId }
      if (editEstado === 'cancelada') payloadFuturas.estado = editEstado
      const { error } = await supabase.from('clases')
        .update(payloadFuturas)
        .in('id', idsClasesFuturas)
      if (error) { setEditError('Error: ' + error.message); setEditGuardando(false); return }
      if (editEstado !== 'cancelada' && editEstado !== claseEditando.estado) {
        // Solo la clase que se estaba editando cambia de estado individualmente
        await supabase.from('clases').update({ estado: editEstado }).eq('id', claseEditando.id)
      }
      if (editEstado !== claseEditando.estado) {
        auditar('cambiar_estado_clase', 'clases', claseEditando.id, {
          cliente: (claseEditando as any).contratos?.clientes?.nombre || '—',
          profesor: (claseEditando as any).profesores?.nombre || '—',
          fecha: claseEditando.fecha,
          de: claseEditando.estado, a: editEstado,
          alcance: editEstado === 'cancelada' ? 'futuras' : 'solo_esta_clase',
          cantidad: editEstado === 'cancelada' ? idsClasesFuturas.length : 1
        })
      }
    } else {
const updatePayload: any = { hora: editHora + ':00', duracion_min: parseInt(editDuracion), profesor_id: editProfesorId, salon_id: editSalonId, estado: editEstado, fecha: editFecha }
// Clase de una serie que se cambia SOLO esta vez (otra fecha, hora, duración o salón): deja de ser parte de la serie.
// Así pierde la franja rosada y los cambios futuros de la serie no la vuelven a mover.
const horaOriginal = (claseEditando.hora || '').substring(0, 5)
const seMovio = editFecha !== claseEditando.fecha || editHora !== horaOriginal
  || parseInt(editDuracion) !== Number(claseEditando.duracion_min || 60)
  || editSalonId !== (claseEditando.salones?.id || claseEditando.salon_id)
if (claseEditando.recurrente && seMovio) {
  updatePayload.recurrente = false
  updatePayload.patron_id = null
  auditar('reprogramar_clase', 'clases', claseEditando.id, {
    cliente: (claseEditando as any).contratos?.clientes?.nombre || '—',
    de: { fecha: claseEditando.fecha, hora: horaOriginal, duracion: claseEditando.duracion_min }, a: { fecha: editFecha, hora: editHora, duracion: parseInt(editDuracion) },
    nota: 'Cambiada solo esta clase: sale de la serie recurrente'
  })
}
if (editEstado === 'dada' && claseEditando.estado !== 'dada' && honorarioCalculado !== null) updatePayload.honorario_valor = honorarioCalculado
     if (editEstado === 'cancelada') {
        updatePayload.motivo_cancelacion = motivoCancelacion
      if (motivoCancelacion === 'academia') {
           updatePayload.cancelado_por_academia = true
           updatePayload.cancelado_tarde = false
        } else if (motivoCancelacion === 'profesor') {
          updatePayload.cancelado_por_academia = true
          updatePayload.cancelado_tarde = true
        } else if (motivoCancelacion === 'cliente_tiempo') {
          updatePayload.cancelado_por_academia = false
          updatePayload.cancelado_tarde = false
        } else if (motivoCancelacion === 'cliente_tarde') {
          updatePayload.cancelado_por_academia = false
          updatePayload.cancelado_tarde = true
          updatePayload.honorario_valor = honorarioCancelacion
          // 0% = en realidad fue a tiempo: no se paga al profesor y no le cuenta al cliente
          if (Number(honorarioCancelacion) === 0) {
            updatePayload.cancelado_tarde = false
            updatePayload.motivo_cancelacion = 'cliente_tiempo'
          }
        }
      }
      const { error } = await supabase.from('clases')
        .update(updatePayload)
        .eq('id', claseEditando.id)
      if (error) { setEditError('Error: ' + error.message); setEditGuardando(false); return }
      // Cancelación tarde resuelta con 0% (= a tiempo): recalcular las clases tomadas del plan
      if (editEstado === 'cancelada' && motivoCancelacion === 'cliente_tarde' && Number(honorarioCancelacion) === 0 && claseEditando.contratos?.id) {
        recalcularTomadasPlan(claseEditando.contratos.id)
      }
      // Solo cambió el estado: se pinta de inmediato en el horario; la recarga completa sigue en segundo plano
      if (!cambiaLugarOHora) {
        const { hora: _h, fecha: _f, salon_id: _s, profesor_id: _p, duracion_min: _d, ...camposEstado } = updatePayload
        setClases((prev: any[]) => prev.map((c: any) => c.id === claseEditando.id
          ? { ...c, ...camposEstado, numero_calculado: claseEditando.numero_calculado ?? c.numero_calculado }
          : c))
        actualizarSinEspera = true
      }
      if (editEstado !== claseEditando.estado) {
        auditar('cambiar_estado_clase', 'clases', claseEditando.id, {
          cliente: (claseEditando as any).contratos?.clientes?.nombre || '—',
          profesor: (claseEditando as any).profesores?.nombre || '—',
          fecha: claseEditando.fecha,
          de: claseEditando.estado, a: editEstado, motivo: updatePayload.motivo_cancelacion || null
        })
      }
      // Notificación al cancelar desde admin
      if (editEstado === 'cancelada') {
        const esTardia = updatePayload.cancelado_tarde
        await supabase.from('notificaciones').insert({
          tipo: esTardia ? 'cancelacion_tardia' : 'cancelacion_a_tiempo',
          mensaje: `${esTardia ? 'Cancelación tardía' : 'Cancelación a tiempo'} — ${claseEditando.contratos?.clientes?.nombre || '—'}`,
          detalle: `${claseEditando.fecha} ${editHora} · ${claseEditando.salones?.nombre || '—'} · ${claseEditando.profesores?.nombre || '—'}`,
          clase_id: claseEditando.id
        })
      }
    }

    setModalEditar(false)
    cargarClases(actualizarSinEspera)   // si ya se pintó el cambio, la recarga no pone el horario en blanco
    setEditGuardando(false)
  }

  async function borrarClase(alcance: 'esta' | 'futuras') {
    setEditGuardando(true)
    if (claseEditando.estado === 'dada' && !claseEditando.es_cortesia && claseEditando.contratos?.id) {
      // Leer clases_tomadas fresco de BD para evitar valor desactualizado del objeto en memoria
      const { data: ctFresh } = await supabase.from('contratos').select('clases_tomadas, duracion_min').eq('id', claseEditando.contratos.id).single()
      const durPlan  = ctFresh?.duracion_min || claseEditando.contratos?.duracion_min || claseEditando.duracion_min || 60
      const durClase = claseEditando.duracion_min || durPlan
      const fraccion = parseFloat((durClase / durPlan).toFixed(4))
      const clasesTomadas = Math.max(0, parseFloat(((ctFresh?.clases_tomadas || 0) - fraccion).toFixed(4)))
      const totalClases = claseEditando.contratos?.total_clases || 0
      const updateContrato: any = { clases_tomadas: clasesTomadas }
      if (totalClases > 0 && clasesTomadas < totalClases) updateContrato.estado = 'activo'
      await supabase.from('contratos').update(updateContrato).eq('id', claseEditando.contratos.id)    
    }
    if (alcance === 'futuras' && claseEditando.patron_id) {
      // Obtener IDs de clases futuras para limpiar bot_estados antes de borrar
      const { data: clasesFuturas } = await supabase.from('clases').select('id')
        .eq('patron_id', claseEditando.patron_id).gte('fecha', claseEditando.fecha)
      if (clasesFuturas?.length) {
        await supabase.from('bot_estados').delete().in('clase_id', clasesFuturas.map((c: any) => c.id))
      }
      const { error: errFuturas } = await supabase.from('clases').delete().eq('patron_id', claseEditando.patron_id).gte('fecha', claseEditando.fecha)
      if (errFuturas) { setEditError('Error al borrar: ' + errFuturas.message); setEditGuardando(false); return }
   } else {
      auditar('borrar_clase', 'clases', claseEditando.id, {
        fecha: claseEditando.fecha, hora: (claseEditando.hora || '').substring(0, 5),
        cliente: (claseEditando as any).contratos?.clientes?.nombre || '—',
        profesor: (claseEditando as any).profesores?.nombre || '—'
      })
      // Eliminar registros relacionados que puedan bloquear el borrado
      await supabase.from('bot_estados').delete().eq('clase_id', claseEditando.id)
      const { error: errBorrar } = await supabase.from('clases').delete().eq('id', claseEditando.id)
      if (errBorrar) { setEditError('Error al borrar: ' + errBorrar.message); setEditGuardando(false); return }
    }
    setModalEditar(false)
    cargarClases()
    setEditGuardando(false)
  }

 function getClasesSlot(salonId: string, hora: string, fecha: string) {
  const slotMin = horaAMinutos(hora)
  return clases.filter((c: any) => {
    if (c.salones?.id !== salonId || c.fecha !== fecha) return false
    if (filtroProfesorId && c.profesores?.id !== filtroProfesorId) return false
    const claseMin = horaAMinutos(c.hora?.substring(0, 5) || '00:00')
    return claseMin >= slotMin && claseMin < slotMin + 15
  })
}

  function getTallerSlot(salonId: string, hora: string, fecha: string) {
    const diaSemana = DIAS_LARGO[parseFechaLocal(fecha).getDay()]
    // Caso normal: taller recurrente (o vacacional en su rango) cuyo salón y hora coinciden
    const normal = talleres.find(t => {
      if (t.salon_id !== salonId || t.hora?.substring(0, 5) !== hora) return false
      if (filtroProfesorId && t.profesor_id !== filtroProfesorId) return false
      // Para vacacional: mostrar en todos los días del rango
      const esEsteDia = (t as any).fecha_fin_vacacional
        ? fecha >= (t as any).fecha_unica && fecha <= (t as any).fecha_fin_vacacional && ![0,6].includes(new Date(fecha + 'T12:00:00').getDay())
        : t.dia_semana === diaSemana
      if (!esEsteDia) return false
      // Si esta fecha tiene una sesión excepción que movió el taller a otro día/hora/salón, no mostrar aquí
      const tieneExcepcion = sesionesEstadoMap[`${t.id}-${fecha}`] !== undefined &&
        (sesionesHoraMap[`${t.id}-${fecha}`] || sesionesSalonMap[`${t.id}-${fecha}`])
      if (tieneExcepcion) {
        const horaExc = sesionesHoraMap[`${t.id}-${fecha}`] || t.hora?.substring(0, 5)
        const salonExc = sesionesSalonMap[`${t.id}-${fecha}`] || t.salon_id
        if (horaExc !== hora || salonExc !== salonId) return false
      }
      return true
    })
    if (normal) return normal
    // Caso excepción: sesión movida a otra hora/salón (mismo día u otro día), guardada en taller_sesiones.
    // Ya sabemos que la rama "normal" de arriba no encontró nada en esta celda exacta, así que no hace
    // falta volver a comparar el día de la semana del patrón base — eso solo descartaba casos válidos.
    return talleres.find(t => {
      if (filtroProfesorId && t.profesor_id !== filtroProfesorId) return false
      const horaOverride = sesionesHoraMap[`${t.id}-${fecha}`]
      const salonOverride = sesionesSalonMap[`${t.id}-${fecha}`] || t.salon_id
      if (!horaOverride) return false
      return horaOverride === hora && salonOverride === salonId && !!sesionesEstadoMap[`${t.id}-${fecha}`]
    }) || null
  }

  const hayEdicionReal = claseEditando && (
    editHora !== claseEditando.hora?.substring(0, 5) ||
    editFecha !== claseEditando.fecha ||
    editProfesorId !== claseEditando.profesores?.id ||
    editSalonId !== claseEditando.salones?.id ||
    editDuracion !== String(claseEditando.duracion_min)
  )

  return (
   <div style={{ display: 'flex', flexDirection: 'column', height: 'var(--app-height, 100vh)', overflow: 'hidden', maxWidth: '100%' }}>
      {/* Encabezado */}
      <div style={{ padding: '12px 24px', background: 'white', borderBottom: '1px solid #eef2f7', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <p style={{ margin: 0, color: '#333', fontSize: '18px', fontWeight: '700' }}>
            {vista === 'dia'
              ? formatFechaLarga(diaSeleccionado)
              : `${formatFechaMostrar(fechasSemana[0])} – ${formatFechaMostrar(fechasSemana[5])}, ${fechasSemana[0].getFullYear()}`}
          </p>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={sedeSeleccionada} onChange={e => setSedeSeleccionada(e.target.value)}
              style={{ padding: '7px 12px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', fontSize: '14px' }}>
              {sedes.map((s: any) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
            <span style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              {[{ key: 'T', nombre: 'Tunja' }, { key: 'C', nombre: 'Chicó' }, { key: 'R', nombre: 'Rosales' }].map(({ key, nombre }) => {
                const sede = sedes.find((s: any) => s.nombre.toLowerCase().includes(nombre.toLowerCase()))
                const activo = sede?.id === sedeSeleccionada
                return (
                  <span key={key} title={`Shift+${key} → ${nombre}`}
                    style={{ padding: '3px 7px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'default',
                      background: activo ? TEAL : '#e2e8f0', color: activo ? 'white' : '#64748b',
                      border: `1px solid ${activo ? TEAL : '#cbd5e1'}`, letterSpacing: '0.5px' }}>
                    ⇧{key}
                  </span>
                )
              })}
            </span>
            <select value={filtroProfesorId} onChange={e => setFiltroProfesorId(e.target.value)}
              style={{ padding: '7px 12px', border: `1px solid ${filtroProfesorId ? TEAL : TEAL_MID}`, borderRadius: '8px', fontSize: '14px', background: filtroProfesorId ? TEAL_LIGHT : 'white' }}>
              <option value="">Todos los profesores</option>
              {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
            <div style={{ display: 'flex', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', overflow: 'hidden' }}>
              {(['dia', 'semana'] as const).map(v => (
                <button key={v} onClick={() => setVista(v)} style={{
                  padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: '13px',
                  background: vista === v ? TEAL : 'white', color: vista === v ? 'white' : '#333'
                }}>{v === 'dia' ? 'Día' : 'Semana'}</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button onClick={() => {
                const d = new Date(vista === 'semana' ? fechaBase : diaSeleccionado)
                d.setDate(d.getDate() - (vista === 'semana' ? 7 : 1))
                vista === 'semana' ? setFechaBase(d) : setDiaSeleccionado(d)
              }} style={{ padding: '7px 12px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', background: 'white', cursor: 'pointer' }}>‹</button>
              <button onClick={() => { setFechaBase(new Date()); setDiaSeleccionado(new Date()) }}
                style={{ padding: '7px 12px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', background: 'white', cursor: 'pointer', fontSize: '13px' }}>Hoy</button>
              <button onClick={() => {
                const d = new Date(vista === 'semana' ? fechaBase : diaSeleccionado)
                d.setDate(d.getDate() + (vista === 'semana' ? 7 : 1))
                vista === 'semana' ? setFechaBase(d) : setDiaSeleccionado(d)
              }} style={{ padding: '7px 12px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', background: 'white', cursor: 'pointer' }}>›</button>
            </div>
            {vista === 'dia' && (
              <input type="date" value={formatFecha(diaSeleccionado)}
                onChange={e => {
                  const [y, m, d] = e.target.value.split('-').map(Number)
                  setDiaSeleccionado(new Date(y, m - 1, d))
                }}
                style={{ padding: '7px 12px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', fontSize: '13px' }} />
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '16px', marginTop: '8px', flexWrap: 'wrap' }}>
          {[
            { label: 'Programada', color: '#1d4ed8', bg: '#eff6ff' },
            { label: 'Confirmada', color: '#166534', bg: '#dcfce7' },
            { label: 'Dada',       color: '#854d0e', bg: '#fefce8' },
            { label: 'Cancelada',  color: '#991b1b', bg: '#fee2e2' },
          ].map(l => (
            <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <div style={{ width: '10px', height: '10px', borderRadius: '2px', background: l.bg, border: `1px solid ${l.color}` }} />
              <span style={{ fontSize: '12px', color: '#666' }}>{l.label}</span>
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: RECURRENTE_COLOR }}>8 sem</span>
            <span style={{ fontSize: '12px', color: '#666' }}>Semanas seguidas en el mismo horario</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <div style={{ width: '10px', height: '10px', borderRadius: '2px', background: TALLER_BG, border: `1px solid ${TALLER_BORDER}` }} />
            <span style={{ fontSize: '12px', color: '#666' }}>Taller</span>
          </div>
          {/* ── FIX 4: "Revisión pendiente" → "Inasistencia" ── */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <div style={{ width: '10px', height: '10px', borderRadius: '2px', background: '#fff7ed', border: '1px solid #fed7aa' }} />
            <span style={{ fontSize: '12px', color: '#666' }}>Inasistencia</span>
          </div>
        </div>
      </div>

      {/* Grilla */}
      <div style={{ flex: 1, overflow: 'auto' }}>
        {cargando && <p style={{ textAlign: 'center', color: '#666', padding: '20px' }}>Cargando...</p>}
        <table style={{ borderCollapse: 'collapse', minWidth: '100%', width: 'max-content' }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 3 }}>
            {vista === 'semana' ? (
              <>
                <tr style={{ background: TEAL }}>
                  <th rowSpan={2} style={{ padding: '10px 12px', color: 'white', fontSize: '12px', width: '64px', position: 'sticky', left: 0, background: TEAL, zIndex: 4, verticalAlign: 'middle' }}>Hora</th>
                  {fechasSemana.map((fecha, i) => (
                    <th key={`dia-${i}`} colSpan={salones.length} style={{
                      padding: '6px 4px', color: 'white', textAlign: 'center', fontWeight: '700', fontSize: '12px',
                      borderLeft: '3px solid rgba(255,255,255,0.6)', borderBottom: `2px solid ${TEAL_MID}`
                    }}>
                      {DIAS[i]} {formatFechaMostrar(fecha)}
                    </th>
                  ))}
                </tr>
                <tr style={{ background: TEAL }}>
                  {fechasSemana.flatMap((_, i) =>
                    salones.map((salon: any, j) => (
                      <th key={`salon-${i}-${salon.id}`} style={{
                        padding: '4px 4px', color: 'rgba(255,255,255,0.85)', textAlign: 'center',
                        fontSize: '10px', fontWeight: '400',
                        borderLeft: j === 0 ? '3px solid rgba(255,255,255,0.6)' : '1px solid rgba(255,255,255,0.15)',
                        width: '80px', minWidth: '80px', background: TEAL
                      }}>
                        {salon.nombre}
                      </th>
                    ))
                  )}
                </tr>
              </>
            ) : (
              <tr style={{ background: TEAL }}>
                <th style={{ padding: '10px 12px', color: 'white', fontSize: '12px', width: '64px', position: 'sticky', left: 0, background: TEAL, zIndex: 4 }}>Hora</th>
                {columns.map(col => (
                  <th key={`${col.salon.id}-${col.fecha}`} style={{
                    padding: '8px 10px', color: 'white', textAlign: 'center',
                    borderLeft: '1px solid rgba(255,255,255,0.2)',
                    width: '150px', minWidth: '140px'
                  }}>
                    <div style={{ fontWeight: '600', fontSize: '13px' }}>{col.header}</div>
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {HORAS.map((hora) => (
              <tr key={hora} style={{ borderTop: hora.endsWith(':00') ? '2px solid #e2e8f0' : '1px solid #f8fafc' }}>
                <td style={{
                  padding: '0 8px', fontSize: '11px',
                  color: hora.endsWith(':00') ? '#444' : 'transparent',
                  fontWeight: '600', background: '#fafbfc',
                  position: 'sticky', left: 0, zIndex: 1,
                  borderRight: '2px solid #e2e8f0', whiteSpace: 'nowrap',
                  width: '64px', height: `${ROW_H}px`, verticalAlign: 'top'
                }}>
                  {hora}
                </td>
                {columns.map(col => {
                  const cellKey = `${col.salon.id}-${col.fecha}-${hora}`
                  if (skipSet.has(cellKey)) return null
                  const cs = getClasesSlot(col.salon.id, hora, col.fecha)
                  const taller = getTallerSlot(col.salon.id, hora, col.fecha)
                  const mainClass = cs[0]
                  const rowSpanBase = taller
                    ? Math.max(1, Math.round((taller.duracion_min || 60) / 15))
                    : mainClass && mainClass.estado !== 'cancelada' ? Math.max(1, Math.round((mainClass.duracion_min || 60) / 15)) : 1
                  // Si hay taller, recortar rowSpan si una clase regular empieza en un slot intermedio
                  let rowSpan = rowSpanBase
                  if (taller && rowSpanBase > 1) {
                    const tallerInicio = horaAMinutos(hora)
                    for (let i = 1; i < rowSpanBase; i++) {
                      const min = tallerInicio + i * 15
                      const hh = Math.floor(min / 60)
                      const mm = min % 60
                      const slotHora = `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`
                      if (getClasesSlot(col.salon.id, slotHora, col.fecha).length > 0) {
                        rowSpan = i
                        break
                      }
                    }
                  }
                  const esCeldaPasada = esPasado(col.fecha)
                  return (
                    <td key={cellKey}
                      rowSpan={rowSpan}
                      onClick={() => { if (!mainClass && !taller) abrirSlot(col.salon, hora, col.fecha) }}
                      style={{
                        padding: 0, height: '1px', verticalAlign: 'top',
                        borderLeft: '1px solid #f1f5f9',
                        cursor: (mainClass || taller) ? 'default' : 'pointer',
                        width: vista === 'semana' ? '80px' : '150px', minWidth: vista === 'semana' ? '72px' : '140px',
                        background: esCeldaPasada && !mainClass && !taller ? '#f0f0f0' :
                        (!mainClass && !taller && (col.salon.nombre === 'Virtual' || col.salon.nombre === 'Domicilio')) ? '#f0f4f4' : undefined
                      }}
                      onMouseEnter={e => { if (!mainClass && !taller) e.currentTarget.style.background = TEAL_LIGHT }}
                      onMouseLeave={e => { if (!mainClass && !taller) e.currentTarget.style.background = esCeldaPasada ? '#fafafa' : '' }}
                      ref={el => {
                        if (el && vista === 'semana' && col.subheader === salones[0]?.nombre) {
                          el.style.borderLeft = '3px solid #cbd5e1'
                        }
                      }}
                    >
                      {taller && (() => {
                          const sesEst = sesionesEstadoMap[`${taller.id}-${col.fecha}`] || 'programada'
                          const bg = sesEst === 'dada' ? '#fefce8' : sesEst === 'cancelada' ? '#fee2e2' : sesEst === 'confirmada' ? TALLER_BG : '#f3f4f6'
                          const color = sesEst === 'dada' ? '#854d0e' : sesEst === 'cancelada' ? '#991b1b' : sesEst === 'confirmada' ? TEAL : '#9ca3af'
                          const border = sesEst === 'dada' ? '#fde68a' : sesEst === 'cancelada' ? '#fecaca' : sesEst === 'confirmada' ? TEAL_MID : '#e5e7eb'
                          return <div key="tc" onClick={e => abrirTaller(e, taller, col.fecha)} title="Clic para ver inscritos"
                            style={{ background: bg, color, border: `1px solid ${border}`, borderRadius: '6px', padding: '4px 7px',
                              fontSize: vista === 'dia' ? '13px' : '11px', cursor: 'pointer', height: 'calc(100% - 4px)',
                              overflow: 'hidden', boxSizing: 'border-box', margin: '2px 3px', opacity: sesEst === 'programada' ? 0.7 : 1 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '2px' }}>
                              <strong>🎸 {taller.nombre}</strong>
                              <span style={{ fontSize: '11px', fontWeight: '700', whiteSpace: 'nowrap', background: 'rgba(124,58,237,0.15)', padding: '1px 6px', borderRadius: '10px' }}>
                                {inscritosPorTaller[taller.id] || 0} 👤
                              </span>
                            </div>
                            {vista === 'dia' && <div style={{ fontSize: '12px', opacity: 0.85, marginTop: '1px' }}>{taller.profesores?.nombre}</div>}
                          </div>
                        })()}

                      {mainClass && !taller && (() => {
                        const col2 = getColorEstado(mainClass.es_cortesia ? 'dada' : mainClass.estado, mainClass.estado === 'cancelada' && !mainClass.cancelado_por_academia && mainClass.cancelado_tarde)
                        // número calculado en tiempo real desde la view de Supabase
                       const esProyectado = mainClass.estado === 'confirmada' && mainClass.numero_proyectado
                       const totalPlan = mainClass.contratos?.total_clases
                       const guiaFueraDePlan = mainClass.estado === 'programada' && totalPlan && mainClass.numero_guia > totalPlan + 0.0001
                       const numPlan = !totalPlan ? ''
                          : mainClass.estado === 'programada'
                            ? (mainClass.numero_guia && !guiaFueraDePlan ? `~${mainClass.numero_guia}/${totalPlan}` : '')
                            : mainClass.numero_calculado ? `${esProyectado ? '~' : ''}${mainClass.numero_calculado}/${totalPlan}` : ''
                        const colorNum = esProyectado ? '#b45309' : undefined
                        
                        return (
                          <div onClick={(e) => abrirClaseExistente(e, mainClass)} title="Clic para editar"
                            style={{
                              background: col2.bg, color: col2.color,
                              // Bordes por lado (no usar "border" junto con "borderLeft": al cambiar de estado,
                              // React reescribe el borde completo y se perdía la franja rosada)
                              borderTop: `1px solid ${col2.border}`, borderRight: `1px solid ${col2.border}`, borderBottom: `1px solid ${col2.border}`,
                              borderLeft: `1px solid ${col2.border}`,
                              borderRadius: '6px', padding: '4px 7px',
                              fontSize: vista === 'dia' ? '13px' : '11px',
                              cursor: 'pointer', height: 'calc(100% - 4px)',
                              overflow: 'hidden', boxSizing: 'border-box', margin: '2px 3px'
                            }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '2px' }}>
                              <strong style={{ lineHeight: '1.3', fontSize: vista === 'dia' ? '13px' : '10px', wordBreak: 'break-word', flex: 1, minWidth: 0 }}>
                                {mainClass.contratos?.clientes?.nombre}
                              </strong>
                              <div style={{ display: 'flex', gap: '2px', flexShrink: 0, alignItems: 'center' }}>
                                {numPlan && vista === 'dia' && (
                                  <span style={{ fontSize: '12px', fontWeight: '700', opacity: 0.9, whiteSpace: 'nowrap',
                                    color: guiaFueraDePlan ? '#b91c1c' : mainClass.estado === 'programada' ? '#b45309' : undefined }}>{numPlan}</span>
                                )}
                                {mainClass.estado === 'cancelada' && !mainClass.cancelado_por_academia && <span style={{ fontSize: '23px' }}>⚠️</span>}
                                {mainClass.estado === 'cancelada' && !mainClass.cancelado_por_academia && mainClass.honorario_valor === null && vista === 'dia' && (
                                <span style={{ fontSize: '23px', background: '#fff7ed', color: '#c2410c', padding: '1px 4px', borderRadius: '4px', fontWeight: '700' }}>💰</span>
                                  )}
                              </div>
                            </div>
                            {guiaFueraDePlan && vista === 'dia' && (
                              <div title="El plan ya no alcanza para esta clase: hay que renovarlo"
                                style={{ fontSize: '11px', fontWeight: 700, color: '#b91c1c', whiteSpace: 'nowrap', marginTop: '1px' }}>
                                ⚠️ Plan completo
                              </div>
                            )}
                            {(() => {
                              // Etiqueta rosada de semanas seguidas: abajo a la derecha, en el renglón del instrumento
                              // (o del profesor si la clase es corta; en la vista semanal, en un renglón propio)
                              const ns = semanasMap[mainClass.id] || 0
                              const txt = ns > MAX_SEMANAS ? `${MAX_SEMANAS}+` : String(ns)
                              const etiqueta = ns >= 2 ? (
                                <span title={`${txt} semanas seguidas en este mismo día y hora`}
                                  style={{ fontSize: vista === 'dia' ? '11px' : '9px', fontWeight: 700, color: RECURRENTE_COLOR, flexShrink: 0,
                                    lineHeight: 1.4, whiteSpace: 'nowrap', marginLeft: 'auto' }}>
                                  {txt} sem
                                </span>
                              ) : null
                              if (vista !== 'dia') return etiqueta ? <div style={{ display: 'flex', marginTop: '1px' }}>{etiqueta}</div> : null
                              const conInstrumento = rowSpan >= 3
                              return (
                                <>
                                  {mainClass.profesores?.nombre && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '1px' }}>
                                      <span style={{ fontSize: '12px', opacity: 0.85, minWidth: 0 }}>{mainClass.profesores.nombre}</span>
                                      {!conInstrumento && etiqueta}
                                    </div>
                                  )}
                                  {conInstrumento && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '1px' }}>
                                      <span style={{ fontSize: '11px', opacity: 0.75, minWidth: 0 }}>{mainClass.contratos?.instrumentos?.nombre}</span>
                                      {etiqueta}
                                    </div>
                                  )}
                                  {!mainClass.profesores?.nombre && !conInstrumento && etiqueta && <div style={{ display: 'flex' }}>{etiqueta}</div>}
                                </>
                              )
                            })()}
                          </div>
                        )
                      })()}
                      {cs.slice(1).map((c: any) => {
                        const col2 = getColorEstado(c.estado)
                        return (
                          <div key={c.id} onClick={(e) => abrirClaseExistente(e, c)}
                            style={{ background: col2.bg, color: col2.color, border: `1px solid ${col2.border}`, borderRadius: '4px', padding: '2px 6px', fontSize: '11px', marginTop: '2px', cursor: 'pointer' }}>
                            {c.contratos?.clientes?.nombre} ⚠️
                          </div>
                        )
                      })}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ══ MODAL CREAR ══ */}
      {modalAbierto && slotSeleccionado && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'white', borderRadius: '16px', width: '90%', maxWidth: '480px', overflow: 'hidden', boxShadow: '0 8px 32px rgba(0,0,0,0.2)' }}>
            <div style={{ background: tipoModal === 'taller' ? TALLER_COLOR : TEAL, padding: '18px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h3 style={{ margin: 0, color: 'white', fontSize: '17px' }}>
                  {tipoModal === 'taller' ? '🎸 Nuevo taller' : 'Asignar clase'}
                </h3>
                <p style={{ margin: '2px 0 0', color: 'rgba(255,255,255,0.7)', fontSize: '12px' }}>{slotSeleccionado.salon.nombre}</p>
                <p style={{ margin: '6px 0 0', color: 'white', fontSize: '18px', fontWeight: '700' }}>
                  {formatFechaLarga(parseFechaLocal(slotSeleccionado.fecha))} · {slotSeleccionado.hora}
                </p>
              </div>
              <button onClick={() => setModalAbierto(false)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer' }}>✕</button>
            </div>

            <div style={{ display: 'flex', borderBottom: '1px solid #eef2f7' }}>
              {[{ key: 'clase', label: '📚 Clase regular' }, { key: 'taller', label: '🎸 Taller' }].map(op => (
                <button key={op.key} onClick={() => setTipoModal(op.key as any)} style={{
                  flex: 1, padding: '12px', border: 'none', cursor: 'pointer', fontSize: '14px', fontWeight: '600',
                  background: tipoModal === op.key ? (op.key === 'taller' ? TALLER_BG : TEAL_LIGHT) : 'white',
                  color: tipoModal === op.key ? (op.key === 'taller' ? TALLER_COLOR : TEAL) : '#888',
                  borderBottom: tipoModal === op.key ? `2px solid ${op.key === 'taller' ? TALLER_COLOR : TEAL}` : '2px solid transparent'
                }}>{op.label}</button>
              ))}
            </div>

            <div style={{ padding: '20px 24px', maxHeight: '65vh', overflowY: 'auto' }}>
              {tipoModal === 'clase' && (
                <>
                  <div style={{ marginBottom: '14px', position: 'relative' }}>
                    <label style={labelStyle}>Cliente</label>
                    <input placeholder="Buscar cliente..." value={busquedaCliente}
                      onChange={e => buscarClientes(e.target.value)} style={fieldStyle} />
                    {clientesBuscados.length > 0 && (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 10, maxHeight: '200px', overflow: 'auto' }}>
                        {clientesBuscados.map((c: any) => (
                          <div key={c.id} onClick={() => seleccionarCliente(c)}
                            style={{ padding: '9px 14px', cursor: 'pointer', fontSize: '13px', borderBottom: '1px solid #f1f5f9' }}
                            onMouseEnter={e => e.currentTarget.style.background = TEAL_LIGHT}
                            onMouseLeave={e => e.currentTarget.style.background = 'white'}>
                            <strong>{c.nombre}</strong>
                            <div style={{ fontSize: '11px', color: '#888' }}>{c.grupo_whatsapp}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {clienteSeleccionado && !cargandoContratos && contratos.length === 0 && (
                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: '700', color: '#991b1b' }}>🚫 Sin plan activo</p>
                      <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#7f1d1d' }}>Este cliente no tiene un plan activo. Crea el plan desde <strong>Clientes</strong> antes de asignar la clase.</p>
                      <button
                        onClick={renovarUltimoPlan}
                        disabled={renovando}
                        style={{ marginTop: '10px', padding: '7px 14px', background: renovando ? '#9ca3af' : '#991b1b', color: 'white', border: 'none', borderRadius: '7px', cursor: renovando ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: '600' }}>
                        {renovando ? 'Renovando...' : '🔄 Renovar último plan'}
                      </button>
                    </div>
                  )}

                  {contratos.length > 0 && (
                    <div style={{ marginBottom: '14px' }}>
                      <label style={labelStyle}>Plan</label>
                      <select value={(contratoSeleccionado as any)?.id || ''} onChange={e => { seleccionarContrato(e.target.value); setConfirmarSedeDiferente(false) }} style={fieldStyle}>
                        {contratos.map((ct: any) => {
                          const sedePlan = sedes.find(s => s.id === ct.sede_id)?.nombre || '?'
                          return (
                            <option key={ct.id} value={ct.id}>
                              {ct.instrumentos?.nombre || '—'} · {sedePlan} · {ct.profesores?.nombre || '—'} · {ct.clases_tomadas}/{ct.total_clases} · {ct.duracion_min}min
                            </option>
                          )
                        })}
                      </select>
                    </div>
                  )}

                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Profesor</label>
                    <select value={profesorId} onChange={e => {
                      setProfesorId(e.target.value)
                      calcularAvisosCrear(contratoSeleccionado, e.target.value, duracion, slotSeleccionado?.salon?.sede_id || '')
                    }} style={fieldStyle}>
                      <option value="">— Seleccionar profesor —</option>
                      {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  </div>

                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Duración</label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {DURACIONES.map(d => (
                        <button key={d} onClick={() => {
                          setDuracion(d)
                          calcularAvisosCrear(contratoSeleccionado, profesorId, d, slotSeleccionado?.salon?.sede_id || '')
                        }} style={{
                          flex: 1, padding: '9px', border: `1px solid ${duracion === d ? TEAL : TEAL_MID}`,
                          borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
                          background: duracion === d ? TEAL : 'white', color: duracion === d ? 'white' : '#333',
                          fontWeight: duracion === d ? '600' : '400'
                        }}>{d}min</button>
                      ))}
                    </div>
                  </div>

                  {avisoCrear.length > 0 && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                      <p style={{ margin: '0 0 4px', fontSize: '13px', fontWeight: '600', color: '#92400e' }}>⚠️ Estás modificando:</p>
                      <ul style={{ margin: 0, paddingLeft: '18px' }}>
                        {avisoCrear.map((a, i) => <li key={i} style={{ fontSize: '13px', color: '#78350f', marginBottom: '2px' }}>{a}</li>)}
                      </ul>
                    </div>
                  )}
                   
                  <div style={{ marginBottom: '20px', background: TEAL_LIGHT, borderRadius: '10px', padding: '12px 14px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', fontWeight: '500', color: '#333' }}>
                      <input type="checkbox" checked={recurrente} onChange={e => setRecurrente(e.target.checked)} />
                      🔁 Repetir semanalmente
                    </label>
                    {recurrente && (
                      <div style={{ marginTop: '10px' }}>
                        <label style={{ ...labelStyle, marginBottom: '6px' }}>Repetir hasta:</label>
                        <input type="date" value={fechaFinRecurrencia}
                          min={slotSeleccionado?.fecha || formatFecha(new Date())}
                          onChange={e => setFechaFinRecurrencia(e.target.value)} style={fieldStyle} />
                        {fechaFinRecurrencia && slotSeleccionado?.fecha && (() => {
                          const semanas = Math.floor((parseFechaLocal(fechaFinRecurrencia).getTime() - parseFechaLocal(slotSeleccionado.fecha).getTime()) / (7 * 24 * 60 * 60 * 1000)) + 1
                          return semanas > 0 ? <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#666' }}>Se crearán aprox. <strong>{semanas}</strong> clases · mismo día y hora</p> : null
                        })()}
                      </div>
                    )}
                  </div>

                  {error && <p style={{ color: '#ef4444', fontSize: '13px', marginBottom: '12px' }}>{error}</p>}

                  {confirmarSedeDiferente && (
                    <div style={{ background: '#fff7ed', border: '2px solid #f97316', borderRadius: '10px', padding: '14px', marginBottom: '14px' }}>
                      <p style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: '700', color: '#c2410c' }}>⚠️ Sede diferente</p>
                      <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#9a3412' }}>
                        El plan es de <strong>{sedes.find(s => s.id === (contratoSeleccionado as any)?.sede_id)?.nombre}</strong>, pero el salón está en <strong>{sedes.find(s => s.id === slotSeleccionado?.salon?.sede_id)?.nombre || 'otra sede'}</strong>.
                      </p>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={guardarClase} disabled={guardando} style={{ flex: 1, padding: '9px', background: '#c2410c', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}>Crear de todas formas</button>
                        <button onClick={() => setConfirmarSedeDiferente(false)} style={{ padding: '9px 16px', background: 'white', color: '#333', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Cancelar</button>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button onClick={guardarClase} disabled={guardando} style={{ flex: 1, padding: '11px', background: TEAL, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '15px', fontWeight: '500' }}>
                      {guardando ? 'Verificando...' : recurrente ? `Crear clases hasta ${fechaFinRecurrencia}` : 'Asignar clase'}
                    </button>
                    <button onClick={() => setModalAbierto(false)} style={{ padding: '11px 18px', background: '#f1f5f9', color: '#334155', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' }}>Cancelar</button>
                  </div>
                </>
              )}

              {tipoModal === 'taller' && (
                <>
                  <div style={{ background: TALLER_BG, borderRadius: '10px', padding: '10px 14px', marginBottom: '16px', fontSize: '13px', color: TALLER_COLOR }}>
                    {tallerVacacional
                      ? <>☀️ Taller vacacional · <strong>{slotSeleccionado.hora}</strong> en <strong>{slotSeleccionado.salon.nombre}</strong> · del <strong>{slotSeleccionado.fecha}</strong> al <strong>{tallerFechaFin || '?'}</strong></>
                      : <>Se repetirá cada <strong>{DIAS_LARGO[parseFechaLocal(slotSeleccionado.fecha).getDay()]}</strong> a las <strong>{slotSeleccionado.hora}</strong> en <strong>{slotSeleccionado.salon.nombre}</strong></>
                    }
                  </div>
                  {/* Tipo de taller */}
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                    {(['regular', 'vacacional'] as const).map(tipo => (
                      <button key={tipo} type="button" onClick={() => setTallerVacacional(tipo === 'vacacional')}
                        style={{ flex: 1, padding: '9px', borderRadius: '8px',
                          border: `2px solid ${tallerVacacional === (tipo === 'vacacional') ? TALLER_COLOR : '#e2e8f0'}`,
                          background: tallerVacacional === (tipo === 'vacacional') ? '#f3e8ff' : 'white',
                          color: tallerVacacional === (tipo === 'vacacional') ? TALLER_COLOR : '#888',
                          cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}>
                        {tipo === 'regular' ? '📅 Semanal' : '☀️ Vacacional'}
                      </button>
                    ))}
                  </div>
                  {tallerVacacional && (
                    <div style={{ marginBottom: '14px' }}>
                      <label style={labelStyle}>Fecha fin del taller ☀️ *</label>
                      <input type="date" value={tallerFechaFin} onChange={e => setTallerFechaFin(e.target.value)}
                        min={slotSeleccionado?.fecha}
                        style={{ ...fieldStyle, boxSizing: 'border-box' as const }} />
                      <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#888' }}>
                        Se creará un taller para cada día desde {slotSeleccionado?.fecha} hasta la fecha fin.
                      </p>
                    </div>
                  )}
                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Nombre del taller *</label>
                    <input value={tallerNombre} onChange={e => setTallerNombre(e.target.value)} placeholder="Ej: Taller de guitarra eléctrica" style={fieldStyle} />
                  </div>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Profesor *</label>
                    <select value={tallerProfesorId} onChange={e => setTallerProfesorId(e.target.value)} style={fieldStyle}>
                      <option value="">— Seleccionar —</option>
                      {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  </div>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Duración</label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {DURACIONES_TALLER.map(d => (
                        <button key={d} onClick={() => setTallerDuracion(d)} style={{
                          flex: 1, padding: '9px', border: `2px solid ${tallerDuracion === d ? TALLER_COLOR : TEAL_MID}`,
                          borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
                          background: tallerDuracion === d ? TALLER_BG : 'white',
                          color: tallerDuracion === d ? TALLER_COLOR : '#333',
                          fontWeight: tallerDuracion === d ? '600' : '400'
                        }}>{d}min</button>
                      ))}
                    </div>
                  </div>
                  {tallerVacacional ? (
                    <div style={{ marginBottom: '20px' }}>
                      <label style={labelStyle}>Valor del vacacional por estudiante ($)</label>
                      <input type="number" min={0} value={tallerValor} onChange={e => setTallerValor(e.target.value)} placeholder="Ej. 250000" style={fieldStyle} />
                    </div>
                  ) : (
                    <p style={{ margin: '0 0 20px', fontSize: '12px', color: '#64748b' }}>
                      Precio: lista de talleres (4 clases $155.000 · 8 clases $279.000). Se puede ajustar en cada inscripción.
                    </p>
                  )}
                  {tallerError && <p style={{ color: '#ef4444', fontSize: '13px', marginBottom: '12px' }}>{tallerError}</p>}
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button onClick={crearTaller} disabled={tallerGuardando} style={{ flex: 1, padding: '11px', background: TALLER_COLOR, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '15px', fontWeight: '500' }}>
                      {tallerGuardando ? 'Creando...' : 'Crear taller'}
                    </button>
                    <button onClick={() => setModalAbierto(false)} style={{ padding: '11px 18px', background: '#f1f5f9', color: '#334155', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' }}>Cancelar</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL VER / EDITAR TALLER ══ */}
      {modalVerTaller && tallerViendo && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'white', borderRadius: '16px', width: '90%', maxWidth: '500px', overflow: 'hidden', boxShadow: '0 8px 32px rgba(0,0,0,0.2)', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ background: TALLER_COLOR, padding: '18px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexShrink: 0 }}>
              <div>
                <h3 style={{ margin: 0, color: 'white', fontSize: '17px' }}>🎸 {tallerViendo.nombre}</h3>
                <p style={{ margin: '4px 0 0', color: 'rgba(255,255,255,0.8)', fontSize: '13px' }}>
                  {sesionActual?.profesor_id && sesionActual.profesor_id !== tallerViendo?.profesor_id ? `${profesores.find((p: any) => p.id === sesionActual.profesor_id)?.nombre || tallerViendo.profesores?.nombre} (reemplazo)` : tallerViendo.profesores?.nombre}
                  {' · '}{sesionActual?.salon_id && sesionActual.salon_id !== tallerViendo?.salon_id ? `${todosSalones.find((s: any) => s.id === sesionActual.salon_id)?.nombre || tallerViendo.salones?.nombre} (cambio de salón)` : tallerViendo.salones?.nombre}
                  {' · '}{tallerViendo.dia_semana} {sesionActual?.hora && sesionActual.hora.substring(0,5) !== tallerViendo.hora?.substring(0,5) ? `${sesionActual.hora.substring(0,5)} (cambio de hora)` : tallerViendo.hora?.substring(0, 5)}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button onClick={() => { setModoEdicionTaller(!modoEdicionTaller); setConfirmarBorrarTaller(false) }}
                  style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', fontSize: '13px' }}>
                  {modoEdicionTaller ? '👁 Ver inscritos' : '✏️ Editar'}
                </button>
                <button onClick={() => setModalVerTaller(false)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer' }}>✕</button>
              </div>
            </div>

            <div style={{ overflowY: 'auto', flex: 1, padding: '20px 24px' }}>
              {!modoEdicionTaller ? (
                <>
                  <div style={{ background: '#fafbfc', border: '1px solid #eef2f7', borderRadius: '10px', padding: '12px 16px', marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: '600', color: '#555' }}>Sesión del {fechaSesionViendo}</p>
                      <span style={{
                        padding: '2px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: '600',
                        background: sesionActual?.estado === 'dada' ? '#fefce8' : sesionActual?.estado === 'cancelada' ? '#fee2e2' : '#eff6ff',
                        color: sesionActual?.estado === 'dada' ? '#854d0e' : sesionActual?.estado === 'cancelada' ? '#991b1b' : '#1d4ed8'
                      }}>
                        {sesionActual?.estado || 'programada'}
                      </span>
                    </div>
                    {sesionActual?.estado !== 'cancelada' && (
                      <div style={{ marginBottom: '10px' }}>
                        <label style={{ fontSize: '12px', color: '#555', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Profesor de esta sesión</label>
                        <select
                          value={sesionActual?.profesor_id || tallerViendo?.profesor_id || ''}
                          onChange={async e => {
                            const nuevoProf = e.target.value
                            if (!nuevoProf) return
                            // Cambia el profesor SOLO de esta sesión. El honorario se recalcula solo (si no fue editado a mano).
                            if (sesionActual?.id) {
                              const { data: upd } = await supabase.from('taller_sesiones').update({ profesor_id: nuevoProf }).eq('id', sesionActual.id).select().single()
                              setSesionActual((prev: any) => ({ ...prev, ...(upd || { profesor_id: nuevoProf }) }))
                            } else {
                              const { data: newSes } = await supabase.from('taller_sesiones')
                                .insert({ taller_id: tallerViendo.id, fecha: fechaSesionViendo, estado: 'programada', profesor_id: nuevoProf })
                                .select().single()
                              if (newSes) {
                                setSesionActual(newSes)
                                setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'programada' }))
                              }
                            }
                            auditar('cambiar_profesor_sesion_taller', 'taller_sesiones', sesionActual?.id, { taller: tallerViendo.nombre, fecha: fechaSesionViendo, profesor_id: nuevoProf })
                          }}
                          style={{ width: '100%', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px' }}>
                          {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}{p.id === tallerViendo?.profesor_id ? ' (titular)' : ''}</option>)}
                        </select>
                      </div>
                    )}
                    {sesionActual?.estado === 'cancelada' ? (
                      <div>
                        <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#991b1b', fontWeight: '600' }}>⚠️ Sesión cancelada</p>
                        <div style={{ marginBottom: '8px' }}>
                          <label style={{ fontSize: '12px', color: '#555', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Reasignar profesor</label>
                          <select
                            value={sesionActual?.profesor_id || tallerViendo?.profesor_id || ''}
                            onChange={async e => {
                              const nuevoProf = e.target.value
                              if (!nuevoProf) return
                              // Reemplazo SOLO para esta sesión (el profesor del taller no cambia)
                              if (sesionActual?.id) {
                                await supabase.from('taller_sesiones').update({ estado: 'confirmada', profesor_id: nuevoProf }).eq('id', sesionActual.id)
                                setSesionActual((prev: any) => ({ ...prev, estado: 'confirmada', profesor_id: nuevoProf }))
                              } else {
                                const { data: newSes } = await supabase.from('taller_sesiones')
                                  .insert({ taller_id: tallerViendo.id, fecha: fechaSesionViendo, estado: 'confirmada', profesor_id: nuevoProf })
                                  .select().single()
                                if (newSes) setSesionActual(newSes)
                              }
                              auditar('cambiar_profesor_sesion_taller', 'taller_sesiones', sesionActual?.id, { taller: tallerViendo.nombre, fecha: fechaSesionViendo, profesor_id: nuevoProf })
                              setSesionesEstadoMap(prev => ({ ...prev, [`${tallerViendo.id}-${fechaSesionViendo}`]: 'confirmada' }))
                              // Refresh talleres to show new professor
                              await cargarTalleres()
                            }}
                            style={{ width: '100%', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px' }}>
                            <option value="">— Seleccionar nuevo profesor —</option>
                            {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                          </select>
                        </div>
                        <button onClick={async () => {
                          if (window.confirm('¿Borrar esta sesión cancelada?')) {
                            if (sesionActual?.id) {
                              await supabase.from('taller_asistencias').delete().eq('sesion_id', sesionActual.id)
                              await supabase.from('taller_confirmaciones').delete().eq('sesion_id', sesionActual.id)
                              await supabase.from('taller_sesiones').delete().eq('id', sesionActual.id)
                            }
                            setSesionActual(null)
                            setSesionesEstadoMap(prev => { const n = {...prev}; delete n[`${tallerViendo.id}-${fechaSesionViendo}`]; return n })
                          }
                        }} style={{ width: '100%', padding: '8px', background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '600' }}>
                          🗑 Borrar esta sesión
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {[
                          { est: 'programada', label: 'Programada', bg: '#eff6ff', color: '#1d4ed8' },
                          { est: 'confirmada', label: 'Confirmada', bg: '#dcfce7', color: '#166534' },
                          { est: 'dada', label: 'Dada', bg: '#fefce8', color: '#854d0e' },
                          { est: 'cancelada', label: 'Cancelada', bg: '#fee2e2', color: '#991b1b' },
                        ].map(op => {
                          const esActual = (sesionActual?.estado || 'programada') === op.est
                          return (
                            <button key={op.est} onClick={() => {
                              if (op.est === 'dada') {
                                const hay = Object.values(asistenciasSesion).some(v => v === true)
                                if (!hay) { alert('Selecciona al menos un asistente antes de marcar la sesión como dada'); return }
                              }
                              !esActual && marcarSesion(op.est)
                            }}
                              disabled={guardandoSesion || esActual}
                              style={{ flex: 1, padding: '6px', borderRadius: '8px', cursor: esActual ? 'default' : 'pointer', fontSize: '12px', fontWeight: '600', border: `1px solid ${esActual ? op.color : '#e2e8f0'}`, background: esActual ? op.bg : 'white', color: esActual ? op.color : '#666' }}>
                              {op.label}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                  {/* Mover sesión a otra fecha/hora */}
                  <div style={{ background: '#fafbfc', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
                    <p style={{ margin: '0 0 10px', fontSize: '13px', fontWeight: '700', color: '#374151' }}>📅 Mover esta sesión</p>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', fontWeight: '600', color: '#6b7280', marginBottom: '4px' }}>Fecha</label>
                        <input type="date" value={sesionFechaOverride} onChange={e => setSesionFechaOverride(e.target.value)}
                          style={{ width: '100%', padding: '8px 10px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', fontSize: '13px', boxSizing: 'border-box' as const }} />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', fontWeight: '600', color: '#6b7280', marginBottom: '4px' }}>Hora</label>
                        <select value={sesionHoraOverride} onChange={e => setSesionHoraOverride(e.target.value)}
                          style={{ width: '100%', padding: '8px 10px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', fontSize: '13px' }}>
                          {HORAS.map(h => <option key={h} value={h}>{h}</option>)}
                        </select>
                      </div>
                    </div>
                    <div style={{ marginBottom: '10px' }}>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: '600', color: '#6b7280', marginBottom: '4px' }}>Salón</label>
                      <select value={sesionSalonOverride} onChange={e => setSesionSalonOverride(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', border: `1px solid ${TEAL_MID}`, borderRadius: '8px', fontSize: '13px' }}>
                        {todosSalones.filter((s: any) => s.sede_id === tallerViendo?.salones?.sede_id).map((s: any) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                      </select>
                    </div>
                    {(sesionFechaOverride !== fechaSesionViendo
                      || sesionHoraOverride !== (sesionActual?.hora?.substring(0,5) || tallerViendo?.hora?.substring(0,5) || '')
                      || sesionSalonOverride !== (sesionActual?.salon_id || tallerViendo?.salon_id || '')) ? (
                      <button onClick={async (e) => {
                        e.stopPropagation()
                        if (sesionActual?.id) {
                          // Sesión existe — actualizar por id
                          await supabase.from('taller_sesiones')
                            .update({ fecha: sesionFechaOverride, hora: sesionHoraOverride + ':00', salon_id: sesionSalonOverride || tallerViendo.salon_id })
                            .eq('id', sesionActual.id)
                        } else {
                          // No existe — crear con upsert para evitar 409
                          await supabase.from('taller_sesiones')
                            .upsert({ taller_id: tallerViendo.id, fecha: sesionFechaOverride, hora: sesionHoraOverride + ':00', estado: 'programada', salon_id: sesionSalonOverride || tallerViendo.salon_id },
                              { onConflict: 'taller_id,fecha' })
                        }
                        setModalVerTaller(false)
                        await cargarTalleres()
                      }}
                        style={{ width: '100%', padding: '8px', background: TEAL, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '700' }}>
                        Mover esta sesión →
                      </button>
                    ) : (
                      <p style={{ margin: 0, fontSize: '11px', color: '#9ca3af', fontStyle: 'italic' }}>Cambia la fecha, hora o salón para mover solo esta sesión</p>
                    )}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <p style={{ margin: 0, fontSize: '15px', fontWeight: '600', color: '#333' }}>
                      Inscritos esta sesión <span style={{ color: TALLER_COLOR }}>({inscritosDelTaller.length})</span>
                    </p>
                  </div>
                  {inscritosDelTaller.length === 0
                    ? <p style={{ textAlign: 'center', color: '#aaa', padding: '24px 0', fontSize: '14px' }}>Sin inscritos esta sesión</p>
                    : (<>
                        {/* PROGRAMADA: show confirmation checkboxes */}
                        {(!sesionActual || sesionActual.estado === 'programada') && (
                          <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#1d4ed8', fontStyle: 'italic' }}>
                            Selecciona los estudiantes que confirmaron asistencia para esta sesión.
                          </p>
                        )}
                        {sesionActual?.estado === 'confirmada' && (
                          <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#166534', fontStyle: 'italic' }}>
                            Selecciona los estudiantes que asistieron a esta sesión.
                          </p>
                        )}
                        {sesionActual?.estado === 'dada' && (
                          <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#854d0e', fontStyle: 'italic' }}>
                            Sesión dada — asistentes registrados.
                          </p>
                        )}
                        {inscritosDelTaller.map((ins: any, i) => {
                          const sesionId = sesionActual?.id
                          const esProg = !sesionActual || sesionActual.estado === 'programada'
                          const esConfirmadaODada = sesionActual?.estado === 'confirmada' || sesionActual?.estado === 'dada'
                          const confirmado = confirmacionesSesion.has(ins.id)
                          const asistio = asistenciasSesion[ins.id]
                          return (
                            <div key={ins.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: '8px', background: i % 2 === 0 ? '#fafbfc' : 'white', marginBottom: '4px' }}>
                              <div style={{ flex: 1 }}>
                                <p style={{ margin: 0, fontWeight: '500', fontSize: '14px' }}>{ins.clientes?.nombre || '—'}</p>
                                <p style={{ margin: 0, fontSize: '12px', color: '#888' }}>{ins.clientes?.telefono || '—'}</p>
                              </div>
                              {/* In confirmada/dada: show confirmed badge + toggle confirmation + attendance checkbox */}
                              {sesionActual?.estado === 'dada' && (
                                <button onClick={() => toggleAsistenciaSesion(sesionId, ins.id, asistio === true ? null : true)}
                                  disabled={guardandoAsistencia}
                                  style={{ marginRight: '8px', padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                                    background: asistio === true ? '#dcfce7' : '#f1f5f9',
                                    color: asistio === true ? '#166534' : '#94a3b8',
                                    border: `1px solid ${asistio === true ? '#bbf7d0' : '#e2e8f0'}` }}>
                                  {asistio === true ? '✓ Asistió' : '✗ No asistió'}
                                </button>
                              )}
                              {sesionActual?.estado === 'confirmada' && (
                                <span onClick={() => toggleConfirmacion(ins.id)}
                                  style={{ marginRight: '8px', padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                                    background: confirmado ? '#eff6ff' : '#f1f5f9', color: confirmado ? '#1d4ed8' : '#94a3b8',
                                    border: confirmado ? '1px solid #bfdbfe' : '1px solid #e2e8f0' }}>
                                  {confirmado ? '✓ Confirmó' : 'No confirmó'}
                                </span>
                              )}
                              {/* Confirmation checkbox — visible in programada state */}
                              {esProg && (
                                <button onClick={() => toggleConfirmacion(ins.id)}
                                  disabled={guardandoConfirmacion}
                                  style={{ width: '32px', height: '32px', borderRadius: '8px', border: confirmado ? '2px solid #1d4ed8' : '1px solid #e2e8f0', background: confirmado ? '#eff6ff' : 'white', color: confirmado ? '#1d4ed8' : '#aaa', cursor: 'pointer', fontSize: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  {confirmado ? '✓' : ''}
                                </button>
                              )}
                              {/* Attendance checkbox — only for confirmada, read-only for dada */}
                              {sesionActual?.estado === 'confirmada' && (
                                <button onClick={() => toggleAsistenciaSesion(sesionId, ins.id, asistio === true ? null : true)}
                                  disabled={guardandoAsistencia}
                                  style={{ width: '32px', height: '32px', borderRadius: '8px', border: asistio === true ? '2px solid #166534' : '1px solid #e2e8f0', background: asistio === true ? '#dcfce7' : 'white', color: asistio === true ? '#166534' : '#aaa', cursor: 'pointer', fontSize: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  {asistio === true ? '✓' : ''}
                                </button>
                              )}
                              {/* Read-only badge for other states */}
                              {!esProg && !esConfirmadaODada && (
                                <span style={{ fontSize: '12px', color: '#aaa' }}>—</span>
                              )}
                            </div>
                          )
                        })}
                      </>)
                  }
                  <button onClick={() => setModalVerTaller(false)} style={{ width: '100%', marginTop: '16px', padding: '10px', background: '#f1f5f9', color: '#334155', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' }}>Cerrar</button>
                </>
              ) : (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={labelStyle}>Nombre del taller *</label>
                      <input value={teNombre} onChange={e => setTeNombre(e.target.value)} style={fieldStyle} />
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={labelStyle}>Profesor *</label>
                      <select value={teProfesorId} onChange={e => setTeProfesorId(e.target.value)} style={fieldStyle}>
                        <option value="">— Seleccionar —</option>
                        {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                      </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={labelStyle}>Salón *</label>
                      <select value={teSalonId} onChange={e => setTeSalonId(e.target.value)} style={fieldStyle}>
                        <option value="">— Seleccionar —</option>
                        {todosSalones.filter((s: any) => s.sede_id === tallerViendo?.salones?.sede_id).map((s: any) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                      </select>
                    </div>
                    {(tallerViendo as any).tipo === 'vacacional' ? (<>
                      <div>
                        <label style={labelStyle}>Fecha inicio</label>
                        <input type="date" value={teFechaUnica} onChange={e => setTeFechaUnica(e.target.value)} style={fieldStyle} />
                      </div>
                      <div>
                        <label style={labelStyle}>Fecha fin</label>
                        <input type="date" value={teFechaFin} min={teFechaUnica} onChange={e => setTeFechaFin(e.target.value)} style={fieldStyle} />
                      </div>
                    </>) : (
                    <div>
                      <label style={labelStyle}>Día de la semana</label>
                      <select value={teDiaSemana} onChange={e => setTeDiaSemana(e.target.value)} style={fieldStyle}>
                        {['lunes','martes','miércoles','jueves','viernes','sábado'].map(d => (
                          <option key={d} value={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</option>
                        ))}
                      </select>
                    </div>
                    )}
                    <div>
                   <label style={labelStyle}>Hora de inicio</label>
                        <select value={teHora} onChange={e => setTeHora(e.target.value)} style={fieldStyle}>
                         {HORAS.map(h => <option key={h} value={h}>{h}</option>)}
                        </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={labelStyle}>Duración</label>
                      <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                        {DURACIONES_TALLER.map(d => (
                          <button key={d} onClick={() => setTeDuracion(d)} style={{
                            flex: 1, padding: '9px', border: `2px solid ${teDuracion === d ? TALLER_COLOR : TEAL_MID}`,
                            borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
                            background: teDuracion === d ? TALLER_BG : 'white', color: teDuracion === d ? TALLER_COLOR : '#333',
                            fontWeight: teDuracion === d ? '600' : '400'
                          }}>{d}min</button>
                        ))}
                      </div>
                    </div>
                    {(tallerViendo as any).tipo === 'vacacional' ? (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={labelStyle}>Valor del vacacional por estudiante ($)</label>
                        <input type="number" min={0} value={teValor} onChange={e => setTeValor(e.target.value)} placeholder="Ej. 250000" style={fieldStyle} />
                        <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#64748b' }}>Solo aplica a inscripciones nuevas. Las existentes conservan su valor.</p>
                      </div>
                    ) : (
                      <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: '12px', color: '#64748b' }}>
                        Precio: lista de talleres (4 clases $155.000 · 8 clases $279.000). Se ajusta en cada inscripción.
                      </p>
                    )}
                    <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: '11px', color: '#64748b' }}>
                      Cambiar la duración o el profesor no altera las sesiones ya registradas ni sus honorarios. El nombre y la hora nuevos se verán también en el historial.
                    </p>
                  </div>
                  {teError && <p style={{ color: '#ef4444', fontSize: '13px', marginTop: '12px' }}>{teError}</p>}
                  <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                    <button onClick={guardarEdicionTaller} disabled={teGuardando} style={{ flex: 1, padding: '10px', background: TALLER_COLOR, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px', fontWeight: '500' }}>
                      {teGuardando ? 'Guardando...' : 'Guardar cambios'}
                    </button>
                    <button onClick={() => setModoEdicionTaller(false)} style={{ padding: '10px 16px', background: '#f1f5f9', color: '#334155', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' }}>Cancelar</button>
                  </div>
                  {!confirmarBorrarTaller ? (
                    <button onClick={() => setConfirmarBorrarTaller(true)} style={{ width: '100%', marginTop: '10px', padding: '10px', background: 'white', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Archivar taller</button>
                  ) : (
                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '14px', marginTop: '10px' }}>
                      <p style={{ margin: '0 0 4px', fontSize: '14px', color: '#991b1b', fontWeight: '700' }}>¿Archivar el taller "{tallerViendo.nombre}"?</p>
                      <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#666' }}>Se eliminará permanentemente.</p>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={borrarTaller} disabled={teGuardando} style={{ flex: 1, padding: '8px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>Sí, archivar</button>
                        <button onClick={() => setConfirmarBorrarTaller(false)} style={{ padding: '8px 14px', background: 'white', color: '#333', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Cancelar</button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL EDITAR CLASE ══ */}
      {modalEditar && claseEditando && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'white', borderRadius: '14px', width: 'calc(100% - 16px)', maxWidth: '480px', overflow: 'hidden', boxShadow: '0 8px 32px rgba(0,0,0,0.2)' }}>
            <div style={{ background: TEAL, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, color: 'white', fontSize: '16px', fontWeight: '700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {esBloqueada(claseEditando) ? '🔒 ' : ''}{claseEditando.contratos?.clientes?.nombre || 'Editar clase'}
                </p>
                <p style={{ margin: '1px 0 0', color: 'rgba(255,255,255,0.9)', fontSize: '13px' }}>
                  {formatFechaLarga(parseFechaLocal(claseEditando.fecha))} · {claseEditando.hora?.substring(0, 5)}
                </p>
              </div>
              <button onClick={() => setModalEditar(false)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', borderRadius: '8px', padding: '6px 11px', cursor: 'pointer', flexShrink: 0 }}>✕</button>
            </div>
            <div style={{ padding: '12px 14px', maxHeight: '82vh', overflowY: 'auto' }}>

              {claseEditando.estado === 'cancelada' && !claseEditando.cancelado_por_academia ? (
                <div style={{ background: TEAL_LIGHT, borderRadius: '8px', padding: '10px 14px', marginBottom: '14px', fontSize: '12px', color: '#555', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <span>👤 {claseEditando.contratos?.clientes?.nombre}</span>
                  <span>🎵 {claseEditando.contratos?.instrumentos?.nombre}</span>
                  <span>🏫 {claseEditando.salones?.nombre}</span>
                  <span>⏰ {claseEditando.hora?.substring(0,5)} · {claseEditando.duracion_min}min</span>
                  {claseEditando.modalidad && <span style={{ textTransform: 'capitalize' }}>📱 {claseEditando.modalidad}</span>}
                </div>
              ) : (
                <div style={{ background: TEAL_LIGHT, borderRadius: '10px', padding: '8px 12px', marginBottom: '10px', fontSize: '13px', color: '#333', lineHeight: 1.45 }}>
                  <div>
                    {[claseEditando.contratos?.instrumentos?.nombre, sedes.find(s => s.id === claseEditando.contratos?.sede_id)?.nombre, claseEditando.modalidad]
                      .filter(Boolean).map((t: string) => t.charAt(0).toUpperCase() + t.slice(1)).join(' · ') || '—'}
                  </div>
                  <div>
                    <strong>Plan {claseEditando.usadas_plan ?? claseEditando.contratos?.clases_tomadas}/{claseEditando.contratos?.total_clases}</strong>
                    <span style={{ color: '#6b7280', fontSize: '12px' }}> (dadas + inasist.)</span>
                    {claseEditando.recurrente && <span style={{ marginLeft: '8px', color: RECURRENTE_COLOR, fontWeight: '700', fontSize: '12px' }}>🔁 {(semanasMap[claseEditando.id] || 0) > 1 ? `Recurrente · ${semanasMap[claseEditando.id]} sem` : 'Recurrente'}</span>}
                  </div>
                  {claseEditando.contratos?.sede_id && claseEditando.salones?.sede_id && claseEditando.contratos.sede_id !== claseEditando.salones.sede_id && (
                    <div style={{ marginTop: '8px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px', padding: '8px 10px', color: '#c2410c', fontWeight: '600', fontSize: '12px' }}>
                      ⚠️ El salón pertenece a <strong>{sedes.find(s => s.id === claseEditando.salones?.sede_id)?.nombre || 'otra sede'}</strong>, pero el plan es de <strong>{sedes.find(s => s.id === claseEditando.contratos?.sede_id)?.nombre || 'otra sede'}</strong>
                    </div>
                  )}
                  {esBloqueada(claseEditando) && <div style={{ marginTop: '6px', color: '#854d0e', fontWeight: '600', fontSize: '12px' }}>🔒 No se puede editar — solo borrar si es necesario</div>}
                </div>
              )}

            {!esBloqueada(claseEditando) && !(claseEditando.estado === 'cancelada') && (
                <>
                  <div style={{ marginBottom: '10px' }}>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                     {claseEditando.estado === 'cancelada' ? (
                        <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '10px', padding: '10px 14px', fontSize: '13px', color: '#c2410c', width: '100%' }}>
                          <p style={{ margin: '0 0 10px', fontWeight: '600' }}>⚠️ Clase cancelada</p>
                         {(claseEditando.motivo_cancelacion === 'profesor' || motivoCancelacion === 'profesor') && <>
                            <label style={{ display: 'block', fontSize: '12px', color: '#555', fontWeight: '600', marginBottom: '4px' }}>Reasignar a otro profesor</label>
                            <select
                              defaultValue={claseEditando.profesor_id || ''}
                              onChange={async e => {
                                const nuevoProf = e.target.value
                                if (!nuevoProf) return
                                await supabase.from('clases').update({
                                  profesor_id: nuevoProf,
                                  estado: 'confirmada',
                                  cancelado_por_academia: null,
                                  cancelado_tarde: false
                                }).eq('id', claseEditando.id)
                                auditar('cambiar_estado_clase', 'clases', claseEditando.id, {
                                  cliente: (claseEditando as any).contratos?.clientes?.nombre || '—',
                                  fecha: claseEditando.fecha,
                                  de: 'cancelada', a: 'confirmada', motivo: 'reasignación de profesor'
                                })
                                setClaseEditando((prev: any) => ({ ...prev, profesor_id: nuevoProf, estado: 'confirmada', cancelado_por_academia: null, cancelado_tarde: false }))
                                setEditEstado('confirmada')
                                await cargarClases()
                              }}
                              style={{ width: '100%', padding: '7px 10px', border: '1px solid #fed7aa', borderRadius: '8px', fontSize: '13px', marginBottom: '8px' }}>
                              <option value="">— Seleccionar nuevo profesor —</option>
                              {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                            </select>
                            <p style={{ margin: 0, fontSize: '11px', color: '#888' }}>Al seleccionar, la clase vuelve a confirmada con el nuevo profesor.</p>
                          </>}
                        </div>
                      ) : (
                        ['programada', 'confirmada', 'dada', 'cancelada'].map(est => {
                          const col2 = getColorEstado(est)
                          return (
                           <button key={est} onClick={async () => {
                              if (est === 'confirmada' && editEstado !== 'confirmada') {
                                const total = claseEditando.contratos?.total_clases ?? 0
                                const durPlan = claseEditando.contratos?.duracion_min || claseEditando.duracion_min || 60
                                // UNA sola lectura del plan. El límite y el número usan la MISMA cuenta
                                // (utils/numeracionClases: dadas sin cortesía + inasistencias) + otras confirmadas.
                                const { data: todasClases } = await supabase.from('clases')
                                    .select('id, fecha, hora, duracion_min, estado, cancelado_por_academia, cancelado_tarde, es_cortesia, inasistencia_perdonada, contrato_id')
                                    .eq('contrato_id', claseEditando.contratos.id)
                                const numeracion = calcularNumeracion(todasClases || [], durPlan)
                                const usadas = numeracion.size > 0 ? Math.max(...numeracion.values()) : 0
                                const fr = (c: any) => (Number(c.duracion_min) || durPlan) / durPlan
                                const otrasConfirmadas = (todasClases || []).filter((c: any) => c.estado === 'confirmada' && c.id !== claseEditando.id)
                                const fraccionesConfirmadas = otrasConfirmadas.reduce((t: number, c: any) => t + fr(c), 0)
                                const fraccionEstaClase = fr(claseEditando)
                                const totalConEstaClase = parseFloat((usadas + fraccionesConfirmadas + fraccionEstaClase).toFixed(4))
                                if (total > 0 && totalConEstaClase > total + 0.0001) {
                                  setUsadasPlan(parseFloat((usadas + fraccionesConfirmadas).toFixed(2)))
                                  setPlanCompleto(true); setConfirmarDada(false)
                                } else {
                                  setEditEstado('confirmada'); setPlanCompleto(false)
                                  // Número = usadas + confirmadas anteriores a esta + esta
                                  const claveEsta = `${claseEditando.fecha}${claseEditando.hora}`
                                  const anteriores = otrasConfirmadas.filter((c: any) => `${c.fecha}${c.hora}` < claveEsta).reduce((t: number, c: any) => t + fr(c), 0)
                                  const proyectado = parseFloat((usadas + anteriores + fraccionEstaClase).toFixed(4))
                                  setClaseEditando((prev: any) => ({ ...prev, numero_calculado: proyectado, numero_proyectado: proyectado }))
                                }
                              } else if (est === 'dada' && editEstado !== 'dada') {
                                if (editEstado !== 'confirmada') { setEditError('La clase debe estar Confirmada antes de marcarla como Dada'); return }
                                setConfirmarDada(true); setPlanCompleto(false)
                              } else {
                                setEditEstado(est); setConfirmarDada(false); setPlanCompleto(false)
                              }
                            }} style={{
                              flex: '1 1 0', minWidth: 0, padding: '7px 2px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: editEstado === est ? '700' : '500',
                              border: `1px solid ${editEstado === est ? col2.color : '#e2e8f0'}`,
                              background: editEstado === est ? col2.bg : 'white',
                              color: editEstado === est ? col2.color : '#666'
                            }}>{est.charAt(0).toUpperCase() + est.slice(1)}</button>
                          )
                        })
                      )}
                    </div>

                    {planCompleto && (
                      <div style={{ marginTop: '10px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px 14px' }}>
                        <p style={{ margin: '0 0 4px', fontSize: '13px', color: '#991b1b', fontWeight: '700' }}>
                          🚫 Esta clase supera el límite del plan ({usadasPlan ?? claseEditando.contratos?.clases_tomadas}/{claseEditando.contratos?.total_clases} clases usadas, contando dadas, inasistencias y confirmadas). Si es doble clase, crea dos clases separadas: una en este plan y otra en el plan renovado.
                        </p>
                        <p style={{ margin: '0 0 10px', fontSize: '12px', color: '#666' }}>Renueva el plan del cliente para continuar.</p>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          <button onClick={renovarDesdeEdicion} disabled={renovando} style={{ padding: '6px 14px', background: renovando ? '#9ca3af' : '#991b1b', color: 'white', border: 'none', borderRadius: '8px', cursor: renovando ? 'not-allowed' : 'pointer', fontSize: '13px', fontWeight: '600' }}>{renovando ? 'Renovando...' : '🔄 Renovar último plan'}</button>
                          <button onClick={() => setPlanCompleto(false)} style={{ padding: '6px 14px', background: 'white', color: '#333', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Entendido</button>
                        </div>
                      </div>
                    )}

                    {confirmarDada && (
                      <div style={{ marginTop: '10px', background: '#fefce8', border: '1px solid #fde68a', borderRadius: '10px', padding: '12px 14px' }}>
                        <p style={{ margin: '0 0 8px', fontSize: '13px', color: '#854d0e', fontWeight: '600' }}>⚠️ Una vez marcada como "Dada" no se podrá editar.</p>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <button onClick={() => { setEditEstado('dada'); setConfirmarDada(false) }} style={{ flex: 1, padding: '7px', background: '#854d0e', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>Sí, marcar como dada</button>
                          <button onClick={() => setConfirmarDada(false)} style={{ padding: '7px 14px', background: 'white', color: '#333', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Cancelar</button>
                        </div>
                      </div>
                    )}
                  </div>
{editEstado === 'cancelada' && claseEditando.estado !== 'cancelada' && (
  <div style={{ marginTop: '12px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '10px', padding: '14px' }}>
    <p style={{ margin: '0 0 10px', fontSize: '13px', fontWeight: '700', color: '#c2410c' }}>¿Por qué se cancela?</p>
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {[
        { key: 'academia', label: '✅ Cancelación temprana', desc: 'No cuenta en el plan' },
        { key: 'profesor', label: '⏰ Cancelación tardía del profesor', desc: 'No cuenta, posible reposición' },
        { key: 'cliente_tarde', label: '⏰ Cancelación tardía del cliente', desc: 'Sí cuenta en el plan' },
      ].map(op => (
        <label key={op.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px 10px', borderRadius: '8px',
          background: motivoCancelacion === op.key ? '#fef3c7' : 'white',
          border: `1px solid ${motivoCancelacion === op.key ? '#f59e0b' : '#e2e8f0'}` }}>
          <input type="radio" name="motivo" value={op.key} checked={motivoCancelacion === op.key}
            onChange={() => setMotivoCancelacion(op.key)} />
          <div>
            <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>{op.label}</span>
            <span style={{ fontSize: '11px', color: '#888', marginLeft: '6px' }}>{op.desc}</span>
          </div>
        </label>
      ))}
    </div>
    {motivoCancelacion === 'cliente_tarde' && (
      <div style={{ marginTop: '12px', padding: '12px', background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
        {clienteInasistenciaPerdonada && (
          <p style={{ margin: '0 0 10px', fontSize: '12px', color: '#854d0e', background: '#fefce8', padding: '6px 10px', borderRadius: '6px', border: '1px solid #fde68a' }}>
            ℹ️ El cliente ya tiene por lo menos una inasistencia perdonada
          </p>
        )}
        <p style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: '600', color: '#374151' }}>Honorario al profesor:</p>
        {tarifaBase > 0 ? (
          <div style={{ display: 'flex', gap: '8px' }}>
            {[0, 50, 100].map(pct => (
              <button key={pct} type="button"
                onClick={() => setHonorarioCancelacion(Math.round(tarifaBase * pct / 100))}
                style={{ flex: 1, padding: '8px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '600',
                  border: `2px solid ${honorarioCancelacion === Math.round(tarifaBase * pct / 100) ? '#854d0e' : '#e2e8f0'}`,
                  background: honorarioCancelacion === Math.round(tarifaBase * pct / 100) ? '#fefce8' : 'white',
                  color: honorarioCancelacion === Math.round(tarifaBase * pct / 100) ? '#854d0e' : '#666' }}>
                {pct}% — ${Math.round(tarifaBase * pct / 100).toLocaleString()}
              </button>
            ))}
          </div>
        ) : (
          <div>
            <input type="number" value={honorarioCancelacion} onChange={e => setHonorarioCancelacion(Number(e.target.value))} style={fieldStyle} placeholder="Valor honorario" />
            <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#aaa' }}>Ingresa el valor manualmente</p>
          </div>
        )}
      </div>
    )}
  </div>
)}
                  
                  <div style={filaDoble}>
                    <div>
                      <label style={labelCompacto}>Fecha</label>
                      <input type="date" value={editFecha} onChange={e => setEditFecha(e.target.value)} style={fieldCompacto} />
                    </div>
                    <div>
                      <label style={labelCompacto}>Hora de inicio</label>
                      <input type="time" value={editHora} onChange={e => setEditHora(e.target.value)} style={fieldCompacto} min="07:00" max="21:00" step="300" />
                    </div>
                  </div>
                  <div style={{ marginBottom: '10px' }}>
                    <label style={labelCompacto}>Duración (minutos)</label>
                    <div style={{ display: 'flex', gap: '5px' }}>
                      {DURACIONES.map(d => (
                        <button key={d} onClick={() => setEditDuracion(d)} style={{
                          flex: 1, minWidth: 0, padding: '7px 2px', border: `1px solid ${editDuracion === d ? TEAL : TEAL_MID}`,
                          borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
                          background: editDuracion === d ? TEAL : 'white', color: editDuracion === d ? 'white' : '#333',
                          fontWeight: editDuracion === d ? '600' : '400'
                        }}>{d}</button>
                      ))}
                    </div>
                  </div>
                  <div style={filaDoble}>
                    <div>
                      <label style={labelCompacto}>Profesor</label>
                      <select value={editProfesorId} onChange={e => setEditProfesorId(e.target.value)} style={fieldCompacto}>
                        <option value="">— Sin profesor —</option>
                        {profesores.map((p: any) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={labelCompacto}>Salón</label>
                      <select value={editSalonId} onChange={e => setEditSalonId(e.target.value)} style={fieldCompacto}>
                        {salones.map((s: any) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                      </select>
                    </div>
                  </div>
          {editEstado === 'confirmada' && (
              <div style={{ marginBottom: '10px', padding: '6px 10px', border: '1px solid #fde68a', borderRadius: '8px', background: '#fffbeb', color: '#b45309', fontSize: '13px' }}>
                Clase N.º <strong style={{ fontSize: '15px' }}>{claseEditando?.numero_calculado ?? '—'}</strong>
                {claseEditando.contratos?.total_clases ? <span> de {claseEditando.contratos.total_clases}</span> : null}
              </div>
            )}
                </>
              )}

              {/* ── FIX 3: Inasistencia — info solo, sin panel de resolución manual ── */}

{claseEditando.estado === 'cancelada' && !claseEditando.cancelado_por_academia && (
  <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
    <p style={{ margin: '0 0 4px', fontSize: '13px', fontWeight: '700', color: '#c2410c' }}>
      ⚠️ Inasistencia registrada — suma al plan del cliente
    </p>
    <p style={{ margin: '0 0 10px', fontSize: '12px', color: '#92400e' }}>
      Si se quiere perdonar: abrir la siguiente clase dada del cliente y marcarla como cortesía.
    </p>
    {(claseEditando.honorario_valor === null || claseEditando.honorario_valor === undefined) && (
      <div style={{ borderTop: '1px solid #fed7aa', paddingTop: '10px' }}>
        <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '700', color: '#c2410c' }}>💰 Honorario pendiente — selecciona:</p>
        <div style={{ display: 'flex', gap: '8px' }}>
          {[0, 50, 100].map(pct => {
            const base = tarifaBase || 0
            const valor = base > 0 ? Math.round(base * pct / 100) : 0
            return (
              <button key={pct} type="button"
                onClick={async () => {
                  if (pct === 0) {
                    // 0% = en realidad canceló a tiempo: tampoco le cuenta al cliente
                    const err = await resolverInasistenciaATiempo(claseEditando.id, 'Horarios', { cliente: claseEditando.contratos?.clientes?.nombre || '—', fecha: claseEditando.fecha, profesor: claseEditando.profesores?.nombre || '—' })
                    if (err) { setEditError(err); return }
                    const cambios = { honorario_valor: 0, cancelado_tarde: false, motivo_cancelacion: 'cliente_tiempo' }
                    setClaseEditando((prev: any) => ({ ...prev, ...cambios }))
                    setClases(prev => prev.map(c => c.id === claseEditando.id ? { ...c, ...cambios } : c))
                    return
                  }
                  await supabase.from('clases').update({ honorario_valor: valor }).eq('id', claseEditando.id)
                  setClaseEditando((prev: any) => ({ ...prev, honorario_valor: valor }))
                  setClases(prev => prev.map(c => c.id === claseEditando.id ? { ...c, honorario_valor: valor } : c))
                }}
                style={{ flex: 1, padding: '8px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '600',
                  border: '2px solid #c2410c', background: 'white', color: '#c2410c' }}>
                {pct}%{base > 0 ? ` — $${valor.toLocaleString()}` : ''}
              </button>
            )
          })}
        </div>
        {tarifaBase === 0 && (
          <p style={{ margin: '6px 0 0', fontSize: '11px', color: '#aaa' }}>Sin tarifa registrada para este profesor. Edita el honorario manualmente desde Profesores.</p>
        )}
      </div>
       )}
    {claseEditando.honorario_valor !== null && claseEditando.honorario_valor !== undefined && (
      <div style={{ borderTop: '1px solid #fed7aa', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: '#92400e', fontWeight: '600' }}>💰 Honorario asignado:</span>
        <span style={{ fontSize: '14px', fontWeight: '800', color: '#c2410c' }}>${Number(claseEditando.honorario_valor).toLocaleString()}</span>
      </div>
    )}
  </div>
)}

              {editError && <p style={{ color: '#ef4444', fontSize: '13px', marginBottom: '12px' }}>{editError}</p>}

              {!esBloqueada(claseEditando) && claseEditando.estado !== 'cancelada' && (
                claseEditando.recurrente && claseEditando.patron_id && hayEdicionReal ? (
                  <>
                    <p style={{ fontSize: '13px', color: '#555', marginBottom: '8px', fontWeight: '500' }}>¿A qué clases aplica el cambio?</p>
                    <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                      <button onClick={() => guardarEdicion('esta')} disabled={editGuardando} style={{ flex: 1, padding: '10px', background: TEAL, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>
                        {editGuardando ? '...' : 'Solo esta clase'}
                      </button>
                      <button onClick={() => guardarEdicion('futuras')} disabled={editGuardando} style={{ flex: 1, padding: '10px', background: '#0f766e', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>
                        {editGuardando ? '...' : 'Esta y las siguientes'}
                      </button>
                    </div>
                  </>
                ) : (
                  <button onClick={() => guardarEdicion('esta')} disabled={editGuardando} style={{ width: '100%', padding: '10px', background: TEAL, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '15px', fontWeight: '600', marginBottom: '8px' }}>
                    {editGuardando ? 'Guardando...' : 'Guardar cambios'}
                  </button>
                )
              )}

              {(() => {
                const puedeAplazar = !esBloqueada(claseEditando) && ['programada', 'confirmada'].includes(claseEditando.estado) && !!claseEditando.contratos?.clientes?.id
                const puedeBorrar = !(esBloqueada(claseEditando) || (claseEditando.estado === 'cancelada' && !claseEditando.cancelado_por_academia && !esCeroATiempo(claseEditando)))
                if (confirmarBorrar || (!puedeAplazar && !puedeBorrar)) return null
                return (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {puedeAplazar && (
                      <button title="Aplazar clases del cliente (se ausenta)" onClick={() => setAplazandoCliente({ id: claseEditando.contratos.clientes.id, nombre: claseEditando.contratos.clientes.nombre, desde: claseEditando.fecha })}
                        style={{ flex: 1, padding: '8px', background: 'white', color: '#0e7490', border: '1px solid #a5f3fc', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}>
                        ⏸ Aplazar
                      </button>
                    )}
                    {puedeBorrar && (
                      <button onClick={() => setConfirmarBorrar(true)} style={{ flex: 1, padding: '8px', background: 'white', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>🗑 Borrar</button>
                    )}
                  </div>
                )
              })()}
                             {!(esBloqueada(claseEditando) || (claseEditando.estado === 'cancelada' && !claseEditando.cancelado_por_academia && !esCeroATiempo(claseEditando))) && (
                  !confirmarBorrar ? null : (
                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '14px' }}>
                      <p style={{ margin: '0 0 4px', fontSize: '14px', color: '#991b1b', fontWeight: '700' }}>¿Confirmar eliminación?</p>
                      <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#666' }}>
                        {claseEditando.recurrente && claseEditando.patron_id && !esCeroATiempo(claseEditando)
                          ? 'Esta clase es parte de una serie recurrente.'
                          : `${claseEditando.contratos?.clientes?.nombre} · ${claseEditando.fecha} · ${claseEditando.hora?.substring(0, 5)}`}
                      </p>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {claseEditando.recurrente && claseEditando.patron_id && !esCeroATiempo(claseEditando) ? (
                          <>
                            <button onClick={() => borrarClase('esta')} disabled={editGuardando} style={{ flex: 1, padding: '8px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}>Borrar solo esta</button>
                            <button onClick={() => borrarClase('futuras')} disabled={editGuardando} style={{ flex: 1, padding: '8px', background: '#991b1b', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}>Borrar esta y siguientes</button>
                          </>
                        ) : (
                          <button onClick={() => borrarClase('esta')} disabled={editGuardando} style={{ flex: 1, padding: '8px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>
                            {editGuardando ? 'Borrando...' : 'Sí, borrar clase'}
                          </button>
                        )}
                        <button onClick={() => setConfirmarBorrar(false)} style={{ padding: '8px 14px', background: 'white', color: '#333', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px' }}>Cancelar</button>
                      </div>
                    </div>
                  )
                )}

              {esBloqueada(claseEditando) && !confirmarBorrar && (
                <button onClick={() => setModalEditar(false)} style={{ width: '100%', padding: '11px', background: '#f1f5f9', color: '#334155', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px', marginTop: '10px' }}>Cerrar</button>
              )}
            </div>
          </div>
        </div>
      )}
      {aplazandoCliente && (
        <ModalAplazar clienteId={aplazandoCliente.id} clienteNombre={aplazandoCliente.nombre} desdeInicial={aplazandoCliente.desde}
          onCerrar={() => setAplazandoCliente(null)}
          onListo={(m) => { setAplazandoCliente(null); setModalEditar(false); alert(m); cargarClases() }} />
      )}
    </div>
  )
}

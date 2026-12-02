// src/pages/TalleresSinPago.tsx
// Inicio → Talleres → pestañas "Con deuda" (antes "Pendientes"), "Vigentes" y "Vencidos" (prop modo), por sede (Rosales, Chicó, Tunja).
// Entran: inscripciones a talleres desde la fecha de corte (1 jun 2026), en cualquier estado,
// sin valor o con lo pagado menor al valor acordado. Orden: de la más antigua a la más nueva.
// Acciones: Poner/Editar valor (con motivo) y Registrar pago. Ambas auditadas.
// Al tocar una fila se despliegan sus pagos.

import { useState, useEffect, Fragment } from 'react'
import { supabase } from '../supabase'
import { CORTE_PAGOS, formatPesos } from '../utils/saldoPlan'
import { fechasDelTaller } from '../utils/utilidadTalleres'
// Inicio → Talleres (dic 2026): solo inscripciones VIGENTES desde el 1 nov 2026
// (las que terminan el 1 nov o después, o no tienen fecha de fin). Incluye las que empezaron antes.
// Para volver a mostrar todo desde el 1 jun, cambia '2026-11-01' por '2026-06-01'.
const CORTE_TALLERES_INICIO = '2026-11-01'
const VIGENTES_DESDE_CORTE = `fecha_fin.gte.${CORTE_TALLERES_INICIO},fecha_fin.is.null`
import { ModalValorInscripcion, ModalPagoTaller, ModalRenovarTaller, type InscripcionResumen } from './ModalesTaller'

const COLORES = { header: '#6d28d9', headerBg: '#f5f3ff', border: '#ddd6fe' }
const ORDEN_SEDES = ['rosales', 'chico', 'tunja']
const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

type Fila = InscripcionResumen & { clienteId: string; sedeId: string; inicio: string; fin: string; estado: string; dia: string; tallerId: string; tallerObj: any }

// Día de la semana del taller con mayúscula inicial ("martes" → "Martes"). Vacacionales: sin día.
function diaTxt(f: Fila) { return f.esVacacional || !f.dia ? '' : f.dia.charAt(0).toUpperCase() + f.dia.slice(1) }

function normalizar(s: string) { return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') }
function fechaCorta(f: string) {
  if (!f) return '—'
  const [y, m, d] = f.split('-').map(Number)
  return `${d} ${MESES_CORTO[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`
}

// modo "vigentes" (pestaña Vigentes): todas las inscripciones activas con fecha de fin hoy o después
// (o sin fecha de fin), incluidos vacacionales, sin importar si están pagadas. Ordenadas por taller.
// modo "vencidos" (pestaña Vencidos): inscripciones cuya fecha de fin fue en el último mes
// (desde el mismo día del mes anterior hasta ayer), en cualquier estado. La más reciente primero.
function fechaLocal(h: Date) {
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`
}
function hoyLocal() { return fechaLocal(new Date()) }
function haceUnMes() { const h = new Date(); h.setMonth(h.getMonth() - 1); return fechaLocal(h) }

export default function TalleresSinPago({ esMovil, onCantidad, modo = 'pendientes', onCambio }: {
  esMovil: boolean; onCantidad?: (n: number) => void; modo?: 'pendientes' | 'vigentes' | 'vencidos'; onCambio?: () => void
}) {
  const esVigentes = modo === 'vigentes'
  const esVencidos = modo === 'vencidos'
  const [sedes, setSedes]       = useState<{ id: string; nombre: string }[]>([])
  const [filas, setFilas]       = useState<Fila[]>([])
  const [sedeSel, setSedeSel]   = useState('')
  const [cargando, setCargando] = useState(true)
  const [abierto, setAbierto]   = useState<string | null>(null)
  const [pagos, setPagos]       = useState<Record<string, any[]>>({})
  const [aPagar, setAPagar]     = useState<Fila | null>(null)
  const [aValorar, setAValorar] = useState<Fila | null>(null)
  const [aRenovar, setARenovar] = useState<Fila | null>(null)
  // Sesiones de la inscripción abierta: asistencia por fecha y fechas en que el taller se dictó
  const [sesiones, setSesiones] = useState<Record<string, { asis: Record<string, boolean>; dadas: string[] }>>({})
  const [aviso, setAviso]       = useState('')
  const [ultimoPago, setUltimoPago] = useState<Record<string, string>>({})

  useEffect(() => { cargar() }, [])

  async function cargar(silencioso = false) {
    if (!silencioso) setCargando(true)
    const { data: s } = await supabase.from('sedes').select('id, nombre')
    const todas: any[] = []
    for (let desde = 0; ; desde += 1000) {
      let q = supabase.from('taller_inscripciones')
        .select('id, cliente_id, taller_id, fecha_inicio, fecha_fin, num_sesiones, valor_plan, valor_nota, total_pagado, estado, talleres(nombre, tipo, fecha_unica, dia_semana, salones(sede_id)), clientes(nombre, nombres, apellidos)')
      q = esVigentes
        ? q.eq('estado', 'activo').or(`fecha_fin.gte.${hoyLocal()},fecha_fin.is.null`)
        : esVencidos
          ? q.gte('fecha_fin', haceUnMes()).lt('fecha_fin', hoyLocal())
          : q.gte('fecha_inicio', CORTE_PAGOS).or(VIGENTES_DESDE_CORTE)
      const { data } = await q
        .order('fecha_inicio', { ascending: true })
        .range(desde, desde + 999)
      todas.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    let lista: Fila[] = todas
      .map((i: any) => {
        const cl = i.clientes
        return {
          id: i.id,
          clienteId: i.cliente_id,
          cliente: cl?.nombre || `${cl?.nombres || ''} ${cl?.apellidos || ''}`.trim() || '—',
          taller: i.talleres?.nombre || '—',
          esVacacional: i.talleres?.tipo === 'vacacional' || !!i.talleres?.fecha_unica,
          sedeId: i.talleres?.salones?.sede_id || 'sin-sede',
          inicio: i.fecha_inicio || '',
          fin: i.fecha_fin || '',
          numSesiones: Number(i.num_sesiones || 4),
          valor: Number(i.valor_plan || 0),
          pagado: Number(i.total_pagado || 0),
          nota: i.valor_nota || null,
          estado: i.estado,
          dia: i.talleres?.dia_semana || '',
          tallerId: i.taller_id,
          tallerObj: { tipo: i.talleres?.tipo, fecha_unica: i.talleres?.fecha_unica, dia_semana: i.talleres?.dia_semana },
        }
      })
      .filter(f => esVigentes || esVencidos || f.valor <= 0 || f.pagado < f.valor)
    if (esVencidos) {
      // Ocultar los que ya se renovaron (el cliente tiene una inscripción más nueva en el mismo taller)
      const clientesIds = [...new Set(lista.map(f => f.clienteId).filter(Boolean))]
      const otras: any[] = []
      for (let k = 0; k < clientesIds.length; k += 200) {
        const { data: o } = await supabase.from('taller_inscripciones').select('id, cliente_id, taller_id, fecha_inicio').in('cliente_id', clientesIds.slice(k, k + 200))
        otras.push(...(o || []))
      }
      const renovada = (f: Fila) => otras.some(o => o.id !== f.id && o.cliente_id === f.clienteId && o.taller_id === f.tallerId && (o.fecha_inicio || '') > f.inicio)
      lista = lista.filter(f => !renovada(f))
    }
    if (esVencidos) lista.sort((a, b) => b.fin.localeCompare(a.fin) || a.cliente.localeCompare(b.cliente))
    if (esVigentes) lista.sort((a, b) => a.taller.localeCompare(b.taller) || a.cliente.localeCompare(b.cliente))
    const ordenadas = [...(s || [])].sort((a: any, b: any) => {
      const ia = ORDEN_SEDES.findIndex(k => normalizar(a.nombre).includes(k))
      const ib = ORDEN_SEDES.findIndex(k => normalizar(b.nombre).includes(k))
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    }).filter((x: any) => lista.some(f => f.sedeId === x.id) || ORDEN_SEDES.some(k => normalizar(x.nombre).includes(k)))
    if (lista.some(f => f.sedeId === 'sin-sede')) ordenadas.push({ id: 'sin-sede', nombre: 'Sin sede' })
    // Fecha del último pago de cada inscripción pendiente (se consulta en grupos de 200)
    const ultimos: Record<string, string> = {}
    const ids = lista.map(f => f.id)
    for (let k = 0; k < ids.length; k += 200) {
      const { data: pg } = await supabase.from('pagos').select('inscripcion_id, fecha').in('inscripcion_id', ids.slice(k, k + 200))
      ;(pg || []).forEach((x: any) => {
        if (x.inscripcion_id && (x.fecha || '') > (ultimos[x.inscripcion_id] || '')) ultimos[x.inscripcion_id] = x.fecha
      })
    }
    setUltimoPago(ultimos)
    setSedes(ordenadas)
    setFilas(lista)
    onCantidad?.(lista.length)
    setPagos({})
    setSedeSel(prev => prev || ordenadas.find(x => lista.some(f => f.sedeId === x.id))?.id || ordenadas[0]?.id || '')
    setCargando(false)
  }

  async function alternar(f: Fila) {
    const id = f.id
    if (abierto === id) { setAbierto(null); return }
    setAbierto(id)
    if (!pagos[id]) {
      const { data } = await supabase.from('pagos').select('id, fecha, monto, metodo, notas').eq('inscripcion_id', id).order('fecha')
      setPagos(p => ({ ...p, [id]: data || [] }))
    }
    if (!sesiones[id]) {
      const [as, se] = await Promise.all([
        supabase.from('taller_asistencias').select('asistio, taller_sesiones(fecha)').eq('inscripcion_id', id),
        f.inicio ? supabase.from('taller_sesiones').select('fecha').eq('taller_id', f.tallerId).eq('estado', 'dada')
          .gte('fecha', f.inicio).lte('fecha', f.fin || f.inicio) : Promise.resolve({ data: [] as any[] }),
      ])
      const asis: Record<string, boolean> = {}
      ;(as.data || []).forEach((a: any) => { const fe = a.taller_sesiones?.fecha; if (fe) asis[fe] = !!a.asistio })
      setSesiones(m => ({ ...m, [id]: { asis, dadas: (se.data || []).map((x: any) => x.fecha) } }))
    }
  }

  function listo(mensaje: string) {
    setAPagar(null); setAValorar(null); setARenovar(null)
    setAviso(mensaje); setTimeout(() => setAviso(''), 2500)
    cargar(true)
    onCambio?.()
  }

  const deSede = filas.filter(f => f.sedeId === sedeSel)
  const adeudado = deSede.reduce((t, f) => t + Math.max(f.valor - f.pagado, 0), 0)
  const sinValor = deSede.filter(f => f.valor <= 0).length

  const etiquetaEstado = (e: string) => e === 'activo' ? null : (
    <span style={{ padding: '1px 7px', borderRadius: '10px', fontSize: '10px', fontWeight: 700, background: '#f1f5f9', color: '#64748b', marginLeft: '6px' }}>
      {e === 'completado' ? 'Completado' : e === 'archivado' ? 'Archivado' : e}
    </span>
  )
  const valorTxt = (f: Fila) => f.valor <= 0 ? <span style={{ color: '#dc2626', fontWeight: 700 }}>Sin valor</span> : formatPesos(f.valor)
  const boton = (texto: string, onClick: () => void, principal = false) => (
    <button onClick={e => { e.stopPropagation(); onClick() }}
      style={{ padding: '5px 10px', borderRadius: '8px', border: `1px solid ${COLORES.header}`, background: principal ? COLORES.header : 'white',
        color: principal ? 'white' : COLORES.header, fontSize: '12px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>
      {texto}
    </button>
  )
  // Vigentes: solo consulta (sin botones). Vencidos: solo "Renovar" (no aplica a vacacionales).
  const acciones = (f: Fila) => esVigentes ? null : esVencidos ? (
    f.esVacacional ? null : <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{boton('🔄 Renovar', () => setARenovar(f), true)}</div>
  ) : (
    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
      {f.valor <= 0
        ? boton('Poner valor', () => setAValorar(f), true)
        : <>{boton('Editar valor', () => setAValorar(f))}{boton('Registrar pago', () => setAPagar(f), true)}</>}
    </div>
  )
  // Fechas del taller dentro del periodo de la inscripción, con su asistencia (misma regla que "Por cliente")
  const listaSesiones = (f: Fila) => {
    const info = sesiones[f.id]
    if (!info) return <p style={{ margin: 0 }}>Cargando sesiones…</p>
    const fechas = fechasDelTaller(f.tallerObj, f.inicio, f.fin || f.inicio)
    if (fechas.length === 0) return <p style={{ margin: 0 }}>—</p>
    const hoy = hoyLocal()
    return fechas.map(fe => {
      const a = info.asis[fe]
      const st = a === true ? ['✓ Asistió', '#166534'] : a === false ? ['✗ No asistió', '#991b1b']
        : fe > hoy ? ['Programada', '#94a3b8'] : info.dadas.includes(fe) ? ['— Sin registro', '#64748b'] : ['No registrada', '#b45309']
      return <p key={fe} style={{ margin: '2px 0', whiteSpace: 'nowrap' }}>{fechaCorta(fe)} · <span style={{ color: st[1], fontWeight: 600 }}>{st[0]}</span></p>
    })
  }
  const detalle = (f: Fila, conSesiones = false) => (
    <div style={{ padding: '10px 16px', background: '#faf5ff', borderTop: '1px solid #ede9fe', textAlign: 'left', fontSize: '12px', color: '#4b5563' }}>
      {conSesiones && <div style={{ marginBottom: '8px' }}><p style={{ margin: '0 0 2px', fontWeight: 700, color: '#374151' }}>Sesiones</p>{listaSesiones(f)}</div>}
      {conSesiones && <p style={{ margin: '0 0 2px', fontWeight: 700, color: '#374151' }}>Pagos</p>}
      {f.nota && <p style={{ margin: '0 0 6px' }}>📝 {f.nota}</p>}
      {!pagos[f.id] ? <p style={{ margin: 0 }}>Cargando pagos…</p>
        : pagos[f.id].length === 0 ? <p style={{ margin: 0, fontStyle: 'italic' }}>Sin pagos registrados</p>
        : pagos[f.id].map(p => (
          <p key={p.id} style={{ margin: '2px 0' }}>{fechaCorta(p.fecha)} · <b>{formatPesos(Number(p.monto))}</b> · {p.metodo || '—'}{p.notas ? ` · ${p.notas}` : ''}</p>
        ))}
    </div>
  )

  return (
    <div>
      {cargando ? (
        <p style={{ textAlign: 'center', color: '#aaa', padding: '24px 20px', fontSize: '13px', margin: 0 }}>Cargando...</p>
      ) : (
        <div>
          <div style={{ display: 'flex', gap: '8px', padding: '12px 16px', flexWrap: 'wrap' }}>
            {sedes.map(s => {
              const activo = s.id === sedeSel
              const n = filas.filter(f => f.sedeId === s.id).length
              return (
                <button key={s.id} onClick={() => setSedeSel(s.id)}
                  style={{ flex: esMovil ? 1 : 'none', padding: '8px 14px', borderRadius: '10px', fontSize: '13px', fontWeight: 700, cursor: 'pointer',
                    border: `1.5px solid ${activo ? COLORES.header : COLORES.border}`, background: activo ? COLORES.header : 'white', color: activo ? 'white' : COLORES.header }}>
                  {s.nombre} · {n}
                </button>
              )
            })}
          </div>
          <div style={{ padding: '0 16px 12px', textAlign: 'left', fontSize: '13px', color: '#4b5563' }}>
            {(esVigentes || esVencidos) && <span>{deSede.length} inscripci{deSede.length !== 1 ? 'ones' : 'ón'} {esVigentes ? 'vigente' : 'vencida'}{deSede.length !== 1 ? 's' : ''}{esVencidos ? ` (fin entre ${fechaCorta(haceUnMes())} y ayer)` : ''} · </span>}
            Total adeudado: <b style={{ color: COLORES.header }}>{formatPesos(adeudado)}</b>
            {sinValor > 0 && <span> · {sinValor} inscripci{sinValor !== 1 ? 'ones' : 'ón'} sin valor</span>}
          </div>

          {deSede.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#aaa', padding: '20px', fontSize: '13px', margin: 0, borderTop: '1px solid #f1f5f9' }}>{esVigentes ? 'Sin talleres vigentes en esta sede' : esVencidos ? 'Sin talleres vencidos en el último mes en esta sede' : '✓ Sin talleres con deuda'}</p>
          ) : esMovil ? (
            <div>
              {deSede.map((f, i) => (
                <div key={f.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <div onClick={() => alternar(f)}
                    style={{ padding: '10px 16px', background: abierto === f.id ? COLORES.headerBg : i % 2 === 0 ? 'white' : '#fafbfc', textAlign: 'left', cursor: 'pointer' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'baseline' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#1a1a1a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.cliente}{etiquetaEstado(f.estado)}</span>
                      <span style={{ fontSize: '12px', color: '#6b7280', whiteSpace: 'nowrap' }}>{fechaCorta(f.inicio)} – {fechaCorta(f.fin)}</span>
                    </div>
                    <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#6b7280' }}>{f.taller}{diaTxt(f) ? ` · ${diaTxt(f)}` : ''} · {f.esVacacional ? 'vacacional' : `${f.numSesiones} clases`}</p>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#1f2937' }}>{formatPesos(f.pagado)} de {valorTxt(f)}{ultimoPago[f.id] ? <span style={{ color: '#6b7280' }}> · último pago {fechaCorta(ultimoPago[f.id].slice(0, 10))}</span> : null}</span>
                      {acciones(f)}
                    </div>
                  </div>
                  {abierto === f.id && detalle(f, true)}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ overflowX: 'auto', maxHeight: '480px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', color: '#64748b', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.5px', position: 'sticky', top: 0 }}>
                    {['Cliente', 'Taller', 'Día', 'Periodo', 'Clases', 'Valor', 'Pagado', 'Último pago', 'Saldo', ''].map((h, i) => (
                      <th key={h || i} style={{ padding: '8px 12px', textAlign: i >= 4 ? 'right' : 'left', fontWeight: 700, background: '#f8fafc' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {deSede.map((f, i) => (
                    <Fragment key={f.id}>
                      <tr onClick={() => alternar(f)} title="Ver sesiones y pagos"
                        style={{ borderTop: '1px solid #f1f5f9', background: abierto === f.id ? COLORES.headerBg : i % 2 === 0 ? 'white' : '#fafbfc', cursor: 'pointer' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 600, color: '#1a1a1a' }}>{f.cliente}{etiquetaEstado(f.estado)}</td>
                        <td style={{ padding: '8px 12px', color: '#4b5563' }}>{f.taller}{f.nota ? ' 📝' : ''}</td>
                        <td style={{ padding: '8px 12px', color: '#4b5563', whiteSpace: 'nowrap' }}>{diaTxt(f)}</td>
                        <td style={{ padding: '8px 12px', color: '#4b5563', whiteSpace: 'nowrap' }}>{fechaCorta(f.inicio)} – {fechaCorta(f.fin)}</td>
                        <td style={{ padding: '8px 12px', color: '#4b5563', textAlign: 'right' }}>{f.esVacacional ? 'Vac.' : f.numSesiones}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>{valorTxt(f)}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap', color: f.pagado === 0 ? '#dc2626' : '#1f2937', fontWeight: 600 }}>{formatPesos(f.pagado)}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap', color: '#4b5563' }}>{ultimoPago[f.id] ? fechaCorta(ultimoPago[f.id].slice(0, 10)) : '—'}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: COLORES.header }}>{f.valor > 0 ? formatPesos(f.valor - f.pagado) : '—'}</td>
                        <td style={{ padding: '6px 12px', textAlign: 'right' }}>{acciones(f)}</td>
                      </tr>
                      {abierto === f.id && (
                        <tr style={{ background: '#faf5ff' }}>
                          <td colSpan={3} style={{ padding: 0, verticalAlign: 'top' }}>{detalle(f)}</td>
                          <td style={{ padding: '10px 12px', verticalAlign: 'top', fontSize: '12px', color: '#4b5563', borderTop: '1px solid #ede9fe' }}>{listaSesiones(f)}</td>
                          <td colSpan={6} style={{ borderTop: '1px solid #ede9fe' }} />
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {aValorar && <ModalValorInscripcion ins={aValorar} color={COLORES.header} onCerrar={() => setAValorar(null)} onGuardado={listo} />}
      {aRenovar && <ModalRenovarTaller ins={aRenovar} color={COLORES.header} onCerrar={() => setARenovar(null)} onGuardado={listo} />}
      {aPagar && <ModalPagoTaller ins={aPagar} color={COLORES.header} onCerrar={() => setAPagar(null)} onGuardado={listo} />}

      {aviso && (
        <div style={{ position: 'fixed', left: '50%', bottom: '24px', transform: 'translateX(-50%)', zIndex: 1001, padding: '12px 18px', borderRadius: '12px',
          fontSize: '14px', fontWeight: 600, boxShadow: '0 6px 20px rgba(0,0,0,0.15)', background: '#dcfce7', color: '#166534' }}>
          {aviso}
        </div>
      )}
    </div>
  )
}

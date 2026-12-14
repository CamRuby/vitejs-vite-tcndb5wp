// src/pages/ReporteConsolidado.tsx
// Reportes → "Consolidado anual" (antes "Histórico de planes y talleres"). Solo PLANES: los talleres no entran (dic 2026).
//  - Selector de año. Datos financieros desde el 1 jun 2026 (antes = "sin datos").
//  - Todas las sedes → resumen ejecutivo con 4 pestañas: Planes iniciados, Planes activos,
//    Más vendidos y Por profesor (tablas por mes + gráficos).
//  - Una sede → clientes de esa sede con 2 vistas: Línea de tiempo (barras por plan) y Datos
//    (tabla simplificada, orden por días sin clase / ranking de utilidad / comprado / nombre).
//  - Filtro de profesor: solo cuenta las clases que ese profesor dio (planes con varios profesores
//    se reparten por clase). Cálculos en utils/consolidado.ts.

import { useEffect, useMemo, useState } from 'react'
import pdfMake from 'pdfmake/build/pdfmake'
import pdfFonts from 'pdfmake/build/vfs_fonts'
import { construirPdfConsolidado } from '../utils/pdfConsolidado'
import {
  cargarConsolidado, resumenPorSede, activosEnAnio, sumarFilas, total, resumenPorProfesor, planesMasVendidos, clientesDeSede,
  mesSinDatos, CORTE_CONSOLIDADO, type DatosConsolidado, type FilaSede, type Serie, type FilaCliente, type Barra,
} from '../utils/consolidado'

;(pdfMake as any).vfs = (pdfFonts as any).pdfMake?.vfs || (pdfFonts as any).vfs
const TEAL = '#1a8a8a'
const TEAL_LIGHT = '#e8f5f5'
const TEAL_MID = '#b2d8d8'
const TEAL_DARK = '#146f6f'
const COLORES_SEDE = ['#1a8a8a', '#7c3aed', '#ea580c', '#0284c7', '#be185d']
const MESES_C = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-CO')
const compacto = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace('.', ',')} M`
  if (a >= 1e3) return `${s}$${Math.round(a / 1e3)} mil`
  return `${s}$${Math.round(a)}`
}
/** Meses a mostrar en tablas: del más reciente al más antiguo; en el año en curso, sin los meses que no han llegado. */
function mesesTabla(anio: number) {
  const h = new Date()
  const ultimo = anio === h.getFullYear() ? h.getMonth() : 11
  return Array.from({ length: ultimo + 1 }, (_, i) => ultimo - i)
}
/** Meses que entran al promedio: con datos y ya terminados (el mes en curso no, porque va a medias). */
function mesesPromedio(anio: number) {
  const h = new Date()
  return Array.from({ length: 12 }, (_, m) => m)
    .filter(m => !mesSinDatos(anio, m) && (anio < h.getFullYear() || (anio === h.getFullYear() && m < h.getMonth())))
}
const promedio = (serie: Serie, anio: number) => {
  const ms = mesesPromedio(anio)
  return ms.length ? ms.reduce((t, m) => t + serie[m], 0) / ms.length : null
}
/** Texto del rango del promedio, p. ej. "jun–nov · 6 meses". */
function rangoPromedio(anio: number) {
  const ms = mesesPromedio(anio)
  if (!ms.length) return 'sin meses completos'
  const a = MESES_C[ms[0]].toLowerCase(), b = MESES_C[ms[ms.length - 1]].toLowerCase()
  return `${ms.length === 1 ? a : `${a}–${b}`} · ${ms.length} mes${ms.length !== 1 ? 'es' : ''}`
}
const hoyISO = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}` }

// ── Gráfico de líneas (SVG, sin librerías) ───────────────────────────────────
// En celular el dibujo es más angosto (380) para que, al encogerse a la pantalla, los textos de los ejes se lean.
function GraficoLineas({ series, anio, titulo, esMovil = false }: { series: { nombre: string; color: string; valores: Serie }[]; anio: number; titulo: string; esMovil?: boolean }) {
  const W = esMovil ? 380 : 760, H = esMovil ? 240 : 260, L = esMovil ? 64 : 72, R = esMovil ? 18 : 20, T = 14, B = esMovil ? 28 : 30
  const FS = esMovil ? 12 : 12   // tamaño de letra de los ejes
  const meses = Array.from({ length: 12 }, (_, m) => m).filter(m => !mesSinDatos(anio, m))
  const todos = series.flatMap(s => meses.map(m => s.valores[m]))
  const max = Math.max(1, ...todos), min = Math.min(0, ...todos)
  const x = (m: number) => L + (meses.length <= 1 ? (W - L - R) / 2 : (meses.indexOf(m) * (W - L - R)) / (meses.length - 1))
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min || 1))
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4)
  return (
    <div style={{ background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px', padding: '12px 14px', marginBottom: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
        <span style={{ fontSize: '13px', fontWeight: 700, color: TEAL_DARK }}>{titulo}</span>
        <span style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          {series.map(s => <span key={s.nombre} style={{ fontSize: '12px', color: '#475569', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ width: '14px', height: '3px', background: s.color, borderRadius: '2px' }} />{s.nombre}</span>)}
        </span>
      </div>
      {meses.length === 0 ? <p style={{ fontSize: '13px', color: '#94a3b8', margin: '20px 0', textAlign: 'center' }}>Sin datos para este año.</p> : (
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          {ticks.map((t, i) => (
            <g key={i}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#eef2f7" />
              <text x={L - 6} y={y(t) + 4} fontSize={FS} textAnchor="end" fill="#64748b">{compacto(t)}</text>
            </g>
          ))}
          {min < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#cbd5e1" />}
          {meses.map(m => <text key={m} x={x(m)} y={H - 8} fontSize={FS} fontWeight="600" textAnchor="middle" fill="#475569">{MESES_C[m]}</text>)}
          {series.map(s => (
            <g key={s.nombre}>
              <polyline fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"
                points={meses.map(m => `${x(m)},${y(s.valores[m])}`).join(' ')} />
              {meses.map(m => (
                <circle key={m} cx={x(m)} cy={y(s.valores[m])} r="3.5" fill="white" stroke={s.color} strokeWidth="2">
                  <title>{`${s.nombre} · ${MESES_C[m]}: ${pesos(s.valores[m])}`}</title>
                </circle>
              ))}
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}

// ── Tabla por meses ──────────────────────────────────────────────────────────
// totalAnio: cuando el total del año NO es la suma de los meses (p. ej. planes activos distintos)
type Item = { etiqueta: string; serie: Serie; tipo: 'n' | '$'; color?: string; fuerte?: boolean; totalAnio?: number; nota?: string }
function TablaMeses({ grupos, anio }: { grupos: { titulo: string; color: string; items: Item[] }[]; anio: number }) {
  const th: React.CSSProperties = { padding: '8px 8px', fontSize: '11px', fontWeight: 700, color: TEAL_DARK, background: TEAL_LIGHT, textAlign: 'right', whiteSpace: 'nowrap', borderBottom: `1.5px solid ${TEAL_MID}` }
  const td: React.CSSProperties = { padding: '6px 8px', fontSize: '12px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: '1px solid #f1f5f9' }
  const fmt = (v: number, tipo: 'n' | '$') => tipo === 'n' ? (v ? v.toLocaleString('es-CO') : '0') : (v ? compacto(v) : '$0')
  const meses = mesesTabla(anio)
  return (
    <div style={{ overflowX: 'auto', background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: `${200 + (meses.length + 2) * 72}px` }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: 'left', position: 'sticky', left: 0, zIndex: 2 }}>Sede</th>
            <th style={{ ...th, background: '#d5eded' }}>Total {anio}</th>
            <th style={{ ...th, background: '#e6f3f3' }} title={`Promedio de los meses completos: ${rangoPromedio(anio)}. El mes en curso no se incluye.`}>
              Prom. mensual<div style={{ fontSize: '9px', fontWeight: 500, color: '#64748b' }}>{rangoPromedio(anio)}</div>
            </th>
            {meses.map(i => <th key={i} style={{ ...th, color: mesSinDatos(anio, i) ? '#cbd5e1' : TEAL_DARK }}>{MESES_C[i]}</th>)}
          </tr>
        </thead>
        <tbody>
          {grupos.map(g => [
            <tr key={g.titulo}>
              {/* El nombre de la sede va en la primera columna, que queda fija al deslizar de lado */}
              <td style={{ padding: '8px 8px 4px', fontSize: '12px', fontWeight: 800, color: g.color, borderTop: `2px solid ${TEAL_MID}`, background: '#fcfdfd', position: 'sticky', left: 0, zIndex: 1, whiteSpace: 'nowrap', boxShadow: '1px 0 0 #eef2f7' }}>
                <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', background: g.color, marginRight: '6px' }} />{g.titulo}
              </td>
              <td colSpan={meses.length + 2} style={{ borderTop: `2px solid ${TEAL_MID}`, background: '#fcfdfd' }} />
            </tr>,
            ...g.items.map(it => (
              <tr key={g.titulo + it.etiqueta}>
                <td style={{ ...td, textAlign: 'left', color: '#475569', fontWeight: it.fuerte ? 700 : 500, position: 'sticky', left: 0, zIndex: 1, background: 'white', paddingLeft: '22px', whiteSpace: 'normal', minWidth: '150px', boxShadow: '1px 0 0 #eef2f7' }}>{it.etiqueta}</td>
                {(() => { const t = it.totalAnio ?? total(it.serie); return (
                  <td title={it.nota || (it.tipo === '$' ? pesos(t) : undefined)} style={{ ...td, fontWeight: 800, background: '#f4fafa', color: it.tipo === '$' && t < 0 ? '#dc2626' : (it.color || '#0f172a') }}>{fmt(t, it.tipo)}{it.totalAnio !== undefined ? '*' : ''}</td>) })()}
                {(() => { const pr = promedio(it.serie, anio); return (
                  <td title={pr !== null && it.tipo === '$' ? pesos(pr) : undefined} style={{ ...td, fontWeight: 700, background: '#f8fcfc', color: pr === null ? '#cbd5e1' : it.tipo === '$' && pr < 0 ? '#dc2626' : (it.color || '#0f172a') }}>
                    {pr === null ? '—' : it.tipo === 'n' ? pr.toLocaleString('es-CO', { maximumFractionDigits: 1 }) : compacto(pr)}
                  </td>) })()}
                {meses.map(m => { const v = it.serie[m]; return mesSinDatos(anio, m)
                  ? <td key={m} style={{ ...td, color: '#cbd5e1' }} title="Sin datos: la información confiable empieza el 1 jun 2026">—</td>
                  : <td key={m} title={it.tipo === '$' ? pesos(v) : undefined} style={{ ...td, fontWeight: it.fuerte ? 700 : 400, color: it.color ? (it.tipo === '$' && v < 0 ? '#dc2626' : it.color) : v ? '#1e293b' : '#cbd5e1' }}>{fmt(v, it.tipo)}</td> })}
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  )
}

// ── Botones pequeños ─────────────────────────────────────────────────────────
function Chip({ activo, onClick, children, color = TEAL }: { activo: boolean; onClick: () => void; children: any; color?: string }) {
  return (
    <button onClick={onClick} style={{
      padding: '6px 14px', borderRadius: '20px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
      border: `1.5px solid ${activo ? color : '#e5e7eb'}`, background: activo ? color : 'white', color: activo ? 'white' : '#475569',
    }}>{children}</button>
  )
}
function Segmento<T extends string>({ valor, opciones, onCambio }: { valor: T; opciones: [T, string][]; onCambio: (v: T) => void }) {
  return (
    <div style={{ display: 'inline-flex', background: '#f1f5f9', borderRadius: '10px', padding: '3px', gap: '2px', flexWrap: 'wrap' }}>
      {opciones.map(([v, txt]) => (
        <button key={v} onClick={() => onCambio(v)} style={{
          padding: '6px 12px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 700,
          background: valor === v ? 'white' : 'transparent', color: valor === v ? TEAL_DARK : '#64748b',
          boxShadow: valor === v ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
        }}>{txt}</button>
      ))}
    </div>
  )
}

// ── Componente principal ─────────────────────────────────────────────────────
export default function ReporteConsolidado({ onVolver }: { onVolver: () => void }) {
  const anioActual = new Date().getFullYear()
  const anios = Array.from({ length: Math.max(1, anioActual - 2026 + 1) }, (_, i) => 2026 + i).reverse()
  const [anio, setAnio] = useState(Math.max(2026, anioActual))
  const [D, setD] = useState<DatosConsolidado | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [sedeSel, setSedeSel] = useState('')
  const [profesorSel, setProfesorSel] = useState('')
  const [pestana, setPestana] = useState<'iniciados' | 'activos' | 'vendidos' | 'profesores'>('iniciados')
  const [grafIni, setGrafIni] = useState<'vendido' | 'recibido'>('vendido')
  const [grafAct, setGrafAct] = useState<'consumido' | 'honorarios' | 'utilidad'>('utilidad')
  const [metVend, setMetVend] = useState<'n' | 'valor'>('n')
  const [porDuracion, setPorDuracion] = useState(false)
  const [metProf, setMetProf] = useState<'utilidad' | 'consumido' | 'honorarios'>('utilidad')
  const [vista, setVista] = useState<'tiempo' | 'datos'>('tiempo')
  const [orden, setOrden] = useState<'dias' | 'utilidad' | 'comprado' | 'nombre'>('dias')
  const [conSaldo, setConSaldo] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [filtroUltimoPlan, setFiltroUltimoPlan] = useState('')   // tamaño (clases) del último plan
  const [soloActivos, setSoloActivos] = useState(false)          // solo clientes con plan activo hoy
  const [expandido, setExpandido] = useState<string | null>(null)
  const [generandoPdf, setGenerandoPdf] = useState(false)
  // Celular: menos margen y columna de nombres más angosta
  const [esMovil, setEsMovil] = useState(() => window.innerWidth < 768)
  useEffect(() => {
    const h = () => setEsMovil(window.innerWidth < 768)
    window.addEventListener('resize', h); return () => window.removeEventListener('resize', h)
  }, [])
  const contenedor: React.CSSProperties = { padding: esMovil ? '14px 10px 28px' : '24px 28px', maxWidth: '1420px', margin: '0 auto' }

  useEffect(() => {
    let vivo = true
    setCargando(true); setError(''); setD(null)
    cargarConsolidado(anio)
      .then(d => { if (vivo) setD(d) })
      .catch(e => { console.error('Consolidado:', e); if (vivo) setError('No se pudieron cargar los datos. ' + (e?.message || '')) })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [anio])

  const colorSede = (id: string) => {
    const i = (D?.sedes || []).findIndex(s => s.id === id)
    return i >= 0 ? COLORES_SEDE[i % COLORES_SEDE.length] : '#94a3b8'
  }
  const nombreSede = (id: string) => D?.sedes.find(s => s.id === id)?.nombre || 'Sin sede'

  // Profesores con clases en el año (y en la sede elegida)
  const profesoresDisponibles = useMemo(() => {
    if (!D) return []
    const ids = new Set<string>()
    D.clases.forEach(c => { if (c.profesor_id && c.fecha.slice(0, 4) === String(anio) && (!sedeSel || c.sede_id === sedeSel)) ids.add(c.profesor_id) })
    return [...ids].map(id => ({ id, nombre: D.profesores[id] || '—' })).sort((a, b) => a.nombre.localeCompare(b.nombre))
  }, [D, sedeSel, anio])
  useEffect(() => { if (profesorSel && !profesoresDisponibles.some(p => p.id === profesorSel)) setProfesorSel('') }, [profesoresDisponibles])

  const resumen = useMemo(() => D ? resumenPorSede(D, profesorSel) : {}, [D, profesorSel])
  const filasSedes: FilaSede[] = useMemo(() => {
    if (!D) return []
    const lista = D.sedes.map(s => resumen[s.id]).filter(Boolean) as FilaSede[]
    if (resumen['sin_sede']) lista.push(resumen['sin_sede'])
    return lista
  }, [D, resumen])
  const totalSedes = useMemo(() => sumarFilas(filasSedes), [filasSedes])
  const activosAnio = useMemo(() => D ? activosEnAnio(D, profesorSel) : { porSede: {}, total: 0 }, [D, profesorSel])

  const clientes = useMemo(() => D && sedeSel ? clientesDeSede(D, sedeSel, profesorSel) : [], [D, sedeSel, profesorSel])

  // ── Encabezado y filtros ──
  const encabezado = (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <button onClick={onVolver} style={{ background: TEAL_LIGHT, border: `1px solid ${TEAL_MID}`, borderRadius: '8px', padding: '6px 14px', cursor: 'pointer', fontSize: '13px', color: TEAL_DARK, fontWeight: 600 }}>← Reportes</button>
        <div style={{ flex: 1, minWidth: '200px' }}>
          <h2 style={{ fontSize: '20px', fontWeight: 700, color: TEAL_DARK, margin: '0 0 2px' }}>📊 Consolidado anual</h2>
          <p style={{ color: '#888', fontSize: '13px', margin: 0 }}>
            Planes · {sedeSel ? nombreSede(sedeSel) : 'resumen de todas las sedes'}{profesorSel ? ` · solo clases de ${D?.profesores[profesorSel] || ''}` : ''}
          </p>
        </div>
        <button onClick={descargarPdf} disabled={!D || generandoPdf} title="Informe de 7 páginas para socios: todas las sedes, solo planes"
          style={{ padding: '7px 14px', borderRadius: '10px', border: 'none', background: TEAL, color: 'white', fontSize: '13px', fontWeight: 700, cursor: D ? 'pointer' : 'default', opacity: !D || generandoPdf ? 0.6 : 1 }}>
          {generandoPdf ? 'Generando…' : '📄 PDF para socios'}
        </button>
        <select value={anio} onChange={e => { setAnio(Number(e.target.value)); setExpandido(null) }}
          style={{ padding: '7px 12px', borderRadius: '10px', border: `1.5px solid ${TEAL}`, fontSize: '14px', fontWeight: 700, color: TEAL_DARK, background: TEAL_LIGHT, cursor: 'pointer' }}>
          {anios.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
        <Chip activo={!sedeSel} onClick={() => { setSedeSel(''); setExpandido(null) }}>Todas · resumen</Chip>
        {(D?.sedes || []).map(s => <Chip key={s.id} activo={sedeSel === s.id} color={colorSede(s.id)} onClick={() => { setSedeSel(s.id); setExpandido(null) }}>{s.nombre}</Chip>)}
        <select value={profesorSel} onChange={e => setProfesorSel(e.target.value)}
          style={{ marginLeft: esMovil ? 0 : 'auto', width: esMovil ? '100%' : 'auto', padding: '7px 12px', borderRadius: '10px', fontSize: '13px', fontWeight: 600, border: `1.5px solid ${profesorSel ? TEAL : TEAL_MID}`, background: profesorSel ? TEAL_LIGHT : 'white', color: profesorSel ? TEAL_DARK : '#475569', cursor: 'pointer' }}>
          <option value="">Todos los profesores</option>
          {profesoresDisponibles.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </div>
      {anio === 2026 && (
        <p style={{ margin: '0 0 14px', fontSize: '12px', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '7px 12px' }}>
          Los valores en pesos empiezan el {CORTE_CONSOLIDADO.split('-').reverse().join('/')}. Los meses anteriores salen como "sin datos" (—).
        </p>
      )}
    </>
  )

  // ── PDF para socios: siempre todas las sedes, sin filtro de profesor ──
  function descargarPdf() {
    if (!D) return
    setGenerandoPdf(true)
    setTimeout(() => {
      try {
        const h = new Date()
        const fmt = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MESES_C[m - 1].toLowerCase()} ${y}` }
        const desdeIso = `${anio}-01-01` > CORTE_CONSOLIDADO ? `${anio}-01-01` : CORTE_CONSOLIDADO
        const filas = resumenPorSede(D)
        const sedes = D.sedes.map((s, i) => ({ id: s.id, nombre: s.nombre, color: COLORES_SEDE[i % COLORES_SEDE.length] }))
        const topClientes: Record<string, any[]> = {}
        D.sedes.forEach(s => {
          topClientes[s.id] = clientesDeSede(D, s.id).filter(c => c.utilidad !== 0).sort((a, b) => b.utilidad - a.utilidad).slice(0, 10)
            .map(c => ({ nombre: c.nombre, utilidad: c.utilidad, consumido: c.consumido, plan: c.planes[c.planes.length - 1]?.plan || '' }))
        })
        const profesores = resumenPorProfesor(D).map(f => ({
          nombre: D.profesores[f.profesor_id] || '—', clases: total(f.clases), consumido: total(f.consumido), honorarios: total(f.honorarios), utilidad: total(f.utilidad),
        })).filter(p => p.consumido || p.honorarios).sort((a, b) => b.utilidad - a.utilidad)
        const doc = construirPdfConsolidado({
          anio, generado: fmt(hoyISO()), sedes, filas, activos: activosEnAnio(D), vendidos: planesMasVendidos(D, false),
          meses: mesesTabla(anio).filter(m => !mesSinDatos(anio, m)).reverse(),
          mesesPromedio: mesesPromedio(anio),
          mesParcial: anio === h.getFullYear() ? h.getMonth() : null,
          desde: fmt(desdeIso), topClientes, profesores,
        })
        ;(pdfMake as any).createPdf(doc).download(`Consolidado_anual_${anio}.pdf`)
      } catch (e: any) {
        console.error('PDF consolidado:', e)
        alert('No se pudo generar el PDF: ' + (e?.message || e))
      } finally { setGenerandoPdf(false) }
    }, 30)
  }

  if (cargando || error || !D) return (
    <div style={contenedor}>
      {encabezado}
      {error ? <p style={{ color: '#dc2626', fontSize: '13px' }}>{error}</p>
        : <div style={{ textAlign: 'center', padding: '60px', color: '#999' }}>Cargando el año {anio}…</div>}
    </div>
  )

  return (
    <div style={contenedor}>
      {encabezado}
      {!sedeSel ? resumenEjecutivo() : vistaSede()}
    </div>
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // Resumen ejecutivo (todas las sedes)
  // ═══════════════════════════════════════════════════════════════════════════
  function resumenEjecutivo() {
    const grupos = (items: (f: FilaSede) => Item[]) => [
      ...filasSedes.map(f => ({ titulo: nombreSede(f.sede_id), color: colorSede(f.sede_id), items: items(f) })),
      { titulo: 'TOTAL TODAS LAS SEDES', color: '#0f172a', items: items(totalSedes) },
    ]
    const seriesSede = (campo: (f: FilaSede) => Serie) => filasSedes.filter(f => f.sede_id !== 'sin_sede')
      .map(f => ({ nombre: nombreSede(f.sede_id), color: colorSede(f.sede_id), valores: campo(f) }))
    const restar = (a: Serie, b: Serie) => a.map((v, i) => v - b[i])

    return (
      <>
        <div style={{ display: 'flex', gap: '6px', marginBottom: '14px', flexWrap: 'wrap', borderBottom: `2px solid ${TEAL_MID}` }}>
          {([['iniciados', '🆕 Planes iniciados'], ['activos', '📈 Planes activos'], ['vendidos', '🏆 Más vendidos'], ['profesores', '👤 Por profesor']] as const).map(([id, txt]) => (
            <button key={id} onClick={() => setPestana(id)} style={{
              padding: '9px 16px', border: 'none', borderBottom: `3px solid ${pestana === id ? TEAL : 'transparent'}`, marginBottom: '-2px',
              background: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 700, color: pestana === id ? TEAL_DARK : '#64748b',
            }}>{txt}</button>
          ))}
        </div>

        {pestana === 'iniciados' && <>
          <div style={{ marginBottom: '10px' }}>
            <Segmento valor={grafIni} onCambio={setGrafIni} opciones={[['vendido', 'Valor vendido'], ['recibido', 'Dinero recibido']]} />
          </div>
          {grafIni === 'recibido' && profesorSel
            ? <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 14px' }}>El dinero recibido no se puede separar por profesor. Quita el filtro de profesor para verlo.</p>
            : <GraficoLineas esMovil={esMovil} anio={anio} titulo={grafIni === 'vendido' ? 'Valor de los planes iniciados por mes' : 'Dinero recibido por mes (planes)'}
                series={seriesSede(f => grafIni === 'vendido' ? f.planesValor : f.recibido)} />}
          <TablaMeses anio={anio} grupos={grupos(f => [
            { etiqueta: 'Planes vendidos', serie: f.planesN, tipo: 'n' },
            { etiqueta: 'Valor de los planes', serie: f.planesValor, tipo: '$', color: '#7c3aed' },
            ...(profesorSel ? [] : [{ etiqueta: 'Dinero recibido', serie: f.recibido, tipo: '$' as const, color: '#16a34a', fuerte: true }]),
          ])} />
          <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
            <b>Valor</b> = lo que valen los planes que empezaron ese mes. <b>Dinero recibido</b> = todos los pagos de planes que entraron ese mes, sea del plan que sea. No incluye talleres.
            {profesorSel ? ' Con filtro de profesor, se cuentan los planes cuyo profesor principal es él.' : ''}
          </p>
        </>}

        {pestana === 'activos' && <>
          <div style={{ marginBottom: '10px' }}>
            <Segmento valor={grafAct} onCambio={setGrafAct} opciones={[['consumido', 'Valor consumido'], ['honorarios', 'Honorarios'], ['utilidad', 'Utilidad']]} />
          </div>
          <GraficoLineas esMovil={esMovil} anio={anio}
            titulo={grafAct === 'consumido' ? 'Valor consumido de los planes por mes' : grafAct === 'honorarios' ? 'Honorarios de los planes por mes' : 'Utilidad de los planes por mes'}
            series={seriesSede(f => f[grafAct])} />
          <TablaMeses anio={anio} grupos={[
            ...filasSedes.map(f => ({
              titulo: nombreSede(f.sede_id), color: colorSede(f.sede_id), items: [
                { etiqueta: 'Planes activos', serie: f.activos, tipo: 'n' as const, totalAnio: activosAnio.porSede[f.sede_id] || 0, nota: 'Planes distintos que tuvieron clases en el año (no es la suma de los meses)' },
                { etiqueta: 'Valor consumido', serie: f.consumido, tipo: '$' as const, color: '#7c3aed' },
                { etiqueta: 'Honorarios', serie: f.honorarios, tipo: '$' as const, color: '#dc2626' },
                { etiqueta: 'Utilidad planes', serie: f.utilidad, tipo: '$' as const, color: '#16a34a', fuerte: true },
              ],
            })),
            {
              titulo: 'TOTAL TODAS LAS SEDES', color: '#0f172a', items: [
                { etiqueta: 'Planes activos', serie: totalSedes.activos, tipo: 'n', totalAnio: activosAnio.total, nota: 'Planes distintos que tuvieron clases en el año (no es la suma de los meses)' },
                { etiqueta: 'Valor consumido', serie: totalSedes.consumido, tipo: '$', color: '#7c3aed' },
                { etiqueta: 'Honorarios', serie: totalSedes.honorarios, tipo: '$', color: '#dc2626' },
                { etiqueta: 'Utilidad planes', serie: totalSedes.utilidad, tipo: '$', color: '#16a34a', fuerte: true },
                { etiqueta: 'Pagos adicionales (aparte)', serie: totalSedes.adicionales, tipo: '$', color: '#b45309' },
                { etiqueta: 'Resultado después de pagos adicionales', serie: restar(totalSedes.utilidad, totalSedes.adicionales), tipo: '$', color: '#0f766e', fuerte: true },
              ],
            },
          ]} />
          <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px', lineHeight: 1.6 }}>
            <b>Valor consumido</b> = cada clase que cuenta para el cliente (dada o inasistencia tarde) vale el precio del plan ÷ sus clases.
            <b> Honorarios</b> = lo causado para los profesores ese mes (las cortesías se pagan y no generan ingreso).
            <b> Utilidad</b> = consumido − honorarios. <b>Planes activos*</b>: en cada mes, los planes con clases ese mes; en el total, cada plan cuenta una sola vez en el año. Los <b>pagos adicionales</b> (transporte, concierto…) no se restan de la utilidad de planes; se muestran aparte.
            {profesorSel ? ' Con filtro de profesor: solo las clases que él dio.' : ''}
          </p>
        </>}

        {pestana === 'vendidos' && masVendidos()}
        {pestana === 'profesores' && porProfesor()}
      </>
    )
  }

  function masVendidos() {
    const filas = planesMasVendidos(D!, porDuracion)
    const sedesV = D!.sedes.filter(s => filas.some(f => f.porSede[s.id]))
    const val = (x?: { n: number; valor: number }) => x ? (metVend === 'n' ? x.n : x.valor) : 0
    const totalCol = (sid: string) => filas.reduce((t, f) => t + val(f.porSede[sid]), 0)
    const totalFila = (f: typeof filas[0]) => Object.values(f.porSede).reduce((t, x) => t + val(x), 0)
    const granTotal = filas.reduce((t, f) => t + totalFila(f), 0)
    const fmt = (v: number) => metVend === 'n' ? v.toLocaleString('es-CO') : compacto(v)
    const maxFila = Math.max(1, ...filas.map(totalFila))
    const th: React.CSSProperties = { padding: '9px 12px', fontSize: '12px', fontWeight: 700, color: TEAL_DARK, background: TEAL_LIGHT, textAlign: 'right', whiteSpace: 'nowrap', borderBottom: `1.5px solid ${TEAL_MID}` }
    const td: React.CSSProperties = { padding: '8px 12px', fontSize: '13px', textAlign: 'right', borderTop: '1px solid #f1f5f9', whiteSpace: 'nowrap' }
    return (
      <>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
          <Segmento valor={metVend} onCambio={setMetVend} opciones={[['n', 'Cantidad de planes'], ['valor', 'Valor vendido']]} />
          <label style={{ fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input type="checkbox" checked={porDuracion} onChange={e => setPorDuracion(e.target.checked)} /> Separar por duración de la clase
          </label>
        </div>
        {filas.length === 0 ? <p style={{ color: '#94a3b8', fontSize: '13px' }}>No hay planes iniciados en {anio}.</p> : <>
          {/* Barras horizontales apiladas por sede */}
          <div style={{ background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px', padding: '14px', marginBottom: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
              <span style={{ fontSize: '13px', fontWeight: 700, color: TEAL_DARK }}>{metVend === 'n' ? 'Planes vendidos por tamaño' : 'Valor vendido por tamaño de plan'} · {anio}</span>
              <span style={{ display: 'flex', gap: '12px' }}>{sedesV.map(s => <span key={s.id} style={{ fontSize: '12px', color: '#475569', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: colorSede(s.id) }} />{s.nombre}</span>)}</span>
            </div>
            {filas.map(f => (
              <div key={f.clave} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                <span style={{ width: porDuracion ? '130px' : '80px', flexShrink: 0, fontSize: '12px', fontWeight: 700, color: '#334155', textAlign: 'right' }}>{f.clave}</span>
                <div style={{ flex: 1, display: 'flex', height: '20px' }}>
                  <div style={{ display: 'flex', width: `${(totalFila(f) / maxFila) * 100}%`, borderRadius: '5px', overflow: 'hidden' }}>
                    {sedesV.map(s => {
                      const v = val(f.porSede[s.id]); if (!v) return null
                      return <div key={s.id} title={`${s.nombre}: ${fmt(v)}`} style={{ width: `${(v / totalFila(f)) * 100}%`, background: colorSede(s.id) }} />
                    })}
                  </div>
                  <span style={{ marginLeft: '8px', fontSize: '12px', fontWeight: 700, color: '#334155', alignSelf: 'center', whiteSpace: 'nowrap' }}>{fmt(totalFila(f))}</span>
                </div>
              </div>
            ))}
          </div>
          {/* Tabla comparativa */}
          <div style={{ overflowX: 'auto', background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <th style={{ ...th, textAlign: 'left', position: 'sticky', left: 0, zIndex: 2 }}>Plan</th>
                {sedesV.map(s => <th key={s.id} style={{ ...th, color: colorSede(s.id) }}>{s.nombre}</th>)}
                <th style={{ ...th, background: '#d5eded' }}>Total</th>
              </tr></thead>
              <tbody>
                {filas.map(f => {
                  const maxSede = Math.max(...sedesV.map(s => val(f.porSede[s.id])))
                  return (
                    <tr key={f.clave}>
                      <td style={{ ...td, textAlign: 'left', fontWeight: 700, color: '#334155', position: 'sticky', left: 0, zIndex: 1, background: 'white', boxShadow: '1px 0 0 #eef2f7' }}>{f.clave}</td>
                      {sedesV.map(s => {
                        const v = val(f.porSede[s.id]), tc = totalCol(s.id)
                        return <td key={s.id} style={{ ...td, fontWeight: v && v === maxSede ? 800 : 400, color: v ? '#1e293b' : '#cbd5e1' }}>
                          {v ? fmt(v) : '—'}{v ? <span style={{ color: '#94a3b8', fontSize: '11px' }}> ({Math.round((v / (tc || 1)) * 100)}%)</span> : null}
                        </td>
                      })}
                      <td style={{ ...td, fontWeight: 800, background: '#f4fafa' }}>{fmt(totalFila(f))}<span style={{ color: '#94a3b8', fontSize: '11px', fontWeight: 400 }}> ({Math.round((totalFila(f) / (granTotal || 1)) * 100)}%)</span></td>
                    </tr>
                  )
                })}
                <tr style={{ background: TEAL_LIGHT }}>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 800, color: TEAL_DARK, position: 'sticky', left: 0, zIndex: 1, background: TEAL_LIGHT }}>Total</td>
                  {sedesV.map(s => <td key={s.id} style={{ ...td, fontWeight: 800 }}>{fmt(totalCol(s.id))}</td>)}
                  <td style={{ ...td, fontWeight: 800 }}>{fmt(granTotal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
            Planes iniciados en {anio}. El porcentaje de cada sede es sobre el total de esa sede; en negrilla, la sede donde ese plan más se vendió.
            {metVend === 'n' ? ' Cambia a "Valor vendido" para ver qué planes traen más dinero.' : ''}
          </p>
        </>}
      </>
    )
  }

  function porProfesor() {
    const filas = resumenPorProfesor(D!).filter(f => total(f.consumido) || total(f.honorarios))
      .sort((a, b) => total(b[metProf]) - total(a[metProf]))
    const th: React.CSSProperties = { padding: '8px 8px', fontSize: '11px', fontWeight: 700, color: TEAL_DARK, background: TEAL_LIGHT, textAlign: 'right', whiteSpace: 'nowrap', borderBottom: `1.5px solid ${TEAL_MID}` }
    const td: React.CSSProperties = { padding: '7px 8px', fontSize: '12px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: '1px solid #f1f5f9' }
    const color = metProf === 'utilidad' ? '#16a34a' : metProf === 'honorarios' ? '#dc2626' : '#7c3aed'
    return (
      <>
        <div style={{ marginBottom: '12px' }}>
          <Segmento valor={metProf} onCambio={setMetProf} opciones={[['utilidad', 'Utilidad'], ['consumido', 'Valor consumido'], ['honorarios', 'Honorarios']]} />
        </div>
        <div style={{ overflowX: 'auto', background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: `${220 + (mesesTabla(anio).length + 1) * 72}px` }}>
            <thead><tr>
              <th style={{ ...th, textAlign: 'left', position: 'sticky', left: 0, zIndex: 2 }}># · Profesor</th>
              <th style={{ ...th, background: '#d5eded' }}>Total {anio}</th>
              <th style={{ ...th, background: '#e6f3f3' }} title={`Promedio de los meses completos: ${rangoPromedio(anio)}`}>
                Prom. mensual<div style={{ fontSize: '9px', fontWeight: 500, color: '#64748b' }}>{rangoPromedio(anio)}</div>
              </th>
              {mesesTabla(anio).map(i => <th key={i} style={{ ...th, color: mesSinDatos(anio, i) ? '#cbd5e1' : TEAL_DARK }}>{MESES_C[i]}</th>)}
            </tr></thead>
            <tbody>
              {filas.map((f, idx) => (
                <tr key={f.profesor_id}>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 700, color: '#334155', position: 'sticky', left: 0, zIndex: 1, background: 'white', boxShadow: '1px 0 0 #eef2f7' }}>
                    <span style={{ color: '#94a3b8', fontWeight: 400, marginRight: '6px' }}>{idx + 1}.</span>{D!.profesores[f.profesor_id] || '—'}
                  </td>
                  <td title={pesos(total(f[metProf]))} style={{ ...td, fontWeight: 800, background: '#f4fafa', color: total(f[metProf]) < 0 ? '#dc2626' : color }}>{compacto(total(f[metProf]))}</td>
                  {(() => { const pr = promedio(f[metProf], anio); return (
                    <td title={pr !== null ? pesos(pr) : undefined} style={{ ...td, fontWeight: 700, background: '#f8fcfc', color: pr === null ? '#cbd5e1' : pr < 0 ? '#dc2626' : color }}>{pr === null ? '—' : compacto(pr)}</td>) })()}
                  {mesesTabla(anio).map(m => { const v = f[metProf][m]; return mesSinDatos(anio, m)
                    ? <td key={m} style={{ ...td, color: '#cbd5e1' }}>—</td>
                    : <td key={m} title={pesos(v)} style={{ ...td, color: v < 0 ? '#dc2626' : v ? '#1e293b' : '#cbd5e1' }}>{v ? compacto(v) : '$0'}</td> })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
          Cada clase suma al profesor que la dio: en planes con varios profesores, cada uno recibe su parte del valor consumido y de la utilidad.
          Solo planes (sin talleres) y sin pagos adicionales.
        </p>
      </>
    )
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Vista por sede (clientes)
  // ═══════════════════════════════════════════════════════════════════════════
  function vistaSede() {
    let lista = clientes
      .filter(c => !busqueda || c.nombre.toLowerCase().includes(busqueda.toLowerCase()))
      .filter(c => !conSaldo || c.saldo > 0 || c.sinValor)
      .filter(c => !filtroUltimoPlan || String(c.ultimoPlanClases) === filtroUltimoPlan)
      .filter(c => !soloActivos || c.tienePlanActivo)
    lista = [...lista].sort((a, b) =>
      orden === 'utilidad' ? b.utilidad - a.utilidad
        : orden === 'comprado' ? b.comprado - a.comprado
          : orden === 'nombre' ? a.nombre.localeCompare(b.nombre)
            : (a.diasSinClase ?? Infinity) - (b.diasSinClase ?? Infinity))
    const sum = (k: keyof FilaCliente) => lista.reduce((t, c) => t + Number(c[k] || 0), 0)
    const conProf = !!profesorSel
    const tarjetas = conProf ? [
      ['Clientes', lista.length.toLocaleString('es-CO'), '#475569'],
      ['Clases con él', sum('clasesConProfesor').toLocaleString('es-CO'), '#475569'],
      ['Valor consumido', pesos(sum('consumido')), '#7c3aed'],
      ['Honorarios', pesos(sum('honorarios')), '#dc2626'],
      ['Utilidad', pesos(sum('utilidad')), '#16a34a'],
    ] : [
      ['Clientes', lista.length.toLocaleString('es-CO'), '#475569'],
      ['Comprado', pesos(sum('comprado')), '#7c3aed'],
      ['Pagado', pesos(sum('pagado')), '#16a34a'],
      ['Saldo', pesos(sum('saldo')), '#dc2626'],
      ['Valor consumido', pesos(sum('consumido')), '#7c3aed'],
      ['Honorarios', pesos(sum('honorarios')), '#dc2626'],
      ['Utilidad', pesos(sum('utilidad')), '#16a34a'],
    ]
    return (
      <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px', marginBottom: '14px' }}>
          {tarjetas.map(([l, v, c]) => (
            <div key={l} style={{ background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '10px', padding: '10px 12px' }}>
              <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 700 }}>{l}</div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: c }}>{v}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '12px' }}>
          <Segmento valor={vista} onCambio={setVista} opciones={[['tiempo', '📅 Línea de tiempo'], ['datos', '📋 Datos']]} />
          <label style={{ fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px' }}>
            Ordenar:
            <select value={orden} onChange={e => setOrden(e.target.value as any)} style={{ padding: '6px 10px', borderRadius: '8px', border: `1.5px solid ${TEAL_MID}`, fontSize: '13px', fontWeight: 600 }}>
              <option value="dias">Días sin clase</option>
              <option value="utilidad">Ranking de utilidad</option>
              {!conProf && <option value="comprado">Valor comprado</option>}
              <option value="nombre">Nombre</option>
            </select>
          </label>
          {!conProf && <label style={{ fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input type="checkbox" checked={conSaldo} onChange={e => setConSaldo(e.target.checked)} /> Solo con saldo o sin valor
          </label>}
          <label style={{ fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input type="checkbox" checked={soloActivos} onChange={e => setSoloActivos(e.target.checked)} /> Solo con plan activo ({clientes.filter(c => c.tienePlanActivo).length})
          </label>
          <label style={{ fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px' }}>
            Último plan:
            <select value={filtroUltimoPlan} onChange={e => setFiltroUltimoPlan(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: '8px', border: `1.5px solid ${filtroUltimoPlan ? TEAL : TEAL_MID}`, background: filtroUltimoPlan ? TEAL_LIGHT : 'white', fontSize: '13px', fontWeight: 600 }}>
              <option value="">Todos</option>
              {[...new Set(clientes.map(c => c.ultimoPlanClases).filter(n => n > 0))].sort((a, b) => b - a).map(n => (
                <option key={n} value={String(n)}>{n} clases ({clientes.filter(c => c.ultimoPlanClases === n).length})</option>
              ))}
            </select>
          </label>
          <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="🔍 Buscar cliente…"
            style={{ flex: '1 1 180px', padding: '7px 12px', borderRadius: '10px', border: `1.5px solid ${busqueda ? TEAL : TEAL_MID}`, fontSize: '13px', outline: 'none' }} />
        </div>
        {lista.length === 0
          ? <div style={{ textAlign: 'center', padding: '48px', color: '#9ca3af', background: 'white', borderRadius: '12px', border: `1px solid ${TEAL_MID}` }}>No hay clientes{conProf ? ' con clases de este profesor' : ''} en esta sede en {anio}.</div>
          : vista === 'tiempo' ? lineaTiempo(lista) : tablaDatos(lista)}
      </>
    )
  }

  function lineaTiempo(lista: FilaCliente[]) {
    // Invertida: el mes más reciente a la izquierda. En el año en curso llega hasta el mes actual
    // (o hasta la última clase programada, si va más allá).
    const hoy = hoyISO()
    // Empieza en la fecha de corte (1 jun 2026): antes no hay datos confiables
    const desdeVista = `${anio}-01-01` > CORTE_CONSOLIDADO ? `${anio}-01-01` : CORTE_CONSOLIDADO
    const mesIni = Number(desdeVista.slice(5, 7)) - 1
    const ini = new Date(`${desdeVista}T12:00:00`).getTime()
    const pos = (f: string) => (new Date(f + 'T12:00:00').getTime() - ini) / 86400000
    const finBarras = lista.flatMap(c => c.barras.map(b => b.fin)).filter(f => f.slice(0, 4) === String(anio)).sort().pop() || ''
    const mesFin = anio === new Date().getFullYear() ? Math.max(new Date().getMonth(), finBarras ? Number(finBarras.slice(5, 7)) - 1 : 0) : 11
    const ultimoDia = new Date(anio, mesFin + 1, 0).getDate()
    const dias = pos(`${anio}-${String(mesFin + 1).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`) + 1
    const finVista = `${anio}-${String(mesFin + 1).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`
    const mesesVista = Array.from({ length: mesFin - mesIni + 1 }, (_, i) => mesFin - i)
    const diasMes = (m: number) => new Date(anio, m + 1, 0).getDate()
    const inicioMes = (m: number) => pos(`${anio}-${String(m + 1).padStart(2, '0')}-01`)
    const izq = (d: number) => ((dias - 1 - d) / dias) * 100   // posición (izquierda %) del día d, invertida
    const hoyPct = hoy.slice(0, 4) === String(anio) && hoy <= finVista ? izq(pos(hoy) - 0.5) : null
    const colorBarra = (b: Barra) => b.tipo === 'taller' ? (b.vigente ? '#7c3aed' : '#c4b5fd') : (b.vigente ? '#16a34a' : '#dc2626')
    return (
      <div style={{ background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px', overflowX: 'auto' }}>
        <div style={{ minWidth: esMovil ? '760px' : '980px' }}>
          <div style={{ display: 'flex', borderBottom: `1.5px solid ${TEAL_MID}`, background: TEAL_LIGHT, position: 'sticky', top: 0, zIndex: 2 }}>
            <div style={{ width: esMovil ? '130px' : '230px', flexShrink: 0, padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: TEAL_DARK, position: 'sticky', left: 0, background: TEAL_LIGHT, zIndex: 3 }}>
              Cliente {orden === 'utilidad' ? '· utilidad' : orden === 'dias' ? '· días sin clase' : ''}
            </div>
            <div style={{ flex: 1, display: 'flex' }}>
              {mesesVista.map(m => <div key={m} style={{ flex: diasMes(m), padding: '8px 0', fontSize: '11px', fontWeight: 700, color: TEAL_DARK, textAlign: 'center', borderLeft: '1px solid #d5eded' }}>{MESES_C[m]}</div>)}
            </div>
          </div>
          {lista.map((c, idx) => {
            // Carriles: barras que se cruzan van en filas distintas
            const visibles = c.barras.filter(b => b.fin >= desdeVista && b.inicio <= finVista).sort((a, b) => a.inicio.localeCompare(b.inicio))
            const carriles: string[] = []
            const enCarril = visibles.map(b => {
              let k = carriles.findIndex(finC => finC < b.inicio)
              if (k < 0) { k = carriles.length; carriles.push(b.fin) } else carriles[k] = b.fin
              return { b, k }
            })
            const alto = Math.max(1, carriles.length) * 18 + 10
            return (
              <div key={c.id} style={{ display: 'flex', borderTop: '1px solid #f1f5f9', background: idx % 2 ? '#fcfdfd' : 'white' }}>
                <div onClick={() => setExpandido(expandido === c.id ? null : c.id)}
                  style={{ width: esMovil ? '130px' : '230px', flexShrink: 0, padding: esMovil ? '5px 6px' : '5px 12px', fontSize: esMovil ? '11px' : '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', position: 'sticky', left: 0, background: idx % 2 ? '#fcfdfd' : 'white', zIndex: 3 }}>
                  {orden === 'utilidad' && <span style={{ color: '#94a3b8', fontSize: '11px', width: '22px' }}>#{idx + 1}</span>}
                  <span style={{ flex: 1, fontWeight: 600, color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.nombre}>{c.nombre}</span>
                  {orden === 'utilidad'
                    ? <span style={{ fontSize: '11px', fontWeight: 700, color: c.utilidad < 0 ? '#dc2626' : '#16a34a' }}>{compacto(c.utilidad)}</span>
                    : c.diasSinClase !== null ? <span style={{ fontSize: '11px', fontWeight: 700, color: c.diasSinClase > 30 ? '#dc2626' : c.diasSinClase > 14 ? '#d97706' : '#16a34a' }}>{c.diasSinClase}d</span>
                      : c.tienePlanActivo ? <span style={{ fontSize: '10px', fontWeight: 700, color: '#b45309' }} title="Tiene plan activo pero nunca ha tenido clase">sin cl.</span> : null}
                </div>
                <div style={{ flex: 1, position: 'relative', height: `${alto}px` }}>
                  {mesesVista.filter(m => m > mesIni).map(m => <div key={m} style={{ position: 'absolute', top: 0, bottom: 0, left: `${izq(inicioMes(m) - 1)}%`, borderLeft: '1px solid #f1f5f9' }} />)}
                  {hoyPct !== null && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${hoyPct}%`, borderLeft: '2px dashed #94a3b8', zIndex: 1 }} title="Hoy" />}
                  {enCarril.map(({ b, k }, i) => {
                    const a = Math.max(0, pos(b.inicio)), z = Math.min(dias - 1, pos(b.fin))
                    const left = izq(z), width = Math.max(0.7, ((z - a + 1) / dias) * 100)
                    const antes = pos(b.inicio) < 0, despues = pos(b.fin) > dias - 1   // empezó el año anterior / sigue después
                    return (
                      <div key={i} title={b.detalle + (b.vigente ? ' · vigente' : ' · terminado')}
                        style={{ position: 'absolute', top: `${5 + k * 18}px`, left: `${left}%`, width: `${width}%`, height: '14px', background: colorBarra(b),
                          borderRadius: `${despues ? 0 : 5}px ${antes ? 0 : 5}px ${antes ? 0 : 5}px ${despues ? 0 : 5}px`,
                          color: 'white', fontSize: '10px', fontWeight: 700, lineHeight: '14px', padding: '0 4px', overflow: 'hidden', whiteSpace: 'nowrap', zIndex: 2,
                          textAlign: antes ? 'right' : 'left' }}>
                        {b.etiqueta}{antes ? ' ▶' : ''}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          }).flatMap((fila, idx) => expandido === lista[idx].id
            ? [fila, <div key={lista[idx].id + '-det'} style={{ borderTop: '1px solid #e5e7eb', background: '#f8fafc', padding: '6px 16px 14px' }}>{detalleCliente(lista[idx])}</div>]
            : [fila])}
          <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', padding: '10px 12px', borderTop: `1.5px solid ${TEAL_MID}`, fontSize: '12px', color: '#475569' }}>
            {[['#16a34a', 'Plan vigente'], ['#dc2626', 'Plan terminado']].map(([c, t]) => (
              <span key={t} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}><span style={{ width: '16px', height: '10px', borderRadius: '3px', background: c }} />{t}</span>
            ))}
            <span>Lo más reciente a la izquierda · ▶ = empezó antes{mesIni > 0 ? ` de ${MESES_C[mesIni].toLowerCase()}` : ' de este año'} · línea punteada = hoy · clic en el nombre para ver el detalle</span>
          </div>
        </div>
      </div>
    )
  }

  function tablaDatos(lista: FilaCliente[]) {
    const conProf = !!profesorSel
    const th: React.CSSProperties = { padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: TEAL_DARK, background: TEAL_LIGHT, whiteSpace: 'nowrap', borderBottom: `1.5px solid ${TEAL_MID}`, textAlign: 'right' }
    const td: React.CSSProperties = { padding: '9px 12px', fontSize: '13px', borderTop: '1px solid #f1f5f9', textAlign: 'right', whiteSpace: 'nowrap' }
    const cols = conProf ? 7 : 8
    const sum = (k: keyof FilaCliente) => lista.reduce((t, c) => t + Number(c[k] || 0), 0)
    return (
      <div style={{ overflowX: 'auto', background: 'white', border: `1px solid ${TEAL_MID}`, borderRadius: '12px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px' }}>
          <thead><tr>
            <th style={{ ...th, textAlign: 'left' }}>{orden === 'utilidad' ? '# · ' : ''}Cliente</th>
            <th style={{ ...th, textAlign: 'center' }}>Días sin clase</th>
            <th style={{ ...th, textAlign: 'center' }}>{conProf ? 'Clases con él' : 'Clases'}</th>
            <th style={{ ...th, textAlign: 'center' }}>Inasist.</th>
            {conProf ? <>
              <th style={th}>Consumido</th><th style={th}>Honorarios</th>
            </> : <>
              <th style={th}>Comprado</th><th style={th}>Pagado</th><th style={th}>Saldo</th>
            </>}
            <th style={th}>Utilidad</th>
          </tr></thead>
          <tbody>
            {lista.flatMap((c, idx) => {
              const filas = [
                <tr key={c.id} onClick={() => setExpandido(expandido === c.id ? null : c.id)} style={{ cursor: 'pointer', background: expandido === c.id ? TEAL_LIGHT : idx % 2 ? '#fafbfc' : 'white' }}>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 700, color: '#1a1a1a' }}>
                    <span style={{ fontSize: '10px', color: TEAL, marginRight: '6px' }}>{expandido === c.id ? '▲' : '▼'}</span>
                    {orden === 'utilidad' && <span style={{ color: '#94a3b8', fontWeight: 400, marginRight: '6px' }}>{idx + 1}.</span>}{c.nombre}
                  </td>
                  <td style={{ ...td, textAlign: 'center' }}>
                    {c.diasSinClase !== null ? <span style={{ fontWeight: 700, color: c.diasSinClase > 30 ? '#dc2626' : c.diasSinClase > 14 ? '#d97706' : '#16a34a' }}>{c.diasSinClase}d</span> : c.tienePlanActivo ? <span style={{ color: '#b45309', fontSize: '11px', fontWeight: 700 }} title="Tiene plan activo pero nunca ha tenido clase">sin clases</span> : <span style={{ color: '#aaa' }}>—</span>}
                  </td>
                  <td style={{ ...td, textAlign: 'center', color: '#475569' }}>
                    {conProf ? <>{c.clasesConProfesor}<span style={{ color: '#94a3b8', fontSize: '11px' }}> ({c.pctProfesor}%)</span></>
                      : c.clasesContratadas ? <span style={{ fontWeight: 600, color: c.clasesDadas >= c.clasesContratadas ? '#16a34a' : '#475569' }}>{c.clasesDadas.toLocaleString('es-CO', { maximumFractionDigits: 2 })}/{c.clasesContratadas}</span> : '—'}
                  </td>
                  <td style={{ ...td, textAlign: 'center', color: c.inasistencias ? '#dc2626' : '#cbd5e1', fontWeight: c.inasistencias ? 700 : 400 }}>{c.inasistencias}</td>
                  {conProf ? <>
                    <td style={{ ...td, color: '#7c3aed' }}>{pesos(c.consumido)}</td>
                    <td style={{ ...td, color: '#dc2626' }}>{pesos(c.honorarios)}</td>
                  </> : <>
                    <td style={{ ...td, color: '#7c3aed' }}>{c.comprado ? pesos(c.comprado) : '—'}</td>
                    <td style={{ ...td, color: '#16a34a' }}>{c.pagado ? pesos(c.pagado) : '—'}</td>
                    <td style={{ ...td, color: c.saldo ? '#dc2626' : '#cbd5e1', fontWeight: c.saldo ? 700 : 400 }}>
                      {c.sinValor && <span title="Tiene un plan sin valor" style={{ marginRight: '4px' }}>⚠</span>}{c.saldo ? pesos(c.saldo) : '$0'}
                    </td>
                  </>}
                  <td style={{ ...td, fontWeight: 800, color: c.utilidad < 0 ? '#dc2626' : '#16a34a' }}>{pesos(c.utilidad)}</td>
                </tr>,
              ]
              if (expandido === c.id) filas.push(<tr key={c.id + '-d'}><td colSpan={cols} style={{ padding: '6px 16px 14px', background: '#f8fafc', borderTop: '1px solid #e5e7eb' }}>{detalleCliente(c)}</td></tr>)
              return filas
            })}
            <tr style={{ background: TEAL_LIGHT, fontWeight: 800 }}>
              <td style={{ ...td, textAlign: 'left', color: TEAL_DARK }}>TOTAL ({lista.length} clientes)</td>
              <td style={td} />
              <td style={{ ...td, textAlign: 'center' }}>{conProf ? sum('clasesConProfesor') : ''}</td>
              <td style={{ ...td, textAlign: 'center', color: '#dc2626' }}>{sum('inasistencias')}</td>
              {conProf ? <>
                <td style={{ ...td, color: '#7c3aed' }}>{pesos(sum('consumido'))}</td>
                <td style={{ ...td, color: '#dc2626' }}>{pesos(sum('honorarios'))}</td>
              </> : <>
                <td style={{ ...td, color: '#7c3aed' }}>{pesos(sum('comprado'))}</td>
                <td style={{ ...td, color: '#16a34a' }}>{pesos(sum('pagado'))}</td>
                <td style={{ ...td, color: '#dc2626' }}>{pesos(sum('saldo'))}</td>
              </>}
              <td style={{ ...td, color: sum('utilidad') < 0 ? '#dc2626' : '#16a34a' }}>{pesos(sum('utilidad'))}</td>
            </tr>
          </tbody>
        </table>
        <p style={{ fontSize: '12px', color: '#64748b', margin: 0, padding: '8px 12px', borderTop: '1px solid #f1f5f9', lineHeight: 1.6 }}>
          {conProf
            ? 'Solo las clases de este profesor en el año. Utilidad = valor consumido de sus clases − sus honorarios.'
            : <><b>Clases</b>: dadas / contratadas de sus planes. <b>Comprado, Pagado y Saldo</b>: planes que empezaron en {anio}. <b>Utilidad</b>: de las clases dadas en {anio}. No incluye talleres.</>}
        </p>
      </div>
    )
  }

  function detalleCliente(c: FilaCliente) {
    const th: React.CSSProperties = { padding: '6px 8px', fontSize: '11px', fontWeight: 700, color: '#64748b', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid #e5e7eb' }
    const td: React.CSSProperties = { padding: '6px 8px', fontSize: '12px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: '1px solid #f1f5f9' }
    return (
      <div style={{ fontSize: '12px' }}>
        {c.planes.length > 0 && <>
          <p style={{ margin: '8px 0 4px', fontWeight: 700, color: TEAL_DARK }}>Planes</p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', background: 'white', borderRadius: '8px' }}>
              <thead><tr>
                <th style={{ ...th, textAlign: 'left' }}>Plan</th><th style={{ ...th, textAlign: 'left' }}>Periodo</th><th style={{ ...th, textAlign: 'left' }}>Profesor(es)</th>
                <th style={{ ...th, textAlign: 'center' }}>Clases</th><th style={th}>Valor</th><th style={th}>Pagado</th>
                <th style={th}>Consumido {anio}</th><th style={th}>Honorarios {anio}</th><th style={th}>Utilidad {anio}</th>
              </tr></thead>
              <tbody>
                {c.planes.map(p => (
                  <tr key={p.id}>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>
                      <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: p.estado === 'activo' ? '#16a34a' : '#dc2626', marginRight: '6px' }} />{p.plan}
                    </td>
                    <td style={{ ...td, textAlign: 'left', color: '#64748b' }}>{p.inicio || '—'} → {p.fin || '—'}</td>
                    <td style={{ ...td, textAlign: 'left', color: '#475569' }}>{p.profesores}</td>
                    <td style={{ ...td, textAlign: 'center', color: p.dadas > p.total ? '#dc2626' : undefined, fontWeight: p.dadas > p.total ? 700 : 400 }}
                      title={p.dadas > p.total ? 'Este plan tiene más clases tomadas que las contratadas: revisar en Clientes' : 'Clases tomadas (con fracción por duración) / clases del plan'}>
                      {p.dadas.toLocaleString('es-CO', { maximumFractionDigits: 2 })}/{p.total}{p.dadas > p.total ? ' ⚠' : ''}
                    </td>
                    <td style={{ ...td, color: p.valor ? '#7c3aed' : '#b45309' }}>{p.valor ? pesos(p.valor) : '⚠ sin valor'}</td>
                    <td style={{ ...td, color: '#16a34a' }}>{pesos(p.pagado)}</td>
                    <td style={td}>{pesos(p.consumido)}</td>
                    <td style={{ ...td, color: '#dc2626' }}>{pesos(p.honorarios)}</td>
                    <td style={{ ...td, fontWeight: 700, color: p.utilidad < 0 ? '#dc2626' : '#16a34a' }}>{pesos(p.utilidad)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>}
        {c.talleres.length > 0 && <>
          <p style={{ margin: '10px 0 4px', fontWeight: 700, color: '#7c3aed' }}>Talleres</p>
          <table style={{ borderCollapse: 'collapse', background: 'white', borderRadius: '8px' }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>Taller</th><th style={{ ...th, textAlign: 'left' }}>Periodo</th><th style={th}>Valor</th><th style={th}>Pagado</th></tr></thead>
            <tbody>
              {c.talleres.map(t => (
                <tr key={t.id}>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{t.nombre}</td>
                  <td style={{ ...td, textAlign: 'left', color: '#64748b' }}>{t.inicio || '—'} → {t.fin || '—'}</td>
                  <td style={{ ...td, color: t.valor ? '#7c3aed' : '#b45309' }}>{t.valor ? pesos(t.valor) : '⚠ sin valor'}</td>
                  <td style={{ ...td, color: '#16a34a' }}>{pesos(t.pagado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>}
      </div>
    )
  }
}

// src/pages/ModalInasistencia.tsx
// Inicio → "Inasistencias pendientes": resolver el honorario de una inasistencia ahí mismo,
// sin buscar la clase en Horarios. Misma regla que Horarios: 0%, 50% o 100% de la tarifa del profesor
// (profesor_tarifas por profesor, duración y modalidad). Queda en Auditoría.
// Muestra la agenda del profesor ese día (clases y talleres) para saber si viajó solo por esta clase.

import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { auditar } from '../auditoria'
import { resolverInasistenciaATiempo } from '../utils/inasistencias'

const fondo = { position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }
const caja = { background: 'white', borderRadius: '16px', padding: '20px', width: '100%', maxWidth: '400px', maxHeight: '90vh', overflowY: 'auto' as const, boxShadow: '0 10px 30px rgba(0,0,0,0.2)', textAlign: 'left' as const }
const NARANJA = '#c2410c'

function minutos(h: string) { const [a, b] = (h || '0:0').split(':').map(Number); return a * 60 + (b || 0) }
function nombreCli(c: any) { return c?.nombre || `${c?.nombres || ''} ${c?.apellidos || ''}`.trim() || '—' }

type Bloque = { id: string; hora: string; dur: number; tipo: 'Clase' | 'Taller'; quien: string; sede: string; estado: string; esEsta?: boolean }
const DICTADA = ['dada', 'confirmada']
const ESTADO_TXT: Record<string, [string, string]> = {
  dada: ['Dada', '#166534'], confirmada: ['Confirmada', '#1d4ed8'], programada: ['Programada', '#64748b'], cancelada: ['Cancelada', '#991b1b'],
}

function pesos(n: number) { return '$' + Math.round(n).toLocaleString('es-CO') }
function hora12(h: string) {
  if (!h) return '—'
  const [hh, mm] = h.split(':').map(Number)
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a.m.' : 'p.m.'}`
}

export default function ModalInasistencia({ clase, onCerrar, onResuelta }: {
  clase: any; onCerrar: () => void; onResuelta: () => void
}) {
  const [tarifa, setTarifa] = useState<number | null>(null)   // null = cargando, 0 = sin tarifa
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const [agenda, setAgenda] = useState<Bloque[] | null>(null)

  const cliente = clase.contratos?.clientes
  const nombreC = cliente?.nombre || `${cliente?.nombres || ''} ${cliente?.apellidos || ''}`.trim() || '—'
  const fechaTxt = new Date(clase.fecha + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })

  // Agenda del profesor ese día: sus otras clases + sesiones de taller registradas
  useEffect(() => {
    const profId = clase.profesores?.id
    if (!profId) { setAgenda([]); return }
    const sedeEsta = clase.salones?.sedes?.nombre || ''
    Promise.all([
      supabase.from('clases').select('id, hora, duracion_min, estado, contratos(clientes(nombre, nombres, apellidos)), salones(nombre, sedes(nombre))')
        .eq('profesor_id', profId).eq('fecha', clase.fecha).neq('id', clase.id).neq('estado', 'aplazada'),
      supabase.from('taller_sesiones').select('id, hora, estado, profesor_id, talleres(nombre, hora, duracion_min, profesor_id, salones(nombre, sedes(nombre)))')
        .eq('fecha', clase.fecha),
    ]).then(([cl, ts]) => {
      const bloques: Bloque[] = [{ id: clase.id, hora: clase.hora, dur: Number(clase.duracion_min || 60), tipo: 'Clase', quien: nombreC, sede: sedeEsta, estado: 'cancelada', esEsta: true }]
      ;(cl.data || []).forEach((c: any) => bloques.push({
        id: c.id, hora: c.hora, dur: Number(c.duracion_min || 60), tipo: 'Clase', quien: nombreCli(c.contratos?.clientes),
        sede: c.salones?.sedes?.nombre || '', estado: c.estado,
      }))
      ;(ts.data || []).filter((t: any) => (t.profesor_id || t.talleres?.profesor_id) === profId).forEach((t: any) => bloques.push({
        id: t.id, hora: t.hora || t.talleres?.hora, dur: Number(t.talleres?.duracion_min || 60), tipo: 'Taller', quien: t.talleres?.nombre || '—',
        sede: t.talleres?.salones?.sedes?.nombre || '', estado: t.estado,
      }))
      bloques.sort((a, b) => minutos(a.hora) - minutos(b.hora))
      setAgenda(bloques)
    })
  }, [clase])

  useEffect(() => {
    const profId = clase.profesores?.id
    if (!profId || !clase.duracion_min) { setTarifa(0); return }
    supabase.from('profesor_tarifas').select('valor')
      .eq('profesor_id', profId).eq('duracion_min', clase.duracion_min).eq('modalidad', clase.modalidad || 'presencial')
      .maybeSingle()
      .then(({ data }) => setTarifa(data ? Number(data.valor) : 0))
  }, [clase])

  async function resolver(pct: number) {
    if (!tarifa && pct !== 0) return
    const valor = Math.round((tarifa || 0) * pct / 100)
    setGuardando(true); setError('')
    // 0% = en realidad canceló a tiempo: tampoco le cuenta al cliente
    if (pct === 0) {
      const err = await resolverInasistenciaATiempo(clase.id, 'Inicio', { cliente: nombreC, fecha: clase.fecha, profesor: clase.profesores?.nombre || '—' })
      setGuardando(false)
      if (err) { setError(err); if (err.includes('otra persona')) onResuelta(); return }
      onResuelta(); return
    }
    // Solo se guarda si sigue pendiente (evita pisar lo que otra persona ya resolvió)
    const { data, error: e } = await supabase.from('clases').update({ honorario_valor: valor })
      .eq('id', clase.id).is('honorario_valor', null).select('id')
    if (e) { setGuardando(false); setError('No se pudo guardar: ' + e.message); return }
    if (!data || data.length === 0) { setGuardando(false); setError('Esta inasistencia ya fue resuelta por otra persona.'); onResuelta(); return }
    auditar('resolver_inasistencia', 'clases', clase.id, {
      cliente: nombreC, fecha: clase.fecha, profesor: clase.profesores?.nombre || '—', porcentaje: pct, honorario: valor, origen: 'Inicio',
    })
    setGuardando(false)
    onResuelta()
  }

  return (
    <div onClick={() => !guardando && onCerrar()} style={fondo}>
      <div onClick={e => e.stopPropagation()} style={caja}>
        <p style={{ margin: '0 0 2px', fontSize: '16px', fontWeight: 700, color: '#1a1a1a' }}>Resolver inasistencia</p>
        <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#4b5563', lineHeight: 1.6 }}>
          <b>{nombreC}</b>{clase.contratos?.instrumentos?.nombre ? ` · ${clase.contratos.instrumentos.nombre}` : ''}<br />
          {fechaTxt.charAt(0).toUpperCase() + fechaTxt.slice(1)} · {hora12(clase.hora)} · {clase.duracion_min || '—'} min<br />
          Profesor: {clase.profesores?.nombre || '—'}
        </p>
        {(clase.cancelado_tarde || clase.motivo_cancelacion) && (
          <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#92400e', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px', padding: '8px 10px' }}>
            {clase.cancelado_tarde ? 'Cancelación tarde. ' : ''}{clase.motivo_cancelacion ? `Motivo: ${clase.motivo_cancelacion}` : ''}
          </p>
        )}
        {clase.inasistencia_perdonada && (
          <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#854d0e', background: '#fefce8', borderRadius: '8px', padding: '8px 10px' }}>✓ Esta inasistencia está marcada como perdonada al cliente.</p>
        )}

        {/* Agenda del profesor ese día */}
        <div style={{ margin: '0 0 14px', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
          <p style={{ margin: 0, padding: '8px 10px', fontSize: '12px', fontWeight: 700, color: '#334155', background: '#f8fafc' }}>
            📅 Agenda de {clase.profesores?.nombre || 'el profesor'} ese día
          </p>
          {agenda === null ? <p style={{ margin: 0, padding: '8px 10px', fontSize: '12px', color: '#94a3b8' }}>Cargando…</p> : (() => {
            const esta = agenda.find(b => b.esEsta)!
            const ini = minutos(esta.hora), fin = ini + esta.dur
            const otras = agenda.filter(b => !b.esEsta && DICTADA.includes(b.estado))
            const mismaSede = otras.filter(b => b.sede === esta.sede)
            const antes = mismaSede.filter(b => minutos(b.hora) + b.dur <= ini).pop()
            const despues = mismaSede.find(b => minutos(b.hora) >= fin)
            const resumen = otras.length === 0
              ? ['Esta era su única clase del día: viajó solo por ella.', '#991b1b', '#fef2f2']
              : mismaSede.length === 0
                ? [`Ese día dictó ${otras.length} clase${otras.length !== 1 ? 's' : ''}, pero en otra sede.`, '#92400e', '#fffbeb']
                : [`Ese día dictó ${mismaSede.length} clase${mismaSede.length !== 1 ? 's' : ''} más en esta sede`
                    + (antes ? ` · antes: termina ${hora12(String(Math.floor((minutos(antes.hora) + antes.dur) / 60)) + ':' + String((minutos(antes.hora) + antes.dur) % 60))} (${ini - minutos(antes.hora) - antes.dur} min libres)` : '')
                    + (despues ? ` · después: ${hora12(despues.hora)} (${minutos(despues.hora) - fin} min libres)` : '')
                    + '.', '#166534', '#f0fdf4']
            return <>
              {agenda.map(b => {
                const st = b.esEsta ? ['Inasistencia', NARANJA] : (ESTADO_TXT[b.estado] || [b.estado, '#64748b'])
                return (
                  <div key={b.id} style={{ display: 'flex', gap: '8px', padding: '6px 10px', fontSize: '12px', borderTop: '1px solid #f1f5f9',
                    background: b.esEsta ? '#fff7ed' : 'white', opacity: !b.esEsta && !DICTADA.includes(b.estado) ? 0.55 : 1 }}>
                    <span style={{ width: '62px', flexShrink: 0, fontWeight: 700, color: '#334155' }}>{hora12(b.hora)}</span>
                    <span style={{ flex: 1, minWidth: 0, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.tipo === 'Taller' ? '🎵 ' : ''}{b.quien} · {b.dur} min{b.sede ? ` · ${b.sede}` : ''}
                    </span>
                    <span style={{ flexShrink: 0, fontWeight: 700, color: st[1] }}>{st[0]}</span>
                  </div>
                )
              })}
              <p style={{ margin: 0, padding: '8px 10px', fontSize: '12px', fontWeight: 600, color: resumen[1], background: resumen[2], borderTop: '1px solid #f1f5f9' }}>{resumen[0]}</p>
            </>
          })()}
        </div>

        <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: 700, color: NARANJA }}>💰 ¿Cuánto se le paga al profesor por esta clase?</p>
        {tarifa === null ? <p style={{ fontSize: '13px', color: '#94a3b8' }}>Cargando tarifa…</p>
          : (
            <div style={{ display: 'flex', gap: '8px', marginBottom: '4px' }}>
              {(tarifa === 0 ? [0] : [0, 50, 100]).map(pct => (
                <button key={pct} disabled={guardando} onClick={() => resolver(pct)}
                  style={{ flex: 1, padding: '12px 8px', borderRadius: '10px', cursor: 'pointer', fontSize: '14px', fontWeight: 700,
                    border: `2px solid ${NARANJA}`, background: pct === 100 ? NARANJA : 'white', color: pct === 100 ? 'white' : NARANJA, opacity: guardando ? 0.6 : 1 }}>
                  {pct}%<br /><span style={{ fontSize: '12px', fontWeight: 600 }}>{pesos(tarifa * pct / 100)}</span>
                </button>
              ))}
            </div>
          )}
        {tarifa === 0 && (
          <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#991b1b', background: '#fef2f2', borderRadius: '8px', padding: '8px 10px' }}>
            Este profesor no tiene tarifa registrada para {clase.duracion_min || '—'} min ({clase.modalidad || 'presencial'}). Para pagar 50% o 100%, regístrala en Profesores.
          </p>
        )}
        <p style={{ margin: '8px 0 12px', fontSize: '11px', color: '#64748b' }}>
          <b>0%</b> = en realidad canceló a tiempo: no se le paga al profesor y al cliente no le cuenta la clase.<br />
          <b>50% / 100%</b> = la clase sí cuenta en el plan del cliente. Para perdonársela, marca como cortesía su siguiente clase dada (en Horarios).
        </p>
        {error && <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>{error}</p>}
        <button disabled={guardando} onClick={onCerrar}
          style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1px solid #d1d5db', background: 'white', color: '#374151', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}>
          {guardando ? 'Guardando…' : 'Cerrar'}
        </button>
      </div>
    </div>
  )
}

// src/pages/ModalesTaller.tsx
// Ventanas compartidas para inscripciones a talleres (Inicio y Clientes):
//  - ModalValorInscripcion: poner o cambiar el valor acordado (con motivo).
//  - ModalPagoTaller: registrar un pago.
//  - ModalRenovarTaller: renovar una inscripción vencida (Inicio → Talleres → Vencidos).
// Ambas usan las funciones únicas de utils/accionesTaller (auditadas).

import { useState } from 'react'
import { supabase } from '../supabase'
import { auditar } from '../auditoria'
import { formatPesos } from '../utils/saldoPlan'
import { METODOS_PAGO, hoyLocal } from '../utils/accionesPago'
import { registrarPagoTaller, editarValorInscripcion } from '../utils/accionesTaller'
import { precioTallerMensual } from '../utils/preciosTaller'

export type InscripcionResumen = {
  id: string; cliente: string; taller: string; esVacacional: boolean
  numSesiones: number; valor: number; pagado: number; nota?: string | null
}

const fondo = { position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }
const caja = { background: 'white', borderRadius: '16px', padding: '20px', width: '100%', maxWidth: '380px', maxHeight: '90vh', overflowY: 'auto' as const, boxShadow: '0 10px 30px rgba(0,0,0,0.2)', textAlign: 'left' as const }
const campo = { width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: '10px', fontSize: '15px', boxSizing: 'border-box' as const, background: 'white' }
const etiqueta = { display: 'block', margin: '0 0 4px', fontSize: '12px', fontWeight: 700, color: '#475569', textAlign: 'left' as const }

function Botones({ guardando, onCancelar, onGuardar, texto, color }: { guardando: boolean; onCancelar: () => void; onGuardar: () => void; texto: string; color: string }) {
  return (
    <div style={{ display: 'flex', gap: '10px' }}>
      <button disabled={guardando} onClick={onCancelar}
        style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid #d1d5db', background: 'white', color: '#374151', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}>
        Cancelar
      </button>
      <button disabled={guardando} onClick={onGuardar}
        style={{ flex: 1, padding: '11px', borderRadius: '10px', border: 'none', background: color, color: 'white', fontSize: '14px', fontWeight: 700, cursor: 'pointer', opacity: guardando ? 0.6 : 1 }}>
        {guardando ? 'Guardando...' : texto}
      </button>
    </div>
  )
}

export function ModalValorInscripcion({ ins, color = '#7c3aed', onCerrar, onGuardado }: {
  ins: InscripcionResumen; color?: string; onCerrar: () => void; onGuardado: (mensaje: string) => void
}) {
  const lista = ins.esVacacional ? 0 : precioTallerMensual(ins.numSesiones)
  const [valor, setValor] = useState(ins.valor > 0 ? String(ins.valor) : lista > 0 ? String(lista) : '')
  const [nota, setNota] = useState(ins.nota || '')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const v = Number(valor || 0)
  const conDescuento = lista > 0 && v > 0 && v !== lista

  async function guardar() {
    if (!(v > 0)) { setError('Ingresa un valor mayor a 0.'); return }
    setGuardando(true); setError('')
    const r = await editarValorInscripcion(ins.id, v, nota)
    setGuardando(false)
    if (!r.ok) { setError(r.mensaje); return }
    onGuardado(r.mensaje)
  }

  return (
    <div onClick={() => !guardando && onCerrar()} style={fondo}>
      <div onClick={e => e.stopPropagation()} style={caja}>
        <p style={{ margin: '0 0 2px', fontSize: '16px', fontWeight: 700, color: '#1a1a1a' }}>{ins.valor > 0 ? 'Editar valor' : 'Poner valor'}</p>
        <p style={{ margin: '0 0 14px', fontSize: '13px', color: '#4b5563', lineHeight: 1.5 }}>
          {ins.cliente} · {ins.taller}<br />
          {ins.esVacacional ? 'Taller vacacional' : `${ins.numSesiones} clases · precio de lista ${formatPesos(lista)}`}
          {ins.pagado > 0 && <> · pagado {formatPesos(ins.pagado)}</>}
        </p>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Valor acordado</label>
          <input type="number" inputMode="numeric" min="0" value={valor} onChange={e => setValor(e.target.value)} style={campo} />
          {v > 0 && <p style={{ margin: '3px 0 0', fontSize: '12px', color: conDescuento ? '#b45309' : '#64748b' }}>
            {formatPesos(v)}{conDescuento ? ` · distinto al precio de lista (${formatPesos(lista)})` : ''}
          </p>}
        </div>
        <div style={{ marginBottom: '14px' }}>
          <label style={etiqueta}>Motivo (opcional)</label>
          <input type="text" value={nota} placeholder="Ej. Descuento hermanos, antigüedad…" onChange={e => setNota(e.target.value)} style={campo} />
        </div>
        {error && <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>{error}</p>}
        <Botones guardando={guardando} onCancelar={onCerrar} onGuardar={guardar} texto="Guardar valor" color={color} />
      </div>
    </div>
  )
}

export function ModalPagoTaller({ ins, color = '#7c3aed', onCerrar, onGuardado }: {
  ins: InscripcionResumen; color?: string; onCerrar: () => void; onGuardado: (mensaje: string) => void
}) {
  const saldo = Math.max(ins.valor - ins.pagado, 0)
  const [form, setForm] = useState({ monto: saldo > 0 ? String(saldo) : '', metodo: '', fecha: hoyLocal(), notas: '' })
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const monto = Number(form.monto || 0)

  async function guardar() {
    if (!(monto > 0)) { setError('Ingresa un monto mayor a 0.'); return }
    if (!form.metodo) { setError('Selecciona la cuenta del pago.'); return }
    if (!form.fecha) { setError('Selecciona la fecha del pago.'); return }
    setGuardando(true); setError('')
    const r = await registrarPagoTaller({ inscripcionId: ins.id, monto, metodo: form.metodo, fecha: form.fecha, notas: form.notas })
    setGuardando(false)
    if (!r.ok) { setError(r.mensaje); return }
    onGuardado(r.mensaje)
  }

  return (
    <div onClick={() => !guardando && onCerrar()} style={fondo}>
      <div onClick={e => e.stopPropagation()} style={caja}>
        <p style={{ margin: '0 0 2px', fontSize: '16px', fontWeight: 700, color: '#1a1a1a' }}>Registrar pago</p>
        <p style={{ margin: '0 0 14px', fontSize: '13px', color: '#4b5563', lineHeight: 1.5 }}>
          {ins.cliente} · {ins.taller}<br />
          Valor {formatPesos(ins.valor)} · Pagado {formatPesos(ins.pagado)} · <b>Saldo {formatPesos(saldo)}</b>
        </p>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Monto</label>
          <input type="number" inputMode="numeric" min="0" value={form.monto} onChange={e => setForm(f => ({ ...f, monto: e.target.value }))} style={campo} />
          {monto > 0 && <p style={{ margin: '3px 0 0', fontSize: '12px', color: monto > saldo ? '#b45309' : '#64748b' }}>
            {formatPesos(monto)}{monto > saldo ? ' · supera el saldo pendiente' : ''}
          </p>}
        </div>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Cuenta</label>
          <select value={form.metodo} onChange={e => setForm(f => ({ ...f, metodo: e.target.value }))} style={campo}>
            <option value="" disabled>Selecciona la cuenta...</option>
            {METODOS_PAGO.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Fecha del pago</label>
          <input type="date" value={form.fecha} onChange={e => setForm(f => ({ ...f, fecha: e.target.value }))} style={campo} />
        </div>
        <div style={{ marginBottom: '14px' }}>
          <label style={etiqueta}>Notas (opcional)</label>
          <input type="text" value={form.notas} placeholder="Ej. Pago conjunto hermanas" onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} style={campo} />
        </div>
        {error && <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>{error}</p>}
        <Botones guardando={guardando} onCancelar={onCerrar} onGuardar={guardar} texto="Registrar pago" color={color} />
      </div>
    </div>
  )
}


// ── Renovar inscripción ─────────────────────────────────────────────────────
// Igual que "Renovar taller" en Clientes, pero dejando elegir la fecha de inicio y el valor.
// Crea la inscripción nueva (activa, sin pagos → aparece en Pendientes y Vigentes) y archiva la vencida.

function fechaISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Fecha de la última sesión: la N-ésima vez que cae el día del taller desde la fecha de inicio. */
function fechaFinTaller(fechaInicio: string, diaSemana: string, numSesiones: number): string {
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  const objetivo = dias.indexOf((diaSemana || '').toLowerCase().replace('miercoles', 'miércoles').replace('sabado', 'sábado'))
  const d = new Date(fechaInicio + 'T12:00:00')
  if (objetivo < 0) { d.setDate(d.getDate() + numSesiones * 7 - 1); return fechaISO(d) }
  let n = 0
  for (let i = 0; i < numSesiones * 7 + 7; i++) {
    if (d.getDay() === objetivo && ++n === numSesiones) return fechaISO(d)
    d.setDate(d.getDate() + 1)
  }
  return fechaISO(d)
}

export type InscripcionRenovar = InscripcionResumen & { tallerId: string; clienteId: string; inicio: string; fin: string; dia: string }

export function ModalRenovarTaller({ ins, color = '#7c3aed', onCerrar, onGuardado }: {
  ins: InscripcionRenovar; color?: string; onCerrar: () => void; onGuardado: (mensaje: string) => void
}) {
  const siguiente = (() => {
    if (!ins.fin) return hoyLocal()
    const d = new Date(ins.fin + 'T12:00:00'); d.setDate(d.getDate() + 1); return fechaISO(d)
  })()
  const lista = precioTallerMensual(ins.numSesiones)
  const [inicio, setInicio] = useState(siguiente)
  const [valor, setValor] = useState(String(ins.valor > 0 ? ins.valor : lista))
  const [nota, setNota] = useState(ins.nota || '')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const v = Number(valor || 0)
  const fin = inicio ? fechaFinTaller(inicio, ins.dia, ins.numSesiones) : ''

  async function guardar() {
    if (!inicio) { setError('Elige la fecha de inicio.'); return }
    if (!(v > 0)) { setError('Ingresa un valor mayor a 0.'); return }
    setGuardando(true); setError('')
    // Evita renovar dos veces: ¿ya tiene una inscripción más nueva en este taller?
    const { data: nuevas } = await supabase.from('taller_inscripciones').select('id')
      .eq('cliente_id', ins.clienteId).eq('taller_id', ins.tallerId).gt('fecha_inicio', ins.inicio).neq('id', ins.id).limit(1)
    if (nuevas && nuevas.length > 0) { setGuardando(false); setError('Este estudiante ya tiene una inscripción más nueva en este taller.'); return }
    const { data: creada, error: e1 } = await supabase.from('taller_inscripciones').insert({
      taller_id: ins.tallerId, cliente_id: ins.clienteId,
      mes: inicio.substring(0, 7) + '-01', fecha_inicio: inicio, fecha_fin: fin,
      num_sesiones: ins.numSesiones, valor_plan: v, valor_nota: nota.trim() || null,
      valor_pagado: 0, total_pagado: 0, saldo: v, estado: 'activo',
    }).select('id').single()
    if (e1) { setGuardando(false); setError('No se pudo renovar: ' + e1.message); return }
    await supabase.from('taller_inscripciones').update({ estado: 'archivado' }).eq('id', ins.id)
    auditar('renovar_inscripcion_taller', 'taller_inscripciones', ins.id, {
      cliente: ins.cliente, taller: ins.taller, nueva_inscripcion: creada?.id, fecha_inicio: inicio, fecha_fin: fin, valor: v, origen: 'Inicio → Vencidos',
    })
    setGuardando(false)
    onGuardado(`✓ Inscripción renovada. Ya aparece en Pendientes.`)
  }

  return (
    <div onClick={() => !guardando && onCerrar()} style={fondo}>
      <div onClick={e => e.stopPropagation()} style={caja}>
        <p style={{ margin: '0 0 2px', fontSize: '16px', fontWeight: 700, color: '#1a1a1a' }}>🔄 Renovar inscripción</p>
        <p style={{ margin: '0 0 14px', fontSize: '13px', color: '#4b5563', lineHeight: 1.5 }}>
          {ins.cliente} · {ins.taller}<br />
          {ins.numSesiones} clases · precio de lista {formatPesos(lista)}
        </p>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Fecha de inicio</label>
          <input type="date" value={inicio} onChange={e => setInicio(e.target.value)} style={campo} />
          {fin && <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#64748b' }}>Última clase: {fin}</p>}
        </div>
        <div style={{ marginBottom: '12px' }}>
          <label style={etiqueta}>Valor acordado</label>
          <input type="number" inputMode="numeric" min="0" value={valor} onChange={e => setValor(e.target.value)} style={campo} />
          {v > 0 && <p style={{ margin: '3px 0 0', fontSize: '12px', color: v !== lista ? '#b45309' : '#64748b' }}>
            {formatPesos(v)}{v !== lista ? ` · distinto al precio de lista (${formatPesos(lista)})` : ''}
          </p>}
        </div>
        <div style={{ marginBottom: '14px' }}>
          <label style={etiqueta}>Motivo del valor (opcional)</label>
          <input type="text" value={nota} placeholder="Ej. Descuento hermanos" onChange={e => setNota(e.target.value)} style={campo} />
        </div>
        {error && <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>{error}</p>}
        <Botones guardando={guardando} onCancelar={onCerrar} onGuardar={guardar} texto="Renovar" color={color} />
      </div>
    </div>
  )
}

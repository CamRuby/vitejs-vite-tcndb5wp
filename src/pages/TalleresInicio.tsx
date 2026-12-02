// src/pages/TalleresInicio.tsx
// Inicio → Talleres, con 3 pestañas (todo desde el 1 jun 2026):
//   1. Pendientes  → inscripciones con saldo o sin valor (TalleresSinPago)
//   1c. Vencidos   → inscripciones con fecha de fin en el último mes (TalleresSinPago modo="vencidos")
//   1b. Vigentes   → todas las inscripciones activas vigentes hoy, incl. vacacionales (TalleresSinPago modo="vigentes")
//   2. Por cliente → historial de un cliente: inscripciones, sesiones y pagos
//   3. Por taller  → talleres por última sesión; utilidad por mes (utils/utilidadTalleres)

import { useState } from 'react'
import SeccionInicio from './SeccionInicio'
import TalleresSinPago from './TalleresSinPago'
import TalleresPorCliente from './TalleresPorCliente'
import TalleresPorTaller from './TalleresPorTaller'

export const COLORES_TALLER = { header: '#6d28d9', headerBg: '#f5f3ff', border: '#ddd6fe' }

type Pestana = 'pendientes' | 'vigentes' | 'vencidos' | 'cliente' | 'taller'

export default function TalleresInicio({ esMovil }: { esMovil: boolean }) {
  const [pestana, setPestana] = useState<Pestana>('pendientes')
  const [pendientes, setPendientes] = useState<number | null>(null)
  const [recarga, setRecarga] = useState(0) // al pagar/valorar en Vigentes, se recarga Pendientes
  const C = COLORES_TALLER
  const tabs: { id: Pestana; txt: string }[] = [
    { id: 'pendientes', txt: 'Pendientes' },
    { id: 'vigentes', txt: 'Vigentes' },
    { id: 'vencidos', txt: 'Vencidos' },
    { id: 'cliente', txt: 'Por cliente' },
    { id: 'taller', txt: 'Por taller' },
  ]
  return (
    <SeccionInicio titulo="Talleres" subtitulo={pendientes !== null ? `${pendientes} pendiente${pendientes !== 1 ? 's' : ''} de pago` : undefined}
      colores={C} esMovil={esMovil} anchoCompleto cantidad={pendientes}>
      <div style={{ display: 'flex', gap: '4px', padding: '10px 16px 0', borderBottom: `1px solid ${C.border}` }}>
        {tabs.map(t => {
          const activo = t.id === pestana
          return (
            <button key={t.id} onClick={() => setPestana(t.id)}
              style={{ flex: esMovil ? 1 : 'none', padding: '8px 14px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', background: 'transparent',
                border: 'none', borderBottom: `3px solid ${activo ? C.header : 'transparent'}`, color: activo ? C.header : '#94a3b8', marginBottom: '-1px' }}>
              {t.txt}
            </button>
          )
        })}
      </div>
      {/* Pendientes se mantiene montada para conservar el conteo */}
      <div style={{ display: pestana === 'pendientes' ? 'block' : 'none' }}>
        <TalleresSinPago key={recarga} esMovil={esMovil} onCantidad={setPendientes} />
      </div>
      {pestana === 'vigentes' && <TalleresSinPago esMovil={esMovil} modo="vigentes" onCambio={() => setRecarga(r => r + 1)} />}
      {pestana === 'vencidos' && <TalleresSinPago esMovil={esMovil} modo="vencidos" onCambio={() => setRecarga(r => r + 1)} />}
      {pestana === 'cliente' && <TalleresPorCliente esMovil={esMovil} />}
      {pestana === 'taller' && <TalleresPorTaller esMovil={esMovil} />}
    </SeccionInicio>
  )
}

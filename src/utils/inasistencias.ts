// src/utils/inasistencias.ts
// Resolver una inasistencia con honorario 0% = "en realidad canceló a tiempo".
// Regla (dic 2026): si al profesor no se le paga, al cliente tampoco le cuenta la clase.
//  - La clase pasa a "cancelación a tiempo" (cancelado_tarde = false, motivo 'cliente_tiempo').
//  - honorario_valor = 0 → deja de aparecer en "Inasistencias pendientes".
//  - Se recalcula clases_tomadas del plan con la misma regla de Clientes (recalcularClasesTomadas).
// Queda en Auditoría.

import { supabase } from '../supabase'
import { auditar } from '../auditoria'

/** Recalcula clases_tomadas de un plan a partir de sus clases reales. */
export async function recalcularTomadasPlan(contratoId: string) {
  const { data: plan } = await supabase.from('contratos').select('id, total_clases, clases_tomadas, duracion_min, estado').eq('id', contratoId).single()
  if (!plan) return
  const { data: clases } = await supabase.from('clases')
    .select('estado, es_cortesia, cancelado_por_academia, cancelado_tarde, duracion_min').eq('contrato_id', contratoId)
  if (!clases) return
  const durPlan = Number(plan.duracion_min) || 60
  let total = 0
  for (const c of clases) {
    const esInasistencia = c.estado === 'cancelada' && !c.cancelado_por_academia && c.cancelado_tarde
    if ((c.estado === 'dada' && !c.es_cortesia) || esInasistencia) {
      total = parseFloat((total + parseFloat(((Number(c.duracion_min) || durPlan) / durPlan).toFixed(4))).toFixed(4))
    }
  }
  if (Math.abs(total - Number(plan.clases_tomadas || 0)) < 0.001) return
  const upd: any = { clases_tomadas: total }
  const totalClases = Number(plan.total_clases || 0)
  if (totalClases > 0 && total >= totalClases) upd.estado = 'completado'
  else if (plan.estado === 'completado') upd.estado = 'activo'   // le devolvimos una clase: el plan vuelve a quedar abierto
  await supabase.from('contratos').update(upd).eq('id', contratoId)
}

/**
 * Marca la inasistencia como cancelación a tiempo con honorario $0.
 * Solo actúa si la clase sigue sin honorario (evita pisar lo que otra persona ya resolvió).
 * Devuelve un mensaje de error o null.
 */
export async function resolverInasistenciaATiempo(claseId: string, origen: string, detalle: Record<string, any> = {}): Promise<string | null> {
  const { data, error } = await supabase.from('clases')
    .update({ honorario_valor: 0, cancelado_tarde: false, motivo_cancelacion: 'cliente_tiempo' })
    .eq('id', claseId).is('honorario_valor', null).select('id, contrato_id')
  if (error) return 'No se pudo guardar: ' + error.message
  if (!data || data.length === 0) return 'Esta inasistencia ya fue resuelta por otra persona.'
  if (data[0].contrato_id) await recalcularTomadasPlan(data[0].contrato_id)
  auditar('inasistencia_a_tiempo', 'clases', claseId, { ...detalle, honorario: 0, porcentaje: 0, origen, cuenta_en_plan: false })
  return null
}

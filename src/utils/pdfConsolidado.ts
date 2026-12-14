// src/utils/pdfConsolidado.ts
// PDF del "Consolidado anual" para socios (dic 2026). Solo planes, las 3 sedes juntas. 7 páginas horizontales:
//   1. Resumen del año en 1 minuto   2. Ventas vs dinero recibido   3. Utilidad
//   4. Planes más vendidos           5. Clientes con más utilidad por sede
//   6. Utilidad por profesor         7. Glosario
// Devuelve la definición para pdfMake.createPdf(...). Las gráficas van como SVG (sin librerías).

import type { FilaSede, FilaVendidos, Serie } from './consolidado'

export type EntradaPdf = {
  anio: number
  generado: string                                  // "14 dic 2026"
  sedes: { id: string; nombre: string; color: string }[]
  filas: Record<string, FilaSede>                   // por sede (y 'sin_sede' si hay)
  activos: { porSede: Record<string, number>; total: number }
  vendidos: FilaVendidos[]
  meses: number[]                                   // meses con datos, en orden (p. ej. 5..11)
  mesesPromedio: number[]                           // meses completos (para promedios)
  mesParcial: number | null                         // mes en curso (va a medias)
  desde: string                                     // "1 jun 2026"
  topClientes: Record<string, { nombre: string; utilidad: number; consumido: number; plan: string }[]>  // por sede, ya ordenados
  profesores: { nombre: string; clases: number; consumido: number; honorarios: number; utilidad: number }[]  // ya ordenados
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const MESES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const TEAL = '#1a8a8a', TEAL_DARK = '#146f6f', TEAL_LIGHT = '#e8f5f5', GRIS = '#64748b', TINTA = '#1e293b'

// ── Formatos ─────────────────────────────────────────────────────────────────
export const pesosPdf = (n: number) => '$' + Math.round(n).toLocaleString('es-CO')
export function millones(n: number) {
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  if (a >= 1e6) return `${s}$${(a / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} M`
  if (a >= 1e3) return `${s}$${Math.round(a / 1e3).toLocaleString('es-CO')} mil`
  return `${s}$${Math.round(a)}`
}
const pct = (a: number, b: number) => b ? Math.round((a / b) * 100) : 0
const sumaMeses = (s: Serie, meses: number[]) => meses.reduce((t, m) => t + s[m], 0)
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')

// ── Gráficas SVG ─────────────────────────────────────────────────────────────
function svgLineas(series: { nombre: string; color: string; valores: Serie }[], meses: number[], parcial: number | null, W = 360, H = 190) {
  const L = 52, R = 10, T = 10, B = 24
  const vals = series.flatMap(s => meses.map(m => s.valores[m]))
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals)
  const x = (i: number) => L + (meses.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (meses.length - 1))
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min || 1))
  let g = ''
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e2e8f0" stroke-width="0.6"/>`
    g += `<text x="${L - 5}" y="${y(v) + 3}" font-size="8" text-anchor="end" fill="${GRIS}">${esc(millones(v))}</text>`
  }
  meses.forEach((m, i) => { g += `<text x="${x(i)}" y="${H - 8}" font-size="8.5" text-anchor="middle" fill="#475569">${MESES[m]}${m === parcial ? '*' : ''}</text>` })
  series.forEach(s => {
    g += `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${meses.map((m, i) => `${x(i)},${y(s.valores[m])}`).join(' ')}"/>`
    meses.forEach((m, i) => { g += `<circle cx="${x(i)}" cy="${y(s.valores[m])}" r="2.6" fill="white" stroke="${s.color}" stroke-width="1.5"/>` })
  })
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${g}</svg>`
}

function svgBarrasApiladas(filas: { etiqueta: string; partes: { valor: number; color: string }[] }[], W = 400) {
  const fila = 22, L = 78, R = 46
  const H = filas.length * fila + 6
  const max = Math.max(1, ...filas.map(f => f.partes.reduce((t, p) => t + p.valor, 0)))
  let g = ''
  filas.forEach((f, i) => {
    const yy = 4 + i * fila
    g += `<text x="${L - 6}" y="${yy + 11}" font-size="9" font-weight="bold" text-anchor="end" fill="#334155">${esc(f.etiqueta)}</text>`
    let xx = L
    const tot = f.partes.reduce((t, p) => t + p.valor, 0)
    f.partes.forEach(p => {
      const w = (p.valor / max) * (W - L - R)
      if (w > 0) g += `<rect x="${xx}" y="${yy}" width="${w}" height="15" fill="${p.color}"/>`
      xx += w
    })
    g += `<text x="${xx + 5}" y="${yy + 11}" font-size="9" font-weight="bold" fill="#334155">${tot}</text>`
  })
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${g}</svg>`
}

// ── Bloques reutilizables ────────────────────────────────────────────────────
const tituloPagina = (titulo: string, pregunta: string) => [
  { text: pregunta.toUpperCase(), fontSize: 9, bold: true, color: TEAL, characterSpacing: 1, margin: [0, 0, 0, 2] },
  { text: titulo, fontSize: 18, bold: true, color: TINTA, margin: [0, 0, 0, 12] },
]
const leyenda = (sedes: EntradaPdf['sedes']) => ({
  text: sedes.flatMap(s => [{ text: '■ ', color: s.color, fontSize: 11 }, { text: `${s.nombre}     `, color: '#475569', fontSize: 9 }]),
  margin: [0, 0, 0, 4],
})
const nota = (texto: any) => ({
  table: { widths: ['*'], body: [[{ text: texto, fontSize: 9, color: '#334155', lineHeight: 1.25, margin: [8, 6, 8, 6] }]] },
  layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0), vLineColor: () => TEAL, fillColor: () => '#f4fafa' },
  margin: [0, 8, 0, 0],
})
const tablaLayout = {
  hLineWidth: (i: number, node: any) => (i === 0 || i === node.table.body.length ? 0 : i === 1 ? 1 : 0.5),
  vLineWidth: () => 0,
  hLineColor: (i: number) => (i === 1 ? TEAL : '#e2e8f0'),
  paddingTop: () => 4, paddingBottom: () => 4, paddingLeft: () => 5, paddingRight: () => 5,
}
const th = (t: string, align = 'right') => ({ text: t, bold: true, fontSize: 8.5, color: TEAL_DARK, fillColor: TEAL_LIGHT, alignment: align })
const td = (t: string, extra: any = {}) => ({ text: t, fontSize: 9, alignment: 'right', color: TINTA, ...extra })

function tarjeta(etiqueta: string, valor: string, explicacion: string, color: string) {
  return {
    table: {
      widths: ['*'],
      body: [[{
        stack: [
          { text: etiqueta, fontSize: 9, bold: true, color: GRIS },
          { text: valor, fontSize: 22, bold: true, color, margin: [0, 2, 0, 2] },
          { text: explicacion, fontSize: 8.5, color: '#475569', lineHeight: 1.2 },
        ],
        margin: [10, 8, 10, 8],
      }]],
    },
    layout: { hLineWidth: () => 1, vLineWidth: () => 1, hLineColor: () => '#cfe5e5', vLineColor: () => '#cfe5e5', fillColor: () => 'white' },
  }
}

// ── Documento ────────────────────────────────────────────────────────────────
export function construirPdfConsolidado(E: EntradaPdf): any {
  const S = E.sedes.filter(s => E.filas[s.id])
  const F = (id: string) => E.filas[id]
  const total = (campo: keyof FilaSede) => S.reduce((t, s) => t + sumaMeses(F(s.id)[campo] as Serie, E.meses), 0)
  const serieTotal = (campo: keyof FilaSede): Serie => Array.from({ length: 12 }, (_, m) => S.reduce((t, s) => t + (F(s.id)[campo] as Serie)[m], 0))
  const prom = (s: Serie) => E.mesesPromedio.length ? sumaMeses(s, E.mesesPromedio) / E.mesesPromedio.length : 0

  const vendido = total('planesValor'), recibido = total('recibido'), planesN = total('planesN')
  const consumido = total('consumido'), honorarios = total('honorarios'), utilidad = total('utilidad'), adicionales = total('adicionales')
  const utilTotalSerie = serieTotal('utilidad')
  const margen = pct(utilidad, consumido)

  // Frases automáticas
  const mejorMes = E.meses.filter(m => m !== E.mesParcial).sort((a, b) => utilTotalSerie[b] - utilTotalSerie[a])[0]
  const sedeTop = [...S].sort((a, b) => sumaMeses(F(b.id).utilidad, E.meses) - sumaMeses(F(a.id).utilidad, E.meses))[0]
  const vendidosOrden = [...E.vendidos].sort((a, b) => Object.values(b.porSede).reduce((t, x) => t + x.n, 0) - Object.values(a.porSede).reduce((t, x) => t + x.n, 0))
  const planTop = vendidosOrden[0]
  const nPlanTop = planTop ? Object.values(planTop.porSede).reduce((t, x) => t + x.n, 0) : 0
  const destacados = [
    mejorMes !== undefined ? `El mejor mes fue ${MESES_LARGO[mejorMes]}, con ${millones(utilTotalSerie[mejorMes])} de utilidad.` : '',
    sedeTop ? `${sedeTop.nombre} dejó el ${pct(sumaMeses(F(sedeTop.id).utilidad, E.meses), utilidad)}% de la utilidad del año.` : '',
    planTop ? `El plan más vendido fue el de ${planTop.clave} (${nPlanTop} de ${planesN} planes, ${pct(nPlanTop, planesN)}%).` : '',
    `Entró el ${pct(recibido, vendido)}% de lo que se vendió (${millones(recibido)} de ${millones(vendido)}).`,
  ].filter(Boolean)

  const encabMeses = E.meses.map(m => th(`${MESES[m]}${m === E.mesParcial ? '*' : ''}`))
  const notaParcial = E.mesParcial !== null ? `* ${MESES_LARGO[E.mesParcial].charAt(0).toUpperCase() + MESES_LARGO[E.mesParcial].slice(1)} va en curso: sus cifras están incompletas y no entran en los promedios.` : ''

  // ── Página 1 ──
  const pag1 = [
    ...tituloPagina(`Consolidado anual ${E.anio}`, 'Resumen del año en 1 minuto'),
    {
      columns: [
        tarjeta('VALOR VENDIDO', millones(vendido), 'Lo que valen todos los planes que se vendieron.', '#7c3aed'),
        tarjeta('DINERO RECIBIDO', millones(recibido), 'La plata que realmente entró por planes.', '#16a34a'),
        tarjeta('UTILIDAD', millones(utilidad), `Lo que quedó después de pagar a los profesores. Margen: ${margen}%.`, TEAL_DARK),
      ], columnGap: 10, margin: [0, 0, 0, 10],
    },
    {
      columns: [
        tarjeta('PLANES VENDIDOS', planesN.toLocaleString('es-CO'), `Promedio: ${(prom(serieTotal('planesN'))).toLocaleString('es-CO', { maximumFractionDigits: 1 })} planes por mes.`, '#334155'),
        tarjeta('PLANES ACTIVOS EN EL AÑO', E.activos.total.toLocaleString('es-CO'), 'Planes distintos que tuvieron clases en el año.', '#334155'),
        tarjeta('UTILIDAD PROMEDIO POR MES', millones(prom(utilTotalSerie)), `Promedio de ${E.mesesPromedio.length} meses completos.`, TEAL_DARK),
      ], columnGap: 10, margin: [0, 0, 0, 12],
    },
    {
      columns: [
        {
          width: '42%',
          stack: [
            { text: 'Lo más importante', fontSize: 11, bold: true, color: TINTA, margin: [0, 0, 0, 6] },
            { ul: destacados.map(t => ({ text: t, fontSize: 9.5, color: '#334155', margin: [0, 0, 0, 5], lineHeight: 1.2 })), markerColor: TEAL },
          ],
        },
        {
          width: '*',
          stack: [
            { text: 'Por sede', fontSize: 11, bold: true, color: TINTA, margin: [0, 0, 0, 6] },
            {
              table: {
                headerRows: 1, widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto'],
                body: [
                  [th('Sede', 'left'), th('Planes'), th('Vendido'), th('Recibido'), th('Utilidad'), th('Margen')],
                  ...S.map(s => {
                    const f = F(s.id), u = sumaMeses(f.utilidad, E.meses), c = sumaMeses(f.consumido, E.meses)
                    return [
                      { text: s.nombre, fontSize: 9, bold: true, color: s.color },
                      td(sumaMeses(f.planesN, E.meses).toLocaleString('es-CO')), td(millones(sumaMeses(f.planesValor, E.meses))),
                      td(millones(sumaMeses(f.recibido, E.meses))), td(millones(u), { bold: true, color: TEAL_DARK }), td(`${pct(u, c)}%`),
                    ]
                  }),
                  [td('Total', { alignment: 'left', bold: true }), td(planesN.toLocaleString('es-CO'), { bold: true }), td(millones(vendido), { bold: true }),
                    td(millones(recibido), { bold: true }), td(millones(utilidad), { bold: true, color: TEAL_DARK }), td(`${margen}%`, { bold: true })],
                ],
              },
              layout: tablaLayout,
            },
          ],
        },
      ], columnGap: 20,
    },
  ]

  // ── Página 2 ──
  const pag2 = [
    ...tituloPagina(`Se vendieron ${millones(vendido)} y entraron ${millones(recibido)}`, '¿Cuánto vendimos y cuánta plata entró?'),
    leyenda(S),
    {
      columns: [
        { stack: [{ text: 'Valor de los planes vendidos, por mes', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 4] },
          { svg: svgLineas(S.map(s => ({ nombre: s.nombre, color: s.color, valores: F(s.id).planesValor })), E.meses, E.mesParcial) }] },
        { stack: [{ text: 'Dinero recibido, por mes', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 4] },
          { svg: svgLineas(S.map(s => ({ nombre: s.nombre, color: s.color, valores: F(s.id).recibido })), E.meses, E.mesParcial) }] },
      ], columnGap: 20, margin: [0, 4, 0, 10],
    },
    {
      table: {
        headerRows: 1, widths: ['*', 'auto', ...E.meses.map(() => 'auto'), 'auto', 'auto'],
        body: [
          [th('Sede', 'left'), th(''), ...encabMeses, th('Total'), th('Prom./mes')],
          ...S.flatMap(s => {
            const f = F(s.id)
            return [
              [{ text: s.nombre, fontSize: 9, bold: true, color: s.color, rowSpan: 2 }, td('Vendido', { color: GRIS, alignment: 'left' }),
                ...E.meses.map(m => td(millones(f.planesValor[m]))), td(millones(sumaMeses(f.planesValor, E.meses)), { bold: true }), td(millones(prom(f.planesValor)))],
              ['', td('Recibido', { color: GRIS, alignment: 'left' }),
                ...E.meses.map(m => td(millones(f.recibido[m]), { color: '#16a34a' })), td(millones(sumaMeses(f.recibido, E.meses)), { bold: true, color: '#16a34a' }), td(millones(prom(f.recibido)), { color: '#16a34a' })],
            ]
          }),
        ],
      },
      layout: tablaLayout,
    },
    nota([
      { text: '¿Por qué no son iguales? ', bold: true },
      'El valor vendido cuenta el precio completo del plan el mes en que empieza. El dinero recibido cuenta los pagos el día en que entran: ',
      'hay planes que se pagan por cuotas, o en un mes distinto al que empiezan. Por eso un mes puede recibir más de lo que vendió, y otro menos.',
      notaParcial ? `\n${notaParcial}` : '',
    ]),
  ]

  // ── Página 3 ──
  const pag3 = [
    ...tituloPagina(`La utilidad fue ${millones(utilidad)}, con un margen de ${margen}%`, '¿Cuánto ganamos?'),
    {
      columns: [
        {
          width: '46%',
          stack: [
            { text: 'Utilidad por mes', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 4] },
            leyenda(S),
            { svg: svgLineas(S.map(s => ({ nombre: s.nombre, color: s.color, valores: F(s.id).utilidad })), E.meses, E.mesParcial, 340, 200) },
          ],
        },
        {
          width: '*',
          stack: [
            { text: 'Resultado del año por sede', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 6] },
            {
              table: {
                headerRows: 1, widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto'],
                body: [
                  [th('Sede', 'left'), th('Consumido'), th('Honorarios'), th('Utilidad'), th('Margen'), th('Prom./mes')],
                  ...S.map(s => {
                    const f = F(s.id), c = sumaMeses(f.consumido, E.meses), h = sumaMeses(f.honorarios, E.meses), u = sumaMeses(f.utilidad, E.meses)
                    return [{ text: s.nombre, fontSize: 9, bold: true, color: s.color }, td(millones(c)), td(millones(h), { color: '#dc2626' }),
                      td(millones(u), { bold: true, color: TEAL_DARK }), td(`${pct(u, c)}%`), td(millones(prom(f.utilidad)))]
                  }),
                  [td('Total planes', { alignment: 'left', bold: true }), td(millones(consumido), { bold: true }), td(millones(honorarios), { bold: true, color: '#dc2626' }),
                    td(millones(utilidad), { bold: true, color: TEAL_DARK }), td(`${margen}%`, { bold: true }), td(millones(prom(utilTotalSerie)), { bold: true })],
                  [td('Pagos adicionales a profesores', { alignment: 'left', color: '#b45309', colSpan: 3 }), '', '',
                    td(`- ${millones(adicionales)}`, { color: '#b45309' }), td(''), td('')],
                  [td('Resultado final', { alignment: 'left', bold: true, fontSize: 10, colSpan: 3 }), '', '',
                    td(millones(utilidad - adicionales), { bold: true, fontSize: 10, color: TEAL_DARK }), td(''), td('')],
                ],
              },
              layout: tablaLayout,
            },
            {
              margin: [0, 12, 0, 0],
              table: {
                widths: ['*'],
                body: [[{
                  stack: [
                    { text: `De cada $100 que consumen los estudiantes, quedan $${margen}`, fontSize: 13, bold: true, color: TEAL_DARK },
                    { text: `Los otros $${100 - margen} se pagan a los profesores.`, fontSize: 9.5, color: '#475569', margin: [0, 2, 0, 0] },
                  ], margin: [12, 10, 12, 10],
                }]],
              },
              layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => TEAL_LIGHT },
            },
          ],
        },
      ], columnGap: 20,
    },
    nota([
      { text: 'Cómo se calcula. ', bold: true },
      'Consumido = el valor de las clases que los estudiantes tomaron ese mes (precio del plan ÷ número de clases). ',
      'Honorarios = lo que se le debe a los profesores por esas clases. Utilidad = consumido − honorarios. ',
      'Los pagos adicionales (transporte, apoyo a concierto, etc.) no son de un plan en particular: se restan aparte, al final.',
      notaParcial ? `\n${notaParcial}` : '',
    ]),
  ]

  // ── Página 4 ──
  const sedesV = S.filter(s => E.vendidos.some(f => f.porSede[s.id]))
  const nFila = (f: FilaVendidos) => Object.values(f.porSede).reduce((t, x) => t + x.n, 0)
  const top3 = (sid: string) => [...E.vendidos].filter(f => f.porSede[sid]?.n).sort((a, b) => b.porSede[sid].n - a.porSede[sid].n).slice(0, 3)
  const pag4 = [
    ...tituloPagina(planTop ? `El plan de ${planTop.clave} fue el más vendido` : 'Planes más vendidos', '¿Qué planes se venden más?'),
    {
      columns: [
        {
          width: '58%',
          stack: [
            { text: 'Planes vendidos por tamaño', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 4] },
            leyenda(sedesV),
            { svg: svgBarrasApiladas(vendidosOrden.map(f => ({ etiqueta: f.clave, partes: sedesV.map(s => ({ valor: f.porSede[s.id]?.n || 0, color: s.color })) }))) },
          ],
        },
        {
          width: '*',
          stack: [
            { text: 'Top 3 por sede', fontSize: 10, bold: true, color: TINTA, margin: [0, 0, 0, 6] },
            ...sedesV.map(s => ({
              margin: [0, 0, 0, 8],
              stack: [
                { text: s.nombre, fontSize: 10, bold: true, color: s.color, margin: [0, 0, 0, 2] },
                ...top3(s.id).map((f, i) => ({
                  columns: [
                    { text: `${i + 1}. ${f.clave}`, fontSize: 9.5, color: '#334155' },
                    { text: `${f.porSede[s.id].n} planes · ${millones(f.porSede[s.id].valor)}`, fontSize: 9.5, alignment: 'right', color: GRIS },
                  ], margin: [8, 0, 0, 1],
                })),
              ],
            })),
          ],
        },
      ], columnGap: 20, margin: [0, 0, 0, 8],
    },
    {
      table: {
        headerRows: 1, widths: ['*', ...sedesV.map(() => 'auto'), 'auto', 'auto'],
        body: [
          [th('Plan', 'left'), ...sedesV.map(s => ({ ...th(s.nombre), color: s.color })), th('Total'), th('Valor vendido')],
          ...vendidosOrden.map(f => [
            td(f.clave, { alignment: 'left', bold: true }),
            ...sedesV.map(s => td(f.porSede[s.id]?.n ? String(f.porSede[s.id].n) : '—', { color: f.porSede[s.id]?.n ? TINTA : '#cbd5e1' })),
            td(`${nFila(f)} (${pct(nFila(f), planesN)}%)`, { bold: true }),
            td(millones(Object.values(f.porSede).reduce((t, x) => t + x.valor, 0))),
          ]),
        ],
      },
      layout: tablaLayout,
    },
  ]

  // ── Página 5: clientes que más utilidad dejaron ──
  const sedesC = S.filter(s => (E.topClientes[s.id] || []).length)
  const pag5 = [
    ...tituloPagina('Los estudiantes que más utilidad dejaron', '¿Quiénes son nuestros mejores clientes?'),
    {
      columns: sedesC.map(s => ({
        width: '*',
        stack: [
          { text: s.nombre, fontSize: 12, bold: true, color: s.color, margin: [0, 0, 0, 4] },
          {
            table: {
              headerRows: 1, widths: [14, '*', 'auto'],
              body: [
                [th('#', 'left'), th('Estudiante', 'left'), th('Utilidad')],
                ...E.topClientes[s.id].map((c, i) => [
                  td(String(i + 1), { alignment: 'left', color: GRIS }),
                  { stack: [{ text: c.nombre, fontSize: 9, bold: i < 3, color: TINTA }, { text: c.plan, fontSize: 7.5, color: GRIS }] },
                  td(millones(c.utilidad), { bold: true, color: c.utilidad < 0 ? '#dc2626' : TEAL_DARK }),
                ]),
              ],
            },
            layout: tablaLayout,
          },
        ],
      })),
      columnGap: 16,
    },
    nota([{ text: 'Cómo leerlo. ', bold: true }, `Utilidad que dejó cada estudiante con las clases que tomó desde el ${E.desde}: lo que consumió de su plan menos lo que se pagó al profesor por esas clases. Debajo del nombre, su plan más reciente.`]),
  ]

  // ── Página 6: utilidad por profesor ──
  const utilProf = E.profesores.reduce((t, p) => t + p.utilidad, 0)
  const maxProf = Math.max(1, ...E.profesores.map(p => Math.abs(p.utilidad)))
  const pag6 = [
    ...tituloPagina(E.profesores[0] ? `${E.profesores[0].nombre} generó la mayor utilidad` : 'Utilidad por profesor', '¿Cuánta utilidad dejó cada profesor?'),
    {
      table: {
        headerRows: 1, widths: [16, 150, 'auto', 'auto', 'auto', 'auto', 'auto', '*'],
        body: [
          [th('#', 'left'), th('Profesor', 'left'), th('Clases dadas'), th('Consumido'), th('Honorarios'), th('Utilidad'), th('% del total'), th('', 'left')],
          ...E.profesores.map((p, i) => [
            td(String(i + 1), { alignment: 'left', color: GRIS }),
            td(p.nombre, { alignment: 'left', bold: i < 3 }),
            td(p.clases.toLocaleString('es-CO')),
            td(millones(p.consumido)),
            td(millones(p.honorarios), { color: '#dc2626' }),
            td(millones(p.utilidad), { bold: true, color: p.utilidad < 0 ? '#dc2626' : TEAL_DARK }),
            td(`${pct(p.utilidad, utilProf)}%`),
            { canvas: [{ type: 'rect', x: 0, y: 2, w: Math.max(1, (Math.abs(p.utilidad) / maxProf) * 150), h: 8, r: 2, color: p.utilidad < 0 ? '#fca5a5' : '#8cc9c9' }] },
          ]),
          [td(''), td('Total', { alignment: 'left', bold: true }),
            td(E.profesores.reduce((t, p) => t + p.clases, 0).toLocaleString('es-CO'), { bold: true }),
            td(millones(E.profesores.reduce((t, p) => t + p.consumido, 0)), { bold: true }),
            td(millones(E.profesores.reduce((t, p) => t + p.honorarios, 0)), { bold: true, color: '#dc2626' }),
            td(millones(utilProf), { bold: true, color: TEAL_DARK }), td('100%', { bold: true }), ''],
        ],
      },
      layout: tablaLayout,
    },
    nota([{ text: 'Cómo leerlo. ', bold: true }, 'Cada clase suma al profesor que la dio. Si un estudiante tuvo varios profesores, cada uno recibe la parte de sus clases. ',
      'Un profesor con tarifa alta puede dejar menos utilidad aunque dé muchas clases: no mide su calidad, solo el resultado económico. Sin pagos adicionales.']),
  ]

  // ── Página 7 ──
  const glosario: [string, string][] = [
    ['Valor vendido', 'Lo que valen los planes que empezaron en el mes, aunque todavía no estén pagados.'],
    ['Dinero recibido', 'Los pagos de planes que entraron en el mes, sean de planes nuevos o de planes anteriores.'],
    ['Valor consumido', 'La parte de los planes que los estudiantes ya usaron: cada clase tomada vale el precio del plan dividido entre su número de clases. Si el estudiante no asiste sin avisar a tiempo, la clase también cuenta.'],
    ['Honorarios', 'Lo que se le paga a los profesores por las clases del mes. Incluye las clases de cortesía (regaladas al estudiante), que se pagan pero no generan ingreso.'],
    ['Utilidad', 'Valor consumido menos honorarios: lo que le queda a la academia por las clases.'],
    ['Margen', 'La utilidad como porcentaje del valor consumido. Un margen de 40% quiere decir que de cada $100 quedan $40.'],
    ['Pagos adicionales', 'Pagos a profesores que no son por una clase: transporte, apoyo a conciertos, alquiler de instrumentos, etc. Se restan al final.'],
    ['Planes activos en el año', 'Planes distintos que tuvieron al menos una clase en el año. Si un plan estuvo activo varios meses, cuenta una sola vez.'],
    ['Promedio por mes', `Promedio de los meses completos (${E.mesesPromedio.length}). El mes en curso no entra, porque va a medias.`],
    ['Datos desde', `La información confiable empieza el ${E.desde}. Antes de esa fecha no se incluye.`],
  ]
  const pag7 = [
    ...tituloPagina('Qué significa cada término', 'Glosario'),
    {
      table: {
        widths: [150, '*'],
        body: glosario.map(([t, d]) => [{ text: t, bold: true, fontSize: 10, color: TEAL_DARK }, { text: d, fontSize: 10, color: '#334155', lineHeight: 1.25 }]),
      },
      layout: { hLineWidth: (i: number, n: any) => (i === 0 || i === n.table.body.length ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => '#e2e8f0', paddingTop: () => 7, paddingBottom: () => 7 },
    },
    { text: 'Este informe incluye solo planes de clases (no talleres). Las cifras están redondeadas.', fontSize: 9, color: GRIS, italics: true, margin: [0, 14, 0, 0] },
  ]

  return {
    pageSize: 'LETTER',
    pageOrientation: 'landscape',
    pageMargins: [36, 46, 36, 40],
    info: { title: `Consolidado anual ${E.anio} - Academia Ruby Salamanca` },
    defaultStyle: { font: 'Roboto', fontSize: 10, color: TINTA },
    header: (pagina: number) => pagina === 1 ? {
      columns: [
        { text: 'ACADEMIA RUBY SALAMANCA', fontSize: 9, bold: true, color: TEAL, characterSpacing: 1.5 },
        { text: `Datos del ${E.desde} al ${E.generado}`, fontSize: 9, color: GRIS, alignment: 'right' },
      ], margin: [36, 22, 36, 0],
    } : {
      columns: [
        { text: `Consolidado anual ${E.anio}`, fontSize: 9, bold: true, color: TEAL },
        { text: 'Academia Ruby Salamanca', fontSize: 9, color: GRIS, alignment: 'right' },
      ], margin: [36, 22, 36, 0],
    },
    footer: (pagina: number, totalPag: number) => ({
      columns: [
        { text: `Generado el ${E.generado} · Solo planes · Datos desde el ${E.desde}`, fontSize: 8, color: '#94a3b8' },
        { text: `${pagina} / ${totalPag}`, fontSize: 8, color: '#94a3b8', alignment: 'right' },
      ], margin: [36, 12, 36, 0],
    }),
    content: [
      ...pag1, { text: '', pageBreak: 'after' },
      ...pag2, { text: '', pageBreak: 'after' },
      ...pag3, { text: '', pageBreak: 'after' },
      ...pag4, { text: '', pageBreak: 'after' },
      ...pag5, { text: '', pageBreak: 'after' },
      ...pag6, { text: '', pageBreak: 'after' },
      ...pag7,
    ],
  }
}

import { supabase } from '../lib/supabase';

/**
 * DEBUG DE COMISIONES
 * Descarga un Excel con TODAS las consultas del período y explica, una por una,
 * si comisionan o no (y por qué). Usa las mismas reglas que ComisionesPage.
 *
 * Reglas (en este orden, la primera que se cumpla decide el motivo):
 *  1. Consulta anulada                         -> NO
 *  2. Sin médico asignado                      -> NO
 *  3. Servicio móvil                           -> NO
 *  4. Sin información de médico                -> NO
 *  5. Médico NO referente                      -> NO
 *  6. Tipo social                              -> NO
 *  7. Personalizado sin palomita "sí comisiona"-> NO
 *  8. Sin orden médica                         -> NO
 *  Si ninguna aplica -> SÍ (normal, especial, estado de cuenta, personalizado con palomita)
 *  Por línea: es_referido = false o 0% de comisión del estudio -> Q0
 */

const PAGE = 1000;

const CATEGORIAS = [
  'Normal',
  'Especial',
  'Estado de cuenta normal',
  'Estado de cuenta especial',
  'Social',
  'Personalizado (con palomita)',
  'Personalizado (sin palomita)',
  'Otro',
];

const categoriaDe = (c: any): string => {
  if (c.tipo_cobro === 'personalizado') {
    return c.comisiona_personalizado ? 'Personalizado (con palomita)' : 'Personalizado (sin palomita)';
  }
  if (c.forma_pago === 'estado_cuenta') {
    if (c.tipo_cobro === 'especial') return 'Estado de cuenta especial';
    if (c.tipo_cobro === 'normal') return 'Estado de cuenta normal';
    return 'Otro';
  }
  if (c.tipo_cobro === 'normal') return 'Normal';
  if (c.tipo_cobro === 'especial') return 'Especial';
  if (c.tipo_cobro === 'social') return 'Social';
  return 'Otro';
};

const evaluar = (c: any): { comisiona: boolean; motivo: string } => {
  if (c.anulado === true) return { comisiona: false, motivo: 'Consulta anulada' };
  if (!c.medico_id || !c.medicos) return { comisiona: false, motivo: 'Sin médico asignado' };
  if (c.es_servicio_movil === true) return { comisiona: false, motivo: 'Servicio móvil' };
  if (c.sin_informacion_medico === true) return { comisiona: false, motivo: 'Marcada "sin información de médico"' };
  if (!c.medicos.es_referente) return { comisiona: false, motivo: 'El médico NO es referente' };
  if (c.tipo_cobro === 'social') return { comisiona: false, motivo: 'Tipo de cobro social' };
  if (c.tipo_cobro === 'personalizado' && !c.comisiona_personalizado) {
    return { comisiona: false, motivo: 'Personalizado SIN palomita de "sí comisiona"' };
  }
  if (c.sin_orden_medica === true) return { comisiona: false, motivo: 'Sin orden médica' };
  return { comisiona: true, motivo: '' };
};

const fechaCorta = (f: string) => {
  const [y, m, d] = (f || '').slice(0, 10).split('-');
  return d ? `${d}/${m}/${y}` : f;
};

const siNo = (v: any) => (v === true ? 'SÍ' : 'NO');

async function cargarConsultas(fechaInicio: string, fechaFin: string): Promise<any[]> {
  const todas: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('consultas')
      .select(`
        id, fecha, tipo_cobro, forma_pago, medico_id,
        comisiona_personalizado, es_servicio_movil, sin_informacion_medico, sin_orden_medica, anulado,
        pacientes(nombre),
        medicos(id, nombre, es_referente),
        detalle_consultas(
          precio,
          es_referido,
          sub_estudios(
            nombre,
            estudios(nombre, porcentaje_comision)
          )
        )
      `)
      .gte('fecha', fechaInicio)
      .lte('fecha', fechaFin)
      .order('fecha', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);

    if (error) throw error;
    todas.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return todas;
}

export async function exportarDebugComisiones(fechaInicio: string, fechaFin: string) {
  const consultas = await cargarConsultas(fechaInicio, fechaFin);

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const FONT = 'Arial';

  const VERDE = 'FFD1FAE5';
  const ROJO = 'FFFEE2E2';
  const HDR = 'FF0F766E';
  const borde = {
    top: { style: 'thin' as const, color: { argb: 'FFD1D5DB' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFD1D5DB' } },
    left: { style: 'thin' as const, color: { argb: 'FFD1D5DB' } },
    right: { style: 'thin' as const, color: { argb: 'FFD1D5DB' } },
  };

  const encabezado = (ws: any, fila: number, cols: string[]) => {
    cols.forEach((t, i) => {
      const cell = ws.getCell(fila, i + 1);
      cell.value = t;
      cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HDR } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = borde;
    });
    ws.getRow(fila).height = 32;
  };

  const titulo = (ws: any, texto: string, ncols: number) => {
    ws.mergeCells(1, 1, 1, ncols);
    const t = ws.getCell(1, 1);
    t.value = texto;
    t.font = { name: FONT, size: 14, bold: true, color: { argb: HDR } };
    ws.mergeCells(2, 1, 2, ncols);
    const s = ws.getCell(2, 1);
    s.value = `Período: ${fechaCorta(fechaInicio)} al ${fechaCorta(fechaFin)}  ·  Generado: ${new Date().toLocaleString('es-GT')}`;
    s.font = { name: FONT, size: 10, italic: true, color: { argb: 'FF6B7280' } };
  };

  // Resumen se crea primero para que quede como primera hoja (se llena al final)
  const wsR = wb.addWorksheet('Resumen', { views: [{ showGridLines: false }] });

  // ─────────── Hoja 2: CONSULTAS (una fila por consulta) ───────────
  const wsC = wb.addWorksheet('Consultas');
  titulo(wsC, 'DEBUG DE COMISIONES — una fila por consulta', 17);
  encabezado(wsC, 4, [
    'Fecha', 'Paciente', 'Médico', '¿Médico referente?', 'Categoría', 'Tipo de cobro', 'Forma de pago',
    'Palomita personalizado', 'Servicio móvil', 'Sin info médico', 'Sin orden médica', 'Anulada',
    'Estudios', 'Total consulta (Q)', '¿COMISIONA?', 'Motivo si NO', 'Comisión (Q)',
  ]);

  // ─────────── Hoja 3: ESTUDIOS (una fila por estudio) ───────────
  const wsE = wb.addWorksheet('Estudios');
  titulo(wsE, 'DEBUG DE COMISIONES — una fila por estudio', 11);
  encabezado(wsE, 4, [
    'Fecha', 'Paciente', 'Médico', 'Categoría', 'Estudio', 'Sub-estudio', 'Precio (Q)', '% comisión del estudio',
    '¿Comisiona?', 'Comisión (Q)', 'Motivo si NO',
  ]);

  const porMedico = new Map<string, { nombre: string; consultas: number; comision: number }>();
  let filaC = 5;
  let filaE = 5;

  consultas.forEach((c: any) => {
    const { comisiona, motivo } = evaluar(c);
    const categoria = categoriaDe(c);
    const detalles: any[] = c.detalle_consultas || [];

    let totalConsulta = 0;
    let comisionConsulta = 0;
    const nombresEstudios: string[] = [];

    detalles.forEach((d: any) => {
      const precio = Number(d.precio) || 0;
      const pct = Number(d.sub_estudios?.estudios?.porcentaje_comision) || 0;
      const estudio = d.sub_estudios?.estudios?.nombre || 'Otros';
      const sub = d.sub_estudios?.nombre || '—';
      totalConsulta += precio;
      nombresEstudios.push(sub);

      let lineaOk = comisiona;
      let lineaMotivo = motivo;
      if (comisiona && d.es_referido === false) { lineaOk = false; lineaMotivo = 'Estudio marcado "No comisiona"'; }
      else if (comisiona && pct === 0) { lineaOk = false; lineaMotivo = 'El estudio tiene 0% de comisión'; }
      if (lineaOk) comisionConsulta += precio * (pct / 100);

      const r = filaE++;
      const fila = wsE.getRow(r);
      fila.values = [
        fechaCorta(c.fecha), c.pacientes?.nombre || '—', c.medicos?.nombre || '—', categoria, estudio, sub,
        precio, pct, lineaOk ? 'SÍ' : 'NO',
        { formula: `IF(I${r}="SÍ",G${r}*H${r}/100,0)` }, lineaMotivo,
      ];
      fila.eachCell((cell: any, col: number) => {
        cell.font = { name: FONT, size: 10, bold: col === 9 };
        cell.border = borde;
        if (col === 9) {
          cell.alignment = { horizontal: 'center' };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: lineaOk ? VERDE : ROJO } };
        }
      });
      fila.getCell(7).numFmt = '"Q"#,##0.00';
      fila.getCell(8).numFmt = '0.0"%"';
      fila.getCell(10).numFmt = '"Q"#,##0.00';
    });

    // Fila de la consulta
    const r = filaC++;
    const fila = wsC.getRow(r);
    fila.values = [
      fechaCorta(c.fecha), c.pacientes?.nombre || '—', c.medicos?.nombre || '(sin médico)',
      c.medicos ? siNo(c.medicos.es_referente) : '—',
      categoria, c.tipo_cobro || '—', c.forma_pago || '—',
      c.tipo_cobro === 'personalizado' ? siNo(c.comisiona_personalizado) : '—',
      siNo(c.es_servicio_movil), siNo(c.sin_informacion_medico), siNo(c.sin_orden_medica), siNo(c.anulado),
      nombresEstudios.join(' / ') || '—', totalConsulta,
      comisiona ? 'SÍ' : 'NO',
      motivo || (comisionConsulta === 0 && detalles.length > 0 ? 'Aplica, pero Q0: sus estudios están marcados "No comisiona" o tienen 0%' : ''),
      comisionConsulta,
    ];
    fila.eachCell((cell: any, col: number) => {
      cell.font = { name: FONT, size: 10, bold: col === 15 };
      cell.border = borde;
      if (col >= 4 && col <= 12 && col !== 5 && col !== 6 && col !== 7) cell.alignment = { horizontal: 'center' };
      if (col === 15) {
        cell.alignment = { horizontal: 'center' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: comisiona ? VERDE : ROJO } };
      }
    });
    fila.getCell(14).numFmt = '"Q"#,##0.00';
    fila.getCell(17).numFmt = '"Q"#,##0.00';

    if (comisiona && c.medico_id) {
      const m = porMedico.get(c.medico_id) || { nombre: c.medicos?.nombre || 'Desconocido', consultas: 0, comision: 0 };
      m.consultas += 1;
      m.comision += comisionConsulta;
      porMedico.set(c.medico_id, m);
    }
  });

  const ultC = Math.max(filaC - 1, 5);
  const ultE = Math.max(filaE - 1, 5);
  [11, 28, 28, 12, 26, 14, 16, 13, 10, 10, 10, 10, 40, 14, 12, 42, 14].forEach((w, i) => (wsC.getColumn(i + 1).width = w));
  [11, 28, 28, 26, 22, 28, 12, 12, 12, 14, 42].forEach((w, i) => (wsE.getColumn(i + 1).width = w));
  wsC.views = [{ state: 'frozen', ySplit: 4, xSplit: 3 }];
  wsE.views = [{ state: 'frozen', ySplit: 4, xSplit: 3 }];
  wsC.autoFilter = { from: { row: 4, column: 1 }, to: { row: ultC, column: 17 } };
  wsE.autoFilter = { from: { row: 4, column: 1 }, to: { row: ultE, column: 11 } };

  // ─────────── Hoja 1: RESUMEN ───────────
  titulo(wsR, 'RESUMEN — ¿QUÉ ESTÁ COMISIONANDO?', 5);

  const lbl = (r: number, c: number, v: any, bold = false) => {
    const cell = wsR.getCell(r, c);
    cell.value = v;
    cell.font = { name: FONT, size: 10, bold };
    cell.border = borde;
    return cell;
  };

  lbl(4, 1, 'Consultas del período', true);
  lbl(4, 2, { formula: `COUNTA(Consultas!A5:A${ultC})` });
  lbl(5, 1, 'Consultas que SÍ comisionan', true);
  lbl(5, 2, { formula: `COUNTIF(Consultas!O5:O${ultC},"SÍ")` });
  lbl(6, 1, 'Consultas que NO comisionan', true);
  lbl(6, 2, { formula: `COUNTIF(Consultas!O5:O${ultC},"NO")` });
  const tot = lbl(7, 1, 'TOTAL COMISIÓN (Q)', true);
  tot.font = { name: FONT, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  tot.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF059669' } };
  const totV = lbl(7, 2, { formula: `SUM(Consultas!Q5:Q${ultC})` }, true);
  totV.numFmt = '"Q"#,##0.00';

  // Por categoría
  const rowCat = 10;
  wsR.getCell(rowCat - 1, 1).value = 'POR TIPO DE COBRO';
  wsR.getCell(rowCat - 1, 1).font = { name: FONT, size: 11, bold: true, color: { argb: HDR } };
  encabezado(wsR, rowCat, ['Categoría', 'Sí comisionan', 'No comisionan', 'Comisión (Q)', '¿Debería comisionar?']);
  const debeComisionar: Record<string, string> = {
    'Normal': 'SÍ', 'Especial': 'SÍ', 'Estado de cuenta normal': 'SÍ', 'Estado de cuenta especial': 'SÍ',
    'Social': 'NO', 'Personalizado (con palomita)': 'SÍ', 'Personalizado (sin palomita)': 'NO', 'Otro': 'Revisar',
  };
  CATEGORIAS.forEach((cat, i) => {
    const r = rowCat + 1 + i;
    lbl(r, 1, cat, true);
    lbl(r, 2, { formula: `COUNTIFS(Consultas!$E$5:$E$${ultC},A${r},Consultas!$O$5:$O$${ultC},"SÍ")` }).alignment = { horizontal: 'center' };
    lbl(r, 3, { formula: `COUNTIFS(Consultas!$E$5:$E$${ultC},A${r},Consultas!$O$5:$O$${ultC},"NO")` }).alignment = { horizontal: 'center' };
    const cm = lbl(r, 4, { formula: `SUMIFS(Consultas!$Q$5:$Q$${ultC},Consultas!$E$5:$E$${ultC},A${r})` });
    cm.numFmt = '"Q"#,##0.00';
    lbl(r, 5, debeComisionar[cat]).alignment = { horizontal: 'center' };
  });

  // Por motivo
  const rowMot = rowCat + CATEGORIAS.length + 4;
  wsR.getCell(rowMot - 1, 1).value = 'CONSULTAS QUE NO COMISIONAN — POR MOTIVO';
  wsR.getCell(rowMot - 1, 1).font = { name: FONT, size: 11, bold: true, color: { argb: HDR } };
  encabezado(wsR, rowMot, ['Motivo', 'Cantidad', '', '', '']);
  const motivos = [
    'Consulta anulada', 'Sin médico asignado', 'Servicio móvil', 'Marcada "sin información de médico"',
    'El médico NO es referente', 'Tipo de cobro social', 'Personalizado SIN palomita de "sí comisiona"', 'Sin orden médica',
  ];
  motivos.forEach((m, i) => {
    const r = rowMot + 1 + i;
    lbl(r, 1, m, true);
    lbl(r, 2, { formula: `COUNTIF(Consultas!$P$5:$P$${ultC},A${r})` }).alignment = { horizontal: 'center' };
  });

  // Por médico
  const rowMed = rowMot + motivos.length + 4;
  wsR.getCell(rowMed - 1, 1).value = 'COMISIÓN POR MÉDICO (solo consultas que sí comisionan)';
  wsR.getCell(rowMed - 1, 1).font = { name: FONT, size: 11, bold: true, color: { argb: HDR } };
  encabezado(wsR, rowMed, ['Médico', 'Consultas', 'Comisión (Q)', '', '']);
  const listaMed = Array.from(porMedico.values()).sort((a, b) => b.comision - a.comision);
  listaMed.forEach((m, i) => {
    const r = rowMed + 1 + i;
    lbl(r, 1, m.nombre);
    lbl(r, 2, m.consultas).alignment = { horizontal: 'center' };
    lbl(r, 3, m.comision).numFmt = '"Q"#,##0.00';
  });
  if (listaMed.length > 0) {
    const r = rowMed + listaMed.length + 1;
    lbl(r, 1, 'TOTAL', true);
    lbl(r, 2, { formula: `SUM(B${rowMed + 1}:B${r - 1})` }, true).alignment = { horizontal: 'center' };
    const t = lbl(r, 3, { formula: `SUM(C${rowMed + 1}:C${r - 1})` }, true);
    t.numFmt = '"Q"#,##0.00';
  }
  [46, 16, 16, 16, 22].forEach((w, i) => (wsR.getColumn(i + 1).width = w));

  // Descargar
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const [year, month] = fechaInicio.split('-');
  a.download = `Debug_Comisiones_${year}-${month}_CONRAD.xlsx`;
  a.click();
  window.URL.revokeObjectURL(url);
}

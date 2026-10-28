-- =====================================================================
-- ENTREGA DE RESULTADOS (rol Enfermera)
-- Ejecutar UNA vez en el SQL Editor de Supabase.
-- No modifica ninguna tabla existente: solo crea una tabla y una vista nuevas.
-- =====================================================================

-- 1) Registro de entregas: una fila por estudio entregado.
--    Un estudio SIN fila aquí = pendiente de entrega.
CREATE TABLE IF NOT EXISTS entregas_resultados (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  detalle_consulta_id UUID NOT NULL UNIQUE REFERENCES detalle_consultas(id) ON DELETE CASCADE,
  consulta_id UUID NOT NULL REFERENCES consultas(id) ON DELETE CASCADE,
  entregado_por TEXT,
  nombre_entregado_por TEXT,
  fecha_entrega TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entregas_fecha ON entregas_resultados(fecha_entrega);
CREATE INDEX IF NOT EXISTS idx_entregas_consulta ON entregas_resultados(consulta_id);

ALTER TABLE entregas_resultados ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Permitir todo en entregas_resultados" ON entregas_resultados;
CREATE POLICY "Permitir todo en entregas_resultados" ON entregas_resultados FOR ALL USING (true);

-- 2) Vista que la página de la enfermera consulta.
--    Incluye SOLO estudios de Laboratorio, Papanicolaou y EKG, de consultas
--    no anuladas y que no sean servicios móviles.
--
--    >>> FECHA DE INICIO: solo cuentan las consultas desde esta fecha.
--    Así los estudios viejos (anteriores a este sistema) no aparecen como
--    pendientes. Si quieres arrastrar pendientes anteriores, cambia la fecha
--    y vuelve a ejecutar este bloque (CREATE OR REPLACE).
CREATE OR REPLACE VIEW v_entregas_resultados AS
SELECT
  x.detalle_consulta_id,
  x.consulta_id,
  x.fecha,
  x.numero_paciente,
  x.paciente_nombre,
  x.estudio_nombre,
  x.categoria,
  (er.id IS NOT NULL)      AS entregado,
  er.fecha_entrega,
  er.nombre_entregado_por
FROM (
  SELECT
    dc.id            AS detalle_consulta_id,
    c.id             AS consulta_id,
    c.fecha          AS fecha,
    c.numero_paciente AS numero_paciente,
    p.nombre         AS paciente_nombre,
    se.nombre        AS estudio_nombre,
    CASE
      WHEN e.nombre  ILIKE '%laborat%' OR se.nombre ILIKE '%laborat%' OR se.nombre ~* '\ylab\y'
        THEN 'LAB'
      WHEN e.nombre  ILIKE '%papanicol%' OR se.nombre ILIKE '%papanicol%' OR se.nombre ~* '\ypap\y'
        THEN 'PAP'
      WHEN e.nombre  ILIKE '%electrocardio%' OR se.nombre ILIKE '%electrocardio%'
        OR e.nombre  ~* '\y(ekg|ecg)\y'      OR se.nombre ~* '\y(ekg|ecg)\y'
        THEN 'EKG'
      ELSE NULL
    END AS categoria
  FROM detalle_consultas dc
  JOIN consultas   c  ON c.id  = dc.consulta_id
  JOIN pacientes   p  ON p.id  = c.paciente_id
  JOIN sub_estudios se ON se.id = dc.sub_estudio_id
  JOIN estudios    e  ON e.id  = se.estudio_id
  WHERE c.fecha >= DATE '2026-10-28'                 -- <<< FECHA DE INICIO
    AND COALESCE(c.anulado, FALSE) = FALSE
    AND COALESCE(c.es_servicio_movil, FALSE) = FALSE
) x
LEFT JOIN entregas_resultados er ON er.detalle_consulta_id = x.detalle_consulta_id
WHERE x.categoria IS NOT NULL;

GRANT SELECT ON v_entregas_resultados TO anon, authenticated;
GRANT ALL    ON entregas_resultados   TO anon, authenticated;

-- 3) (Opcional) Que la vista respete las políticas RLS de las tablas base.
--    Si tu versión de Postgres no lo soporta y da error, puedes ignorar esta línea.
ALTER VIEW v_entregas_resultados SET (security_invoker = true);

-- ---------------------------------------------------------------------
-- NOTA: si al crear el usuario con rol "enfermera" Supabase responde con un
-- error de restricción (CHECK) sobre la columna "rol" de la tabla usuarios,
-- avísame y te preparo la línea para agregar ese rol a la restricción.
-- ---------------------------------------------------------------------

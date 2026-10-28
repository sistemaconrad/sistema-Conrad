import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LogOut, CheckCircle2, Clock, Search, RefreshCw, ChevronLeft, ChevronRight,
  Undo2, FlaskConical, HeartPulse, ClipboardCheck, AlertCircle
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { registrarLog } from '../utils/registrarLog';
import { Toast } from '../components/Toast';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface ResultadosPageProps {
  onLogout: () => void;
}

type Categoria = 'LAB' | 'PAP' | 'EKG';
type FiltroCategoria = 'TODOS' | Categoria;

interface FilaResultado {
  detalle_consulta_id: string;
  consulta_id: string;
  fecha: string; // YYYY-MM-DD
  numero_paciente: number | null;
  paciente_nombre: string;
  estudio_nombre: string;
  categoria: Categoria;
  entregado: boolean;
  fecha_entrega: string | null;
  nombre_entregado_por: string | null;
}

// Un grupo = los estudios de una misma categoría de un mismo paciente en una misma visita.
// Se entregan juntos (ej. todos los laboratorios de la visita).
interface Grupo {
  key: string;
  consulta_id: string;
  categoria: Categoria;
  paciente_nombre: string;
  numero_paciente: number | null;
  fecha: string;
  estudios: string[];
  ids: string[];
  fecha_entrega: string | null;
  nombre_entregado_por: string | null;
}

const CATEGORIAS: Record<Categoria, { label: string; badge: string; icon: React.ReactNode }> = {
  LAB: { label: 'Laboratorio',   badge: 'bg-amber-100 text-amber-700 border-amber-200', icon: <FlaskConical size={13} /> },
  PAP: { label: 'Papanicolaou',  badge: 'bg-rose-100 text-rose-700 border-rose-200',    icon: <ClipboardCheck size={13} /> },
  EKG: { label: 'EKG',           badge: 'bg-green-100 text-green-700 border-green-200', icon: <HeartPulse size={13} /> },
};

const PAGINA = 1000; // Supabase devuelve máx. 1000 filas por consulta

// ── Fechas en hora de Guatemala ──────────────────────────────────────
const getGuatemalaTime = () =>
  new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Guatemala' }));

const pad = (n: number) => String(n).padStart(2, '0');

const hoyGT = () => {
  const gt = getGuatemalaTime();
  return `${gt.getFullYear()}-${pad(gt.getMonth() + 1)}-${pad(gt.getDate())}`;
};

const mesActualGT = () => {
  const gt = getGuatemalaTime();
  return `${gt.getFullYear()}-${pad(gt.getMonth() + 1)}`;
};

// Guatemala es UTC-6 todo el año: el mes empieza a las 06:00 UTC del día 1.
const limitesMes = (mes: string) => {
  const [y, m] = mes.split('-').map(Number);
  return {
    inicio: new Date(Date.UTC(y, m - 1, 1, 6)).toISOString(),
    fin: new Date(Date.UTC(y, m, 1, 6)).toISOString(),
  };
};

const moverMes = (mes: string, delta: number) => {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

const nombreMes = (mes: string) => {
  const [y, m] = mes.split('-').map(Number);
  const t = new Date(y, m - 1, 1).toLocaleDateString('es-GT', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const diasDesde = (fecha: string) => {
  const [fy, fm, fd] = fecha.split('-').map(Number);
  const [hy, hm, hd] = hoyGT().split('-').map(Number);
  return Math.round((Date.UTC(hy, hm - 1, hd) - Date.UTC(fy, fm - 1, fd)) / 86400000);
};

const fechaCorta = (fecha: string) => {
  const [y, m, d] = fecha.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-GT', { day: 'numeric', month: 'short' });
};

const textoAntiguedad = (dias: number) =>
  dias <= 0 ? 'Hoy' : dias === 1 ? 'Ayer' : `Hace ${dias} días`;

// Día (hora de Guatemala) en que se entregó, como YYYY-MM-DD
const diaGT = (iso: string) =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' });

const etiquetaDia = (dia: string) => {
  const diff = diasDesde(dia);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  const [y, m, d] = dia.split('-').map(Number);
  const t = new Date(y, m - 1, d).toLocaleDateString('es-GT', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// ── Trae todas las filas de la vista paginando de 1000 en 1000 ───────
const traerTodo = async (
  construir: (desde: number, hasta: number) => PromiseLike<{ data: any[] | null; error: any }>
): Promise<FilaResultado[]> => {
  const todo: FilaResultado[] = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await construir(desde, desde + PAGINA - 1);
    if (error) throw error;
    todo.push(...((data || []) as FilaResultado[]));
    if (!data || data.length < PAGINA) break;
  }
  return todo;
};

const agrupar = (filas: FilaResultado[]): Grupo[] => {
  const mapa = new Map<string, Grupo>();
  for (const f of filas) {
    const key = `${f.consulta_id}|${f.categoria}|${f.fecha_entrega || 'pendiente'}`;
    const g = mapa.get(key);
    if (g) {
      g.estudios.push(f.estudio_nombre);
      g.ids.push(f.detalle_consulta_id);
    } else {
      mapa.set(key, {
        key,
        consulta_id: f.consulta_id,
        categoria: f.categoria,
        paciente_nombre: f.paciente_nombre,
        numero_paciente: f.numero_paciente,
        fecha: f.fecha,
        estudios: [f.estudio_nombre],
        ids: [f.detalle_consulta_id],
        fecha_entrega: f.fecha_entrega,
        nombre_entregado_por: f.nombre_entregado_por,
      });
    }
  }
  return [...mapa.values()];
};

export const ResultadosPage: React.FC<ResultadosPageProps> = ({ onLogout }) => {
  const nombreUsuario = localStorage.getItem('nombreUsuarioConrad') || 'Enfermera';

  const [pendientes, setPendientes] = useState<Grupo[]>([]);
  const [entregados, setEntregados] = useState<Grupo[]>([]);
  const [mesVista, setMesVista] = useState(mesActualGT);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [procesando, setProcesando] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<FiltroCategoria>('TODOS');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [aDeshacer, setADeshacer] = useState<Grupo | null>(null);
  const [vista, setVista] = useState<'pendientes' | 'entregados'>('pendientes');
  const [diasAbiertos, setDiasAbiertos] = useState<Set<string>>(new Set());

  const esMesActual = mesVista === mesActualGT();

  const cargar = useCallback(async () => {
    setLoading(true);
    setErrorCarga('');
    try {
      const { inicio, fin } = limitesMes(mesVista);

      // Pendientes: TODOS los que aún no se entregan, sin importar el mes en que se hicieron.
      const filasPend = await traerTodo((desde, hasta) =>
        supabase
          .from('v_entregas_resultados')
          .select('*')
          .eq('entregado', false)
          .order('fecha', { ascending: true })
          .order('numero_paciente', { ascending: true })
          .order('detalle_consulta_id', { ascending: true })
          .range(desde, hasta)
      );

      // Entregados: los que se entregaron DENTRO del mes que se está viendo
      // (cuenta el día de entrega, no el día en que se hizo el estudio).
      const filasEnt = await traerTodo((desde, hasta) =>
        supabase
          .from('v_entregas_resultados')
          .select('*')
          .eq('entregado', true)
          .gte('fecha_entrega', inicio)
          .lt('fecha_entrega', fin)
          .order('fecha_entrega', { ascending: false })
          .order('detalle_consulta_id', { ascending: true })
          .range(desde, hasta)
      );

      setPendientes(agrupar(filasPend));
      setEntregados(agrupar(filasEnt));
    } catch (e) {
      console.error('Error al cargar resultados:', e);
      setErrorCarga('No se pudieron cargar los resultados. Revisa tu conexión e intenta de nuevo.');
    } finally {
      setLoading(false);
    }
  }, [mesVista]);

  useEffect(() => { cargar(); }, [cargar]);

  const marcarEntregado = async (g: Grupo) => {
    setProcesando(g.key);
    const username = localStorage.getItem('usernameConrad') || '';
    const nombre = localStorage.getItem('nombreUsuarioConrad') || '';
    const { error } = await supabase.from('entregas_resultados').insert(
      g.ids.map(id => ({
        detalle_consulta_id: id,
        consulta_id: g.consulta_id,
        entregado_por: username,
        nombre_entregado_por: nombre,
      }))
    );
    // 23505 = ya estaba marcado como entregado (por ejemplo desde otra pantalla): solo se recarga.
    if (error && error.code !== '23505') {
      console.error(error);
      setToast({ message: 'No se pudo marcar como entregado. Intenta de nuevo.', type: 'error' });
      setProcesando(null);
      return;
    }
    registrarLog({
      modulo: 'resultados',
      accion: 'guardar',
      tipo_registro: 'entrega_resultado',
      registro_id: g.consulta_id,
      descripcion: `Entrega de resultado (${CATEGORIAS[g.categoria].label}) a ${g.paciente_nombre}`,
      detalles: { paciente: g.paciente_nombre, estudios: g.estudios },
    });
    setToast({ message: `Entregado a ${g.paciente_nombre}`, type: 'success' });
    await cargar();
    setProcesando(null);
  };

  const deshacerEntrega = async (g: Grupo) => {
    setADeshacer(null);
    setProcesando(g.key);
    const { error } = await supabase.from('entregas_resultados').delete().in('detalle_consulta_id', g.ids);
    if (error) {
      console.error(error);
      setToast({ message: 'No se pudo deshacer la entrega.', type: 'error' });
      setProcesando(null);
      return;
    }
    registrarLog({
      modulo: 'resultados',
      accion: 'editar',
      tipo_registro: 'entrega_resultado',
      registro_id: g.consulta_id,
      descripcion: `Entrega deshecha (${CATEGORIAS[g.categoria].label}) de ${g.paciente_nombre}: vuelve a pendiente`,
      detalles: { paciente: g.paciente_nombre, estudios: g.estudios },
    });
    setToast({ message: 'La entrega se deshizo: vuelve a pendiente', type: 'success' });
    await cargar();
    setProcesando(null);
  };

  const filtrar = useCallback((lista: Grupo[]) => {
    const q = busqueda.trim().toLowerCase();
    return lista.filter(g =>
      (filtro === 'TODOS' || g.categoria === filtro) &&
      (!q || g.paciente_nombre.toLowerCase().includes(q))
    );
  }, [busqueda, filtro]);

  const pendientesVista = useMemo(() => filtrar(pendientes), [filtrar, pendientes]);
  const entregadosVista = useMemo(() => filtrar(entregados), [filtrar, entregados]);

  // Entregados agrupados por día de entrega (el más reciente primero)
  const entregadosPorDia = useMemo(() => {
    const mapa = new Map<string, Grupo[]>();
    for (const g of entregadosVista) {
      const dia = g.fecha_entrega ? diaGT(g.fecha_entrega) : 'sin-fecha';
      const lista = mapa.get(dia);
      if (lista) lista.push(g); else mapa.set(dia, [g]);
    }
    return [...mapa.entries()].map(([dia, grupos]) => ({ dia, grupos }));
  }, [entregadosVista]);

  // Al cargar, solo el día más reciente queda abierto
  useEffect(() => {
    const primero = entregados[0];
    setDiasAbiertos(new Set(primero?.fecha_entrega ? [diaGT(primero.fecha_entrega)] : []));
  }, [entregados]);

  const alternarDia = (dia: string) =>
    setDiasAbiertos(prev => {
      const n = new Set(prev);
      if (n.has(dia)) n.delete(dia); else n.add(dia);
      return n;
    });

  const alternarVista = () => {
    if (vista === 'entregados') {
      setVista('pendientes');
      setMesVista(mesActualGT());
    } else {
      setVista('entregados');
    }
  };

  const conteo = (c: Categoria) => pendientes.filter(g => g.categoria === c).length;

  return (
    <div className="min-h-screen" style={{ background: '#f4f6f9' }}>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {aDeshacer && (
        <ConfirmDialog
          title="Deshacer entrega"
          message={`¿Marcar de nuevo como PENDIENTE el resultado de ${aDeshacer.paciente_nombre}?\n${aDeshacer.estudios.join(', ')}`}
          confirmText="Sí, deshacer"
          onConfirm={() => deshacerEntrega(aDeshacer)}
          onCancel={() => setADeshacer(null)}
          type="warning"
        />
      )}

      {/* ── Encabezado ── */}
      <header style={{ background: 'linear-gradient(135deg, #0f172a 0%, #134e4a 50%, #0d9488 100%)' }} className="shadow-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="bg-white/15 rounded-2xl p-3 shrink-0">
                <ClipboardCheck size={26} className="text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">Entrega de Resultados</h1>
                <p className="text-teal-100 text-sm truncate">Sesión: {nombreUsuario}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={cargar} disabled={loading} title="Actualizar"
                className="p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/10 border border-white/20 transition-colors disabled:opacity-50">
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
              <button onClick={onLogout}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/10 border border-white/20 transition-colors">
                <LogOut size={14} /> Salir
              </button>
            </div>
          </div>

          {/* Resumen de pendientes */}
          <div className="grid grid-cols-4 gap-2 sm:gap-3 mt-5">
            {[
              { label: 'Pendientes', value: pendientes.length, color: 'text-amber-300' },
              { label: 'Laboratorio', value: conteo('LAB'), color: 'text-white' },
              { label: 'Papanicolaou', value: conteo('PAP'), color: 'text-white' },
              { label: 'EKG', value: conteo('EKG'), color: 'text-white' },
            ].map(s => (
              <div key={s.label} className="bg-white/10 rounded-xl px-2 py-2.5 text-center border border-white/10">
                <p className={`text-xl sm:text-2xl font-black ${s.color}`}>{s.value}</p>
                <p className="text-teal-100 text-[11px] sm:text-xs">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-6">

        {/* ── Búsqueda y filtros ── */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="text" value={busqueda} onChange={e => setBusqueda(e.target.value)}
              placeholder="Buscar paciente..." className="input-field pl-9" />
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {(['TODOS', 'LAB', 'PAP', 'EKG'] as FiltroCategoria[]).map(c => (
              <button key={c} onClick={() => setFiltro(c)}
                className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  filtro === c
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}>
                {c === 'TODOS' ? 'Todos' : CATEGORIAS[c].label}
              </button>
            ))}
            <button onClick={alternarVista}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                vista === 'entregados'
                  ? 'bg-green-600 text-white border-green-600'
                  : 'bg-white text-green-700 border-green-200 hover:bg-green-50'
              }`}>
              <CheckCircle2 size={13} /> Entregados del mes
              {esMesActual && <span className="opacity-70">({entregados.length})</span>}
            </button>
          </div>
        </div>

        {errorCarga && (
          <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">
            <AlertCircle size={15} className="shrink-0" /> {errorCarga}
          </div>
        )}

        {vista === 'pendientes' ? (
          /* ── PENDIENTES ── */
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Clock size={17} className="text-amber-500" />
              <h2 className="text-base font-black text-slate-800">Pendientes de entrega</h2>
              <span className="badge badge-amber">{pendientesVista.length}</span>
            </div>

            {loading && pendientes.length === 0 ? (
              <div className="card p-8 text-center text-sm text-slate-400">Cargando...</div>
            ) : pendientesVista.length === 0 ? (
              <div className="card p-8 text-center">
                <CheckCircle2 size={32} className="text-green-500 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-600">
                  {pendientes.length === 0 ? 'No hay resultados pendientes de entrega' : 'Sin coincidencias con el filtro'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {pendientesVista.map(g => {
                  const dias = diasDesde(g.fecha);
                  const atrasado = dias >= 3;
                  return (
                    <div key={g.key}
                      className={`card p-4 flex items-center gap-3 border-l-4 ${atrasado ? 'border-l-red-400' : 'border-l-amber-400'}`}>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-slate-900 text-sm sm:text-base truncate">{g.paciente_nombre}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold border ${CATEGORIAS[g.categoria].badge}`}>
                            {CATEGORIAS[g.categoria].icon} {CATEGORIAS[g.categoria].label}
                          </span>
                          <span className="text-xs text-slate-600">{g.estudios.join(' · ')}</span>
                        </div>
                        <p className={`text-xs mt-1.5 font-semibold ${atrasado ? 'text-red-600' : 'text-slate-400'}`}>
                          {textoAntiguedad(dias)} · {fechaCorta(g.fecha)}
                        </p>
                      </div>
                      <button onClick={() => marcarEntregado(g)} disabled={procesando === g.key}
                        className="btn-primary shrink-0 px-3 sm:px-4 py-2.5 text-xs sm:text-sm">
                        <CheckCircle2 size={15} />
                        {procesando === g.key ? 'Guardando...' : 'Entregado'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          /* ── ENTREGADOS DEL MES (agrupados por día) ── */
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <button onClick={alternarVista} title="Volver a pendientes"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                  <ChevronLeft size={14} /> Pendientes
                </button>
                <h2 className="text-base font-black text-slate-800">Entregados · {nombreMes(mesVista)}</h2>
                <span className="badge badge-green">{entregadosVista.length}</span>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => setMesVista(m => moverMes(m, -1))} title="Mes anterior"
                  className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-500 hover:bg-slate-50">
                  <ChevronLeft size={15} />
                </button>
                <button onClick={() => setMesVista(mesActualGT())} disabled={esMesActual}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                  Mes actual
                </button>
                <button onClick={() => setMesVista(m => moverMes(m, 1))} disabled={esMesActual} title="Mes siguiente"
                  className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40">
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            {loading && entregados.length === 0 ? (
              <div className="card p-6 text-center text-sm text-slate-400">Cargando...</div>
            ) : entregadosPorDia.length === 0 ? (
              <div className="card p-6 text-center text-sm text-slate-400">
                {entregados.length === 0 ? 'Aún no hay entregas registradas en este mes' : 'Sin coincidencias con el filtro'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {entregadosPorDia.map(({ dia, grupos }) => {
                  // Si se está buscando un paciente, se abren todos los días
                  const abierto = busqueda.trim() !== '' || diasAbiertos.has(dia);
                  return (
                    <div key={dia} className="card overflow-hidden">
                      <button onClick={() => alternarDia(dia)}
                        className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors">
                        <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
                          <ChevronRight size={15} className={`text-slate-400 transition-transform ${abierto ? 'rotate-90' : ''}`} />
                          {dia === 'sin-fecha' ? 'Sin fecha' : etiquetaDia(dia)}
                        </span>
                        <span className="badge badge-green">{grupos.length}</span>
                      </button>
                      {abierto && (
                        <div className="border-t border-slate-100 divide-y divide-slate-100">
                          {grupos.map(g => (
                            <div key={g.key} className="px-4 py-3 flex items-center gap-3">
                              <div className="flex-1 min-w-0">
                                <p className="font-semibold text-slate-800 text-sm truncate">{g.paciente_nombre}</p>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold border ${CATEGORIAS[g.categoria].badge}`}>
                                    {CATEGORIAS[g.categoria].icon} {CATEGORIAS[g.categoria].label}
                                  </span>
                                  <span className="text-xs text-slate-500">{g.estudios.join(' · ')}</span>
                                </div>
                                {g.fecha_entrega && (
                                  <p className="text-xs text-green-700 mt-1 font-medium">
                                    {new Date(g.fecha_entrega).toLocaleTimeString('es-GT', {
                                      timeZone: 'America/Guatemala', hour: '2-digit', minute: '2-digit', hour12: false,
                                    })}
                                    {g.nombre_entregado_por ? ` · ${g.nombre_entregado_por}` : ''}
                                  </p>
                                )}
                              </div>
                              <button onClick={() => setADeshacer(g)} disabled={procesando === g.key} title="Deshacer entrega"
                                className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white border border-transparent hover:border-slate-200 transition-colors disabled:opacity-40">
                                <Undo2 size={15} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};

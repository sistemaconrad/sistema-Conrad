import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LogOut, CheckCircle2, Clock, Search, RefreshCw, ChevronLeft, ChevronRight,
  Undo2, FlaskConical, HeartPulse, ClipboardCheck, AlertCircle, User, CalendarDays, PieChart, LayoutDashboard
} from 'lucide-react';
import './ResultadosPage.css';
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
  // Solo en pendientes: estudios de esta misma visita/categoría que ya se entregaron
  hechos: { id: string; estudio: string; fecha_entrega: string | null }[];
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
        hechos: [],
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

      const gruposPend = agrupar(filasPend);

      // Estudios YA entregados de esos mismos pacientes (misma visita y categoría),
      // para mostrar el avance: "2 de 4 entregados".
      const idsConsulta = [...new Set(gruposPend.map(g => g.consulta_id))];
      const hechosPorGrupo = new Map<string, Grupo['hechos']>();
      for (let i = 0; i < idsConsulta.length; i += 100) {
        const lote = idsConsulta.slice(i, i + 100);
        const filasHechas = await traerTodo((desde, hasta) =>
          supabase
            .from('v_entregas_resultados')
            .select('*')
            .eq('entregado', true)
            .in('consulta_id', lote)
            .order('detalle_consulta_id', { ascending: true })
            .range(desde, hasta)
        );
        for (const f of filasHechas) {
          const k = `${f.consulta_id}|${f.categoria}`;
          const lista = hechosPorGrupo.get(k) || [];
          lista.push({ id: f.detalle_consulta_id, estudio: f.estudio_nombre, fecha_entrega: f.fecha_entrega });
          hechosPorGrupo.set(k, lista);
        }
      }
      for (const g of gruposPend) g.hechos = hechosPorGrupo.get(`${g.consulta_id}|${g.categoria}`) || [];

      setPendientes(gruposPend);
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
    setToast({
      message: `Entregado a ${g.paciente_nombre}${g.estudios.length === 1 ? ` · ${g.estudios[0]}` : ''}`,
      type: 'success',
    });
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

  // Un estudio suelto de un grupo, para entregarlo o deshacerlo de forma individual
  const subgrupo = (g: Grupo, i: number): Grupo => ({
    ...g,
    key: g.ids[i],
    ids: [g.ids[i]],
    estudios: [g.estudios[i]],
  });

  // Hay una operación en curso sobre este grupo (completo o sobre uno de sus estudios)
  const ocupado = (g: Grupo) =>
    procesando !== null && (procesando === g.key || g.ids.includes(procesando));

  const filtrar = useCallback((lista: Grupo[]) => {
    const q = busqueda.trim().toLowerCase();
    return lista.filter(g =>
      (filtro === 'TODOS' || g.categoria === filtro) &&
      (!q || g.paciente_nombre.toLowerCase().includes(q))
    );
  }, [busqueda, filtro]);

  const [orden, setOrden] = useState<'antiguos' | 'recientes'>('antiguos');
  const pendientesVista = useMemo(() => filtrar(pendientes).sort((a, b) => orden === 'antiguos' ? a.fecha.localeCompare(b.fecha) : b.fecha.localeCompare(a.fecha)), [filtrar, pendientes, orden]);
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

  const total = pendientes.length;
  const segmentos = ([['EKG', '#10a987'], ['PAP', '#a855f7'], ['LAB', '#38a0ef']] as [Categoria, string][]).map(([categoria, color]) => ({ categoria, color, cantidad: conteo(categoria) }));
  let acumulado = 0;
  const gradiente = segmentos.map(({color, cantidad}) => {
    const inicio = acumulado;
    acumulado += total ? cantidad / total * 100 : 0;
    return `${color} ${inicio}% ${acumulado}%`;
  }).join(', ');
  const irA = (destino: 'pendientes' | 'entregados', categoria: FiltroCategoria = 'TODOS') => {
    setVista(destino); setFiltro(categoria);
    if (destino === 'pendientes') setMesVista(mesActualGT());
  };
  return (
    <div className="resultados-shell">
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

      <aside className="resultados-sidebar">
        <div className="resultados-brand"><FlaskConical size={28} /><div><strong>CONRAD</strong><small>Gestión de resultados</small></div></div>
        <nav aria-label="Navegación de resultados">
          <span className="resultados-nav-label">RESULTADOS</span>
          <button className={vista === 'pendientes' && filtro === 'TODOS' ? 'active' : ''} onClick={() => irA('pendientes')}><LayoutDashboard size={19}/> Pendientes <span>{total}</span></button>
          {(['LAB','PAP','EKG'] as Categoria[]).map(c => <button key={c} className={vista === 'pendientes' && filtro === c ? 'active' : ''} onClick={() => irA('pendientes', c)}>{CATEGORIAS[c].icon} {CATEGORIAS[c].label}<span>{conteo(c)}</span></button>)}
          <button className={vista === 'entregados' ? 'active' : ''} onClick={() => irA('entregados')}><CheckCircle2 size={19}/> Entregados</button>
        </nav>
        <div className="resultados-session"><User size={20}/><div><small>Sesión activa</small><strong>{nombreUsuario}</strong></div><button onClick={onLogout} aria-label="Cerrar sesión"><LogOut size={18}/></button></div>
      </aside>
      <div className="resultados-workspace">
      <header className="resultados-header">
        <div className="flex items-center gap-3 min-w-0"><div className="resultados-header-icon"><ClipboardCheck size={29}/></div><div><h1>Entrega de Resultados</h1><p>Gestiona y entrega los resultados de los estudios.</p></div></div>
        <div className="flex items-center gap-2"><button onClick={cargar} disabled={loading} title="Actualizar" className="resultados-tool"><RefreshCw size={18} className={loading ? 'animate-spin' : ''}/></button><button onClick={onLogout} className="resultados-tool"><LogOut size={17}/> <span>Salir</span></button></div>
      </header>
      <main className="resultados-main">
        <div className="resultados-metrics">
          {[
            {label:'Pendientes', value:total, tone:'mint', icon:<ClipboardCheck size={25}/>, categoria:'TODOS' as FiltroCategoria},
            {label:'Laboratorio', value:conteo('LAB'), tone:'blue', icon:<FlaskConical size={25}/>, categoria:'LAB' as FiltroCategoria},
            {label:'Papanicolaou', value:conteo('PAP'), tone:'purple', icon:<ClipboardCheck size={25}/>, categoria:'PAP' as FiltroCategoria},
            {label:'EKG', value:conteo('EKG'), tone:'orange', icon:<HeartPulse size={25}/>, categoria:'EKG' as FiltroCategoria},
          ].map(m => <button key={m.label} onClick={() => irA('pendientes', m.categoria)} className={`resultados-metric ${m.tone}`}><span className="metric-icon">{m.icon}</span><span><strong>{m.value}</strong><small>{m.label}</small></span></button>)}
        </div>
        {/* ── Búsqueda y filtros ── */}
        <div className="resultados-filters">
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

        <div className="resultados-columns">
        <div className="min-w-0">
        {vista === 'pendientes' ? (
          /* ── PENDIENTES ── */
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Clock size={17} className="text-amber-500" />
              <h2 className="text-base font-black text-slate-800">Pendientes de entrega</h2>
              <span className="badge badge-amber">{pendientesVista.length}</span>
              <select aria-label="Orden de resultados" value={orden} onChange={e => setOrden(e.target.value as 'antiguos' | 'recientes')} className="resultados-sort"><option value="antiguos">Más antiguos</option><option value="recientes">Más recientes</option></select>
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
                  const multiple = g.ids.length > 1;
                  const totalEstudios = g.ids.length + g.hechos.length;
                  const hayDesglose = totalEstudios > 1;
                  const ocupadoG = ocupado(g);
                  return (
                    <div key={g.key}
                      className={`card resultados-patient p-4 border-l-4 ${atrasado ? 'border-l-red-400' : 'border-l-amber-400'}`}>
                      <div className="flex items-center gap-3">
                        <span className="resultados-avatar"><User size={23}/></span>
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-slate-900 text-sm sm:text-base break-words">{g.paciente_nombre}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold border ${CATEGORIAS[g.categoria].badge}`}>
                              {CATEGORIAS[g.categoria].icon} {CATEGORIAS[g.categoria].label}
                            </span>
                            <span className="text-xs text-slate-600">
                              {hayDesglose
                                ? `${g.hechos.length} de ${totalEstudios} entregados`
                                : g.estudios[0]}
                            </span>
                          </div>
                          <p className={`text-xs mt-1.5 font-semibold ${atrasado ? 'text-red-600' : 'text-slate-400'}`}>
                            <CalendarDays size={13} className="inline mr-1"/> {textoAntiguedad(dias)} · {fechaCorta(g.fecha)}
                          </p>
                        </div>
                        {(!hayDesglose || multiple) && (
                          <button onClick={() => marcarEntregado(g)} disabled={ocupadoG}
                            className="btn-primary shrink-0 px-3 sm:px-4 py-2.5 text-xs sm:text-sm">
                            <CheckCircle2 size={15} />
                            {procesando === g.key
                              ? 'Guardando...'
                              : multiple
                                ? (g.hechos.length > 0 ? `Entregar los que faltan (${g.ids.length})` : `Entregar todos (${g.ids.length})`)
                                : 'Marcar entregado'}
                          </button>
                        )}
                      </div>

                      {/* Desglose: cada estudio se puede entregar por separado */}
                      {hayDesglose && (
                        <ul className="mt-3 rounded-xl border border-slate-100 bg-slate-50/60 divide-y divide-slate-100">
                          {g.hechos.map(h => (
                            <li key={h.id} className="flex items-center justify-between gap-3 px-3 py-2">
                              <span className="text-sm text-slate-400 line-through min-w-0">{h.estudio}</span>
                              <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-green-700">
                                <CheckCircle2 size={13} /> Entregado
                              </span>
                            </li>
                          ))}
                          {g.ids.map((id, i) => (
                            <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
                              <span className="text-sm text-slate-700 min-w-0">{g.estudios[i]}</span>
                              <button onClick={() => marcarEntregado(subgrupo(g, i))} disabled={ocupadoG}
                                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-teal-200 text-teal-700 bg-white hover:bg-teal-50 transition-colors disabled:opacity-40">
                                <CheckCircle2 size={13} />
                                {procesando === id ? 'Guardando...' : 'Marcar entregado'}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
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
                          {grupos.map(g => {
                            const multiple = g.ids.length > 1;
                            const ocupadoG = ocupado(g);
                            return (
                              <div key={g.key} className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  <div className="flex-1 min-w-0">
                                    <p className="font-semibold text-slate-800 text-sm truncate">{g.paciente_nombre}</p>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold border ${CATEGORIAS[g.categoria].badge}`}>
                                        {CATEGORIAS[g.categoria].icon} {CATEGORIAS[g.categoria].label}
                                      </span>
                                      <span className="text-xs text-slate-500">
                                        {multiple ? `${g.ids.length} estudios` : g.estudios[0]}
                                      </span>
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
                                  <button onClick={() => setADeshacer(g)} disabled={ocupadoG}
                                    title={multiple ? 'Deshacer todos' : 'Deshacer entrega'}
                                    className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white border border-transparent hover:border-slate-200 transition-colors disabled:opacity-40">
                                    <Undo2 size={15} />
                                  </button>
                                </div>

                                {/* Desglose: cada estudio se puede deshacer por separado */}
                                {multiple && (
                                  <ul className="mt-2 rounded-xl border border-slate-100 bg-slate-50/60 divide-y divide-slate-100">
                                    {g.ids.map((id, i) => (
                                      <li key={id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                                        <span className="text-xs text-slate-600 min-w-0">{g.estudios[i]}</span>
                                        <button onClick={() => setADeshacer(subgrupo(g, i))} disabled={ocupadoG}
                                          title="Deshacer solo este estudio"
                                          className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white border border-transparent hover:border-slate-200 transition-colors disabled:opacity-40">
                                          <Undo2 size={13} />
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
        </div>
        <aside className="resultados-insights">
          <section className="resultados-panel"><h2><PieChart size={20}/> Resultados por tipo</h2><p>Distribución de pendientes</p>
            <div className="resultados-donut" role="img" aria-label={segmentos.map(s => `${CATEGORIAS[s.categoria].label}: ${s.cantidad}`).join(', ')} style={{background: total ? `conic-gradient(${gradiente})` : '#e2e8f0'}}><div><strong>{total}</strong><small>Pendientes</small></div></div>
            {segmentos.map(s => <div className="resultados-legend" key={s.categoria}><i style={{background:s.color}}/><span>{CATEGORIAS[s.categoria].label}</span><strong>{s.cantidad} ({total ? Math.round(s.cantidad / total * 100) : 0}%)</strong></div>)}
          </section>
          <section className="resultados-panel"><h2><ClipboardCheck size={20}/> Estado general</h2><p>{nombreMes(mesVista)}</p><button className="resultados-status delivered" onClick={() => irA('entregados')}><CheckCircle2 size={19}/> Entregados <strong>{entregados.length}</strong></button><button className="resultados-status waiting" onClick={() => irA('pendientes')}><Clock size={19}/> Pendientes totales <strong>{total}</strong></button><div className="resultados-overdue"><AlertCircle size={17}/><span>{pendientes.filter(g => diasDesde(g.fecha) >= 3).length} pendientes con 3 días o más</span></div></section>
        </aside>
        </div>
      </main>
      </div>
    </div>
  );
};
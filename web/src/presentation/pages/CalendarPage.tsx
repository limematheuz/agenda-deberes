import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { tareaOcurreEnDia } from "../../domain/agenda";
import { formatLong, todayISO } from "../../domain/dates";
import { tipoLabel, type ClaseSemanal, type ConfigCalendarioExterno, type ISODate, type NotaBloc, type Recordatorio } from "../../domain/entities";
import type { AgendaCloudState } from "../../domain/ports";
import { describeDays } from "../../domain/urgency";
import { CalendarHeader } from "../components/CalendarHeader/CalendarHeader";
import { DayPanel } from "../components/DayPanel/DayPanel";
import { Dialog } from "../components/Dialog/Dialog";
import { Icon } from "../components/Icon/Icon";
import { MonthView } from "../components/MonthView/MonthView";
import { NotificationPanel } from "../components/NotificationPanel/NotificationPanel";
import { NotesSection, RemindersSection } from "../components/RemindersSection/RemindersSection";
import { SchoolCalendarModal } from "../components/SchoolCalendarModal/SchoolCalendarModal";
import {
  detectarExtensionInstaladaDOM,
  enviarConfiguracionAExtension,
  forzarSincronizacionExtension,
  solicitarEstadoExtension,
  type EstadoExtensionAutoSync,
} from "../../infrastructure/ical/extension-bridge";
import {
  desvincularCarpetaIcs,
  importarFestivosEscolaresBarcelona,
  limpiarTareasImportadasYDuplicadas,
  obtenerEstadoCarpetaVinculada,
  revisarCarpetaVinculadaIcs,
  sincronizarDesdeUrlIcs,
  sincronizarTextosIcs,
  vincularCarpetaDescargasIcs,
  type DependenciasSyncIcs,
  type ResultadoSincronizacionIcs,
} from "../../infrastructure/ical/ical-sync.service";
import { obtenerIniciales, Sidebar, type SeccionApp, type UserProfile } from "../components/Sidebar/Sidebar";
import { CategoriesModal } from "../components/SubjectsManager/CategoriesModal";
import { SectionsModal } from "../components/SubjectsManager/SectionsModal";
import { ColorPalettePicker } from "../components/ColorPalettePicker/ColorPalettePicker";
import { Toolbar } from "../components/Toolbar/Toolbar";
import { Toast } from "../components/Toast/Toast";
import { GlobalTooltip } from "../components/Tooltip/GlobalTooltip";
import { WeekView } from "../components/WeekView/WeekView";
import { WeeklySchedule } from "../components/WeeklySchedule/WeeklySchedule";
import { useAsignaturas } from "../hooks/useAsignaturas";
import { useCalendarView } from "../hooks/useCalendarView";
import { usePush } from "../hooks/usePush";
import { useSyncStatus } from "../hooks/useSyncStatus";
import { useTareas } from "../hooks/useTareas";
import { evaluarYNotificarPendientes, mostrarNotificacionDispositivo } from "../../infrastructure/push/local-notifier";
import { dispararPushInmediato, probarPushRemoto } from "../../infrastructure/push/web-push.gateway";
import { leerPreferenciasFiltrosLocal, tieneFiltrosPersonalizadosLocal, useTaskFilters } from "../hooks/useTaskFilters";
import { useUrgencyBadge } from "../hooks/useUrgencyBadge";
import { useServices } from "../ServicesContext";
import "./CalendarPage.css";

interface SubjectCategory { id: string; nombre: string; abierta: boolean }
const CATEGORY_KEY = "agenda-categorias-asignaturas";
const CATEGORY_ASSIGNMENTS_KEY = "agenda-categorias-asignaturas-mapa";
const PROFILE_KEY = "agenda-perfil-usuario";
const SCHEDULE_KEY = "agenda-horario-semanal";
const SCHEDULE_SHOW_KEY = "agenda-mostrar-clases-calendario";
const REMINDERS_KEY = "agenda-recordatorios-lista";
const NOTEPAD_KEY = "agenda-bloc-notas";
const EXTERNAL_CAL_KEY = "agenda-calendario-externo";
const DEFAULT_EXTERNAL_CAL: ConfigCalendarioExterno = {
  url: "",
  nombre: "Calendario .ics",
  autoSyncMinutos: 2,
  ultimaSincronizacion: null,
  totalImportados: 0,
  bloqueadoCloudflare: false,
  excluirDamAsix: true,
};
const DEFAULT_CATEGORIES: SubjectCategory[] = [{ id: "general", nombre: "General", abierta: true }];
const DEMO_SEED_IDS = new Set(["rec-demo-1", "rec-demo-2", "nota-demo-1"]);

const limpiarRecordatoriosDemo = (lista: readonly Recordatorio[]): Recordatorio[] =>
  lista.filter((r) => Boolean(r?.id) && !DEMO_SEED_IDS.has(r.id));

const limpiarNotasDemo = (lista: readonly NotaBloc[]): NotaBloc[] =>
  lista.filter((n) => Boolean(n?.id) && !DEMO_SEED_IDS.has(n.id));

export function CalendarPage() {
  const { auth, userData } = useServices();
  const [cloudCargado, setCloudCargado] = useState(false);
  const cloudListoPrevioRef = useRef(false);
  const tareasApi = useTareas();
  const asigApi = useAsignaturas();
  const push = usePush();
  const syncState = useSyncStatus();
  const cal = useCalendarView();

  const syncLabelDesktop =
    syncState.status === "syncing"
      ? "Sincronizando..."
      : syncState.status === "offline"
        ? syncState.pendingCount > 0
          ? `Sin conexión (${syncState.pendingCount} pend.)`
          : "Sin conexión · Local"
        : syncState.status === "pending" || syncState.status === "error"
          ? `${syncState.pendingCount} pend. · Reintentar`
          : "Sincronizado";

  const syncLabelMobile =
    syncState.status === "syncing"
      ? "Sincronizando cambios..."
      : syncState.status === "offline"
        ? syncState.pendingCount > 0
          ? `Sin conexión (${syncState.pendingCount} pendientes en el dispositivo)`
          : "Sin conexión (guardado localmente)"
        : syncState.status === "pending" || syncState.status === "error"
          ? `${syncState.pendingCount} pendientes · Toca para sincronizar`
          : "Sincronizado automáticamente";
  const mapa = useMemo(() => new Map(asigApi.asignaturas.map((a) => [a.id, a] as const)), [asigApi.asignaturas]);
  const filtros = useTaskFilters(tareasApi.tareas, mapa, (prefs) => {
    void userData.save({ filtrosTarea: prefs });
  });
  const [dia, setDia] = useState<ISODate | null>(null);
  const [modalCategorias, setModalCategorias] = useState(false);
  const [categoriaEditarId, setCategoriaEditarId] = useState<string | null>(null);
  const [categoriaBorrarId, setCategoriaBorrarId] = useState<string | null>(null);
  const [vistaCategorias, setVistaCategorias] = useState<"crear" | "lista">("crear");
  const [seccionInicialCat, setSeccionInicialCat] = useState<string>("general");

  const [modalSecciones, setModalSecciones] = useState(false);
  const [seccionEditarId, setSeccionEditarId] = useState<string | null>(null);
  const [modalCalendarioEscolar, setModalCalendarioEscolar] = useState(false);
  const [sincronizandoIcs, setSincronizandoIcs] = useState(false);
  const [carpetaIcsVinculada, setCarpetaIcsVinculada] = useState<string | null>(null);
  const [permisoCarpetaIcs, setPermisoCarpetaIcs] = useState<boolean>(true);
  const [ultimaLecturaCarpetaIcs, setUltimaLecturaCarpetaIcs] = useState<string | null>(null);
  const [extensionAutoSync, setExtensionAutoSync] = useState<EstadoExtensionAutoSync>(() => ({
    conectada: detectarExtensionInstaladaDOM(),
    version: null,
    ultimaRevision: null,
    estado: "idle",
    mensaje: null,
  }));
  const [mensajeEstadoIcs, setMensajeEstadoIcs] = useState<{
    texto: string;
    tipo: "info" | "exito" | "alerta";
  } | null>(null);
  const [calendarioExterno, setCalendarioExterno] = useState<ConfigCalendarioExterno>(() => {
    try {
      const raw = localStorage.getItem(EXTERNAL_CAL_KEY);
      return raw ? { ...DEFAULT_EXTERNAL_CAL, ...(JSON.parse(raw) as Partial<ConfigCalendarioExterno>) } : DEFAULT_EXTERNAL_CAL;
    } catch {
      return DEFAULT_EXTERNAL_CAL;
    }
  });

  const [editandoPerfil, setEditandoPerfil] = useState(false);
  const [nombrePerfil, setNombrePerfil] = useState("");
  const [cursoPerfil, setCursoPerfil] = useState("");
  const [colorPerfil, setColorPerfil] = useState("#3b82f6");

  const abrirGestor = (opciones?: {
    tab?: "asignaturas" | "secciones";
    seccionId?: string;
    editarAsignaturaId?: string | null;
    borrarAsignaturaId?: string | null;
    editarSeccionId?: string | null;
    vista?: "crear" | "lista";
  }): void => {
    if (opciones?.tab === "secciones") {
      setSeccionEditarId(opciones.editarSeccionId ?? null);
      setModalSecciones(true);
    } else {
      setCategoriaEditarId(opciones?.editarAsignaturaId ?? null);
      setCategoriaBorrarId(opciones?.borrarAsignaturaId ?? null);
      setVistaCategorias(opciones?.vista ?? "crear");
      setSeccionInicialCat(opciones?.seccionId ?? "general");
      setModalCategorias(true);
    }
  };

  const abrirPerfil = (): void => {
    setNombrePerfil(perfil.nombre);
    setCursoPerfil(perfil.curso);
    setColorPerfil(perfil.color);
    setEditandoPerfil(true);
  };
  const [seccion, setSeccion] = useState<SeccionApp>("calendario");
  const [barraContraida, setBarraContraida] = useState(false);
  const [tema, setTema] = useState<"claro" | "oscuro">(() => localStorage.getItem("agenda-tema") === "oscuro" ? "oscuro" : "claro");
  const [asignaturaInicial, setAsignaturaInicial] = useState<string | null>(null);
  const [menuMovil, setMenuMovil] = useState(false);
  const [toast, setToast] = useState<{ mensaje: string; tipo: "exito" | "error" } | null>(null);
  const [categorias, setCategorias] = useState<SubjectCategory[]>(() => {
    try { const guardadas = JSON.parse(localStorage.getItem(CATEGORY_KEY) ?? "[]") as SubjectCategory[]; return guardadas.length ? guardadas : DEFAULT_CATEGORIES; } catch { return DEFAULT_CATEGORIES; }
  });
  const [categoriaPorAsignatura, setCategoriaPorAsignatura] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(CATEGORY_ASSIGNMENTS_KEY) ?? "{}"); } catch { return {}; }
  });
  const [perfil, setPerfil] = useState<UserProfile>(() => {
    try {
      const guardado = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "{}") as Partial<UserProfile>;
      const etiquetaGuardada = guardado.curso?.trim() ?? "";
      return {
        nombre: guardado.nombre ?? "",
        curso: !etiquetaGuardada || /^(CFGS|Mi curso)/i.test(etiquetaGuardada) ? "Personal" : etiquetaGuardada,
        email: guardado.email ?? "",
        color: guardado.color ?? "#3b82f6",
      };
    } catch {
      return { nombre: "", curso: "Personal", email: "", color: "#3b82f6" };
    }
  });

  useEffect(() => {
    void auth.obtenerEmail().then((email) => {
      if (email) {
        setPerfil((actual) => ({
          ...actual,
          email,
          nombre: actual.nombre.trim() ? actual.nombre : email,
        }));
      }
    });
  }, [auth]);
  useEffect(() => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(perfil));
    if (cloudListoPrevioRef.current) void userData.save({ perfil });
  }, [perfil, userData]);
  const [horarioInicializado, setHorarioInicializado] = useState<boolean>(() => localStorage.getItem(SCHEDULE_KEY) !== null);
  const [clasesSemanales, setClasesSemanales] = useState<ClaseSemanal[]>(() => {
    try { return JSON.parse(localStorage.getItem(SCHEDULE_KEY) ?? "[]") as ClaseSemanal[]; } catch { return []; }
  });
  const [mostrarClasesEnCalendario, setMostrarClasesEnCalendario] = useState<boolean>(() => {
    return localStorage.getItem(SCHEDULE_SHOW_KEY) !== "false";
  });
  useEffect(() => {
    if (horarioInicializado) {
      localStorage.setItem(SCHEDULE_KEY, JSON.stringify(clasesSemanales));
      if (cloudListoPrevioRef.current) void userData.save({ clasesSemanales });
    }
  }, [clasesSemanales, horarioInicializado, userData]);
  useEffect(() => {
    localStorage.setItem(SCHEDULE_SHOW_KEY, String(mostrarClasesEnCalendario));
    if (cloudListoPrevioRef.current) void userData.save({ mostrarClasesEnCalendario });
  }, [mostrarClasesEnCalendario, userData]);
  useEffect(() => {
    if (cloudCargado && !horarioInicializado && asigApi.asignaturas.length > 0) {
      const a0 = asigApi.asignaturas[0];
      const a1 = asigApi.asignaturas[1] ?? a0;
      const a2 = asigApi.asignaturas[2] ?? a0;
      const a3 = asigApi.asignaturas[3] ?? a1;
      setClasesSemanales([
        { id: "c-lun-1", diaSemana: 1, horaInicio: "08:30", horaFin: "10:00", asignaturaId: a0.id, aula: "Sala Norte" },
        { id: "c-lun-2", diaSemana: 1, horaInicio: "10:30", horaFin: "12:00", asignaturaId: a1.id, aula: "Oficina" },
        { id: "c-mar-1", diaSemana: 2, horaInicio: "09:00", horaFin: "11:00", asignaturaId: a2.id, aula: "Online" },
        { id: "c-mie-1", diaSemana: 3, horaInicio: "08:30", horaFin: "10:00", asignaturaId: a0.id, aula: "Sala Norte" },
        { id: "c-jue-1", diaSemana: 4, horaInicio: "11:00", horaFin: "13:00", asignaturaId: a3.id, aula: "Centro deportivo" },
        { id: "c-vie-1", diaSemana: 5, horaInicio: "09:00", horaFin: "10:30", asignaturaId: a2.id, aula: "Sala B" },
      ]);
      setHorarioInicializado(true);
    }
  }, [asigApi.asignaturas, horarioInicializado, cloudCargado]);
  const guardarClaseSemanal = (datos: Omit<ClaseSemanal, "id">, idEditar?: string): void => {
    setHorarioInicializado(true);
    if (idEditar) {
      setClasesSemanales((actual) => actual.map((c) => c.id === idEditar ? { ...datos, id: idEditar } : c));
      setToast({ mensaje: "Bloque del horario actualizado.", tipo: "exito" });
    } else {
      setClasesSemanales((actual) => [...actual, { ...datos, id: `clase-${Date.now()}` }]);
      setToast({ mensaje: "Bloque añadido al horario semanal.", tipo: "exito" });
    }
  };
  const borrarClaseSemanal = (id: string): void => {
    setHorarioInicializado(true);
    setClasesSemanales((actual) => actual.filter((c) => c.id !== id));
    setToast({ mensaje: "Bloque quitado del horario.", tipo: "exito" });
  };

  const [recordatorios, setRecordatorios] = useState<Recordatorio[]>(() => {
    try {
      const raw = localStorage.getItem(REMINDERS_KEY);
      if (raw === null) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? limpiarRecordatoriosDemo(parsed as Recordatorio[]) : [];
    } catch {
      return [];
    }
  });
  const [notasBloc, setNotasBloc] = useState<NotaBloc[]>(() => {
    try {
      const raw = localStorage.getItem(NOTEPAD_KEY);
      if (raw === null) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? limpiarNotasDemo(parsed as NotaBloc[]) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    let cancelado = false;
    void Promise.all([auth.obtenerEmail(), userData.load()]).then(([emailSesion, remoto]) => {
      if (cancelado) return;
      const migracionNube: Partial<AgendaCloudState> = {};

      if (remoto) {
        if (remoto.perfil) {
          const emailRemoto = remoto.perfil.email?.trim().toLowerCase() ?? "";
          const emailActual = emailSesion?.trim().toLowerCase() ?? "";
          const perteneceAOtraCuenta = Boolean(emailActual && emailRemoto && emailRemoto !== emailActual);
          if (!perteneceAOtraCuenta) {
            setPerfil((actual) => {
              const emailFinal = emailSesion || actual.email || remoto.perfil?.email || "";
              const nombreRemoto = remoto.perfil?.nombre?.trim() ?? "";
              return {
                ...actual,
                ...remoto.perfil,
                email: emailFinal,
                nombre: nombreRemoto || actual.nombre.trim() || emailFinal,
              };
            });
          } else {
            setPerfil({
              nombre: emailSesion ?? "",
              curso: "Personal",
              email: emailSesion ?? "",
              color: "#3b82f6",
            });
          }
        } else if (emailSesion) {
          setPerfil((actual) => ({
            ...actual,
            email: emailSesion,
            nombre: actual.nombre.trim() || emailSesion,
          }));
        }
        if (Array.isArray(remoto.categorias) && remoto.categorias.length > 0) setCategorias(remoto.categorias);
        if (remoto.categoriaPorAsignatura) setCategoriaPorAsignatura(remoto.categoriaPorAsignatura);
        if (Array.isArray(remoto.clasesSemanales)) {
          setClasesSemanales(remoto.clasesSemanales);
          setHorarioInicializado(true);
        }
        if (typeof remoto.mostrarClasesEnCalendario === "boolean") {
          setMostrarClasesEnCalendario(remoto.mostrarClasesEnCalendario);
        }
        if (Array.isArray(remoto.recordatorios)) {
          const limpios = limpiarRecordatoriosDemo(remoto.recordatorios);
          setRecordatorios(limpios);
          if (limpios.length !== remoto.recordatorios.length) {
            migracionNube.recordatorios = limpios;
          }
        }
        if (Array.isArray(remoto.notasBloc)) {
          const limpias = limpiarNotasDemo(remoto.notasBloc);
          setNotasBloc(limpias);
          if (limpias.length !== remoto.notasBloc.length) {
            migracionNube.notasBloc = limpias;
          }
        }
        if (remoto.filtrosTarea) {
          filtros.hidratarPreferencias(remoto.filtrosTarea);
        } else if (tieneFiltrosPersonalizadosLocal()) {
          migracionNube.filtrosTarea = leerPreferenciasFiltrosLocal();
        }
        if (remoto.calendarioExterno?.url) {
          setCalendarioExterno((actual) => ({ ...actual, ...remoto.calendarioExterno }));
        }
      } else {
        if (emailSesion) {
          setPerfil((actual) => ({
            ...actual,
            email: emailSesion,
            nombre: actual.nombre.trim() || emailSesion,
          }));
        }
        if (tieneFiltrosPersonalizadosLocal()) {
          migracionNube.filtrosTarea = leerPreferenciasFiltrosLocal();
        }
      }

      if (Object.keys(migracionNube).length > 0) {
        void userData.save(migracionNube);
      }
      setCloudCargado(true);
    });
    return () => { cancelado = true; };
  }, [userData]);

  useEffect(() => {
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(recordatorios));
    if (cloudListoPrevioRef.current) void userData.save({ recordatorios });
  }, [recordatorios, userData]);
  useEffect(() => {
    localStorage.setItem(NOTEPAD_KEY, JSON.stringify(notasBloc));
    if (cloudListoPrevioRef.current) void userData.save({ notasBloc });
  }, [notasBloc, userData]);
  useEffect(() => {
    localStorage.setItem(EXTERNAL_CAL_KEY, JSON.stringify(calendarioExterno));
    if (cloudListoPrevioRef.current) void userData.save({ calendarioExterno });
  }, [calendarioExterno, userData]);

  useEffect(() => {
    void obtenerEstadoCarpetaVinculada().then((est) => {
      setCarpetaIcsVinculada(est.nombre);
      setPermisoCarpetaIcs(est.permisoConcedido);
    });
  }, []);

  const syncIcsEnCursoRef = useRef(false);
  const depsIcsRef = useRef<() => DependenciasSyncIcs>(() => {
    throw new Error("No inicializado");
  });
  depsIcsRef.current = (): DependenciasSyncIcs => {
    const seccionFpgs =
      categorias.find((c) => /fpgs|cfgs|escuela|uni|curso|grado/i.test(c.nombre))?.id ??
      categorias[0]?.id ??
      "general";
    return {
      tareasActuales: tareasApi.tareas,
      asignaturasActuales: asigApi.asignaturas,
      seccionEscolarId: seccionFpgs,
      excluirDamAsix: calendarioExterno.excluirDamAsix ?? true,
      crearTarea: tareasApi.add,
      actualizarTarea: tareasApi.update,
      borrarTarea: tareasApi.remove,
      marcarTareaHecha: tareasApi.toggle,
      crearAsignatura: async (nueva) => {
        const creada = await asigApi.add(nueva);
        if (!creada) throw new Error("No se pudo crear la asignatura");
        return creada;
      },
      asignarCategoria: (asignaturaId, categoriaId) => {
        setCategoriaPorAsignatura((actual) => ({ ...actual, [asignaturaId]: categoriaId }));
      },
      asegurarFiltroFestivo: () => {
        filtros.asegurarFiltro("festivo", "Festivos", "#f59e0b");
      },
      recargarTareas: tareasApi.reload,
    };
  };

  const aplicarResultadoIcs = (res: ResultadoSincronizacionIcs, silencioso = false): void => {
    if (!res.ok) {
      if (res.bloqueadoCloudflare) {
        setCalendarioExterno((actual) => ({ ...actual, bloqueadoCloudflare: true }));
        if (!silencioso) {
          setMensajeEstadoIcs({
            texto: extensionAutoSync.conectada
              ? "Enlace guardado y enviado a la extensión de Chrome: ahora actualizará tus tareas sola cada pocos minutos."
              : "Enlace guardado. Instala arriba la extensión Auto-Sync de Chrome para que tus tareas se actualicen solas cada 1 o 2 minutos sin descargar archivos.",
            tipo: "info",
          });
        }
        return;
      }
      if (!silencioso && res.error) {
        setMensajeEstadoIcs({
          texto: res.error,
          tipo: "alerta",
        });
      }
      return;
    }

    const ahoraIso = new Date().toISOString();
    setCalendarioExterno((actual) => ({
      ...actual,
      ultimaSincronizacion: ahoraIso,
      totalImportados: res.totalEnFeed,
      bloqueadoCloudflare: false,
    }));

    const resumenCambios =
      res.creados === 0 && res.actualizados === 0
        ? `Calendario al día (${res.totalEnFeed} eventos revisados, sin cambios nuevos).`
        : `Sincronizados ${res.totalEnFeed} eventos: ${res.creados} nuevos y ${res.actualizados} actualizados.`;

    if (!silencioso || res.creados > 0 || res.actualizados > 0) {
      setMensajeEstadoIcs({ texto: resumenCambios, tipo: "exito" });
      setToast({ mensaje: resumenCambios, tipo: "exito" });
    }
  };

  const guardarYSincronizarUrlIcs = async (nuevaUrl: string, autoSyncMinutos: number): Promise<void> => {
    setCalendarioExterno((actual) => ({
      ...actual,
      url: nuevaUrl,
      autoSyncMinutos,
      bloqueadoCloudflare: false,
    }));
    if (!nuevaUrl || syncIcsEnCursoRef.current) return;
    syncIcsEnCursoRef.current = true;
    setSincronizandoIcs(true);
    setMensajeEstadoIcs(null);
    try {
      const res = await sincronizarDesdeUrlIcs(nuevaUrl, depsIcsRef.current());
      aplicarResultadoIcs(res, false);
    } finally {
      syncIcsEnCursoRef.current = false;
      setSincronizandoIcs(false);
    }
  };

  const borrarUrlIcs = (): void => {
    setCalendarioExterno((actual) => ({
      ...actual,
      url: "",
      bloqueadoCloudflare: false,
    }));
    setMensajeEstadoIcs({
      texto: "Enlace eliminado de tu cuenta. Tus tareas ya guardadas se mantienen intactas.",
      tipo: "info",
    });
  };

  const importarArchivoIcs = async (archivo: File): Promise<void> => {
    if (syncIcsEnCursoRef.current) return;
    syncIcsEnCursoRef.current = true;
    setSincronizandoIcs(true);
    setMensajeEstadoIcs(null);
    try {
      const texto = await archivo.text();
      const res = await sincronizarTextosIcs(texto, depsIcsRef.current());
      aplicarResultadoIcs(res, false);
    } catch (e) {
      setMensajeEstadoIcs({
        texto: e instanceof Error ? e.message : "No se pudo leer el archivo .ics.",
        tipo: "alerta",
      });
    } finally {
      syncIcsEnCursoRef.current = false;
      setSincronizandoIcs(false);
    }
  };

  const vincularCarpetaEscolar = async (): Promise<void> => {
    try {
      const nombre = await vincularCarpetaDescargasIcs();
      if (!nombre) return;
      setCarpetaIcsVinculada(nombre);
      setPermisoCarpetaIcs(true);
      setSincronizandoIcs(true);
      const res = await revisarCarpetaVinculadaIcs(depsIcsRef.current(), true, true);
      setSincronizandoIcs(false);
      setUltimaLecturaCarpetaIcs(new Date().toISOString());
      if (res && !res.permisoDenegado) aplicarResultadoIcs(res, false);
      else {
        setMensajeEstadoIcs({
          texto: `Carpeta «${nombre}» vinculada. Se sincronizará automáticamente cada ${calendarioExterno.autoSyncMinutos || 2} min.`,
          tipo: "exito",
        });
      }
    } catch {
      setSincronizandoIcs(false);
    }
  };

  const desvincularCarpetaEscolar = async (): Promise<void> => {
    await desvincularCarpetaIcs();
    setCarpetaIcsVinculada(null);
    setPermisoCarpetaIcs(false);
    setUltimaLecturaCarpetaIcs(null);
    setMensajeEstadoIcs({ texto: "Carpeta local desvinculada.", tipo: "info" });
  };

  const reactivarPermisoCarpetaEscolar = async (): Promise<void> => {
    if (syncIcsEnCursoRef.current) return;
    syncIcsEnCursoRef.current = true;
    setSincronizandoIcs(true);
    try {
      const res = await revisarCarpetaVinculadaIcs(depsIcsRef.current(), true, true);
      if (res?.permisoDenegado) {
        setPermisoCarpetaIcs(false);
      } else {
        setPermisoCarpetaIcs(true);
        setUltimaLecturaCarpetaIcs(new Date().toISOString());
        if (res) aplicarResultadoIcs(res, false);
      }
    } finally {
      syncIcsEnCursoRef.current = false;
      setSincronizandoIcs(false);
    }
  };

  const cambiarIntervaloAutoSync = (minutos: number): void => {
    setCalendarioExterno((actual) => ({ ...actual, autoSyncMinutos: minutos }));
  };

  const limpiezaInicialHechaRef = useRef(false);
  useEffect(() => {
    if (!cloudCargado || limpiezaInicialHechaRef.current) return;
    limpiezaInicialHechaRef.current = true;
    void limpiarTareasImportadasYDuplicadas(depsIcsRef.current());
  }, [cloudCargado]);

  const cambiarFiltroDamAsix = (excluir: boolean): void => {
    setCalendarioExterno((actual) => ({ ...actual, excluirDamAsix: excluir }));
    if (excluir) {
      void limpiarTareasImportadasYDuplicadas({
        ...depsIcsRef.current(),
        excluirDamAsix: true,
      }).then((eliminadas) => {
        if (eliminadas > 0) {
          setToast({ mensaje: `Ocultadas ${eliminadas} entregas de DAM / ASIX o duplicadas.`, tipo: "exito" });
        }
      });
    }
  };

  const cargarFestivosEscolares = async (): Promise<void> => {
    if (syncIcsEnCursoRef.current) return;
    syncIcsEnCursoRef.current = true;
    setSincronizandoIcs(true);
    try {
      const { creados, total } = await importarFestivosEscolaresBarcelona(depsIcsRef.current());
      const msg =
        creados > 0
          ? `Añadidos ${creados} festivos y periodos vacacionales (curs 2026–2027) bajo el filtro «Festivos».`
          : `Los ${total} festivos oficiales del curso 2026–2027 ya están cargados en tu calendario.`;
      setMensajeEstadoIcs({ texto: msg, tipo: "exito" });
      setToast({ mensaje: msg, tipo: "exito" });
    } finally {
      syncIcsEnCursoRef.current = false;
      setSincronizandoIcs(false);
    }
  };

  const activarEscuchaRapidaDescarga = (): void => {
    if (!carpetaIcsVinculada) return;
    setMensajeEstadoIcs({
      texto: `Esperando descarga en «${carpetaIcsVinculada}»… se importará automáticamente en cuanto baje.`,
      tipo: "info",
    });
    let intentos = 0;
    const idRapido = window.setInterval(() => {
      intentos++;
      if (intentos > 18) {
        window.clearInterval(idRapido);
        return;
      }
      if (syncIcsEnCursoRef.current) return;
      syncIcsEnCursoRef.current = true;
      void revisarCarpetaVinculadaIcs(depsIcsRef.current(), false, false)
        .then((res) => {
          if (res) {
            aplicarResultadoIcs(res, false);
            window.clearInterval(idRapido);
          }
        })
        .finally(() => {
          syncIcsEnCursoRef.current = false;
        });
    }, 1000);
  };

  // Sincronización automática por URL cada N minutos (por defecto cada 2 min) cuando el servidor escolar es accesible
  useEffect(() => {
    if (!cloudCargado || !calendarioExterno.url || calendarioExterno.bloqueadoCloudflare) return;
    const intervaloMs = Math.max(1, calendarioExterno.autoSyncMinutos || 2) * 60_000;
    const ejecutar = async (): Promise<void> => {
      if (syncIcsEnCursoRef.current) return;
      syncIcsEnCursoRef.current = true;
      try {
        const res = await sincronizarDesdeUrlIcs(calendarioExterno.url, depsIcsRef.current());
        aplicarResultadoIcs(res, true);
      } finally {
        syncIcsEnCursoRef.current = false;
      }
    };
    void ejecutar();
    const timer = window.setInterval(() => void ejecutar(), intervaloMs);
    return () => window.clearInterval(timer);
  }, [cloudCargado, calendarioExterno.url, calendarioExterno.autoSyncMinutos, calendarioExterno.bloqueadoCloudflare]);

  // Vigilancia automática de la carpeta local vinculada:
  // 1) Detección rápida cada 5 s cuando cambia la huella del archivo .ics.
  // 2) Re-sincronización periódica completa cada X min (`autoSyncMinutos`) + al volver a enfocar la app.
  useEffect(() => {
    if (!cloudCargado || !carpetaIcsVinculada) return;
    const intervaloMinMs = Math.max(1, calendarioExterno.autoSyncMinutos || 2) * 60_000;

    const ejecutarRevision = async (forzarCompleta: boolean): Promise<void> => {
      if (syncIcsEnCursoRef.current) return;
      syncIcsEnCursoRef.current = true;
      try {
        const res = await revisarCarpetaVinculadaIcs(depsIcsRef.current(), forzarCompleta, false);
        if (res?.permisoDenegado) {
          setPermisoCarpetaIcs(false);
          return;
        }
        setPermisoCarpetaIcs(true);
        setUltimaLecturaCarpetaIcs(new Date().toISOString());
        if (res) aplicarResultadoIcs(res, true);
      } finally {
        syncIcsEnCursoRef.current = false;
      }
    };

    void ejecutarRevision(true);
    const timerRapido = window.setInterval(() => void ejecutarRevision(false), 5000);
    const timerPeriodico = window.setInterval(() => void ejecutarRevision(true), intervaloMinMs);
    const onFocus = (): void => void ejecutarRevision(false);
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(timerRapido);
      window.clearInterval(timerPeriodico);
      window.removeEventListener("focus", onFocus);
    };
  }, [cloudCargado, carpetaIcsVinculada, calendarioExterno.autoSyncMinutos]);

  const avisoSesionExtMostradoRef = useRef(false);

  // Puente automático con la extensión de Chrome (CalendarAppio Auto-Sync):
  // Recibe actualizaciones cada 1–2 min sin descargar archivos y envía automáticamente la URL + sesión.
  useEffect(() => {
    const onExtMessage = (event: MessageEvent): void => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.source !== "calendarappio-extension") return;

      if (data.type === "EXT_READY") {
        const st = (data.state as Record<string, unknown> | undefined) ?? {};
        const estadoExt = (st.lastStatus as EstadoExtensionAutoSync["estado"]) || "ok";
        const msgExt = typeof st.lastMessage === "string" ? st.lastMessage : null;
        setExtensionAutoSync({
          conectada: true,
          version: typeof data.version === "string" ? data.version : "1.0.1",
          ultimaRevision: typeof st.lastSyncAt === "string" ? st.lastSyncAt : null,
          estado: estadoExt,
          mensaje: msgExt,
        });
        if (estadoExt === "attention" && msgExt && !avisoSesionExtMostradoRef.current) {
          avisoSesionExtMostradoRef.current = true;
          setToast({ mensaje: msgExt, tipo: "error" });
        }
        return;
      }

      if (data.type === "EXT_STATUS") {
        const st = (data.state as Record<string, unknown> | undefined) ?? {};
        const estadoExt =
          (st.lastStatus as EstadoExtensionAutoSync["estado"]) ||
          (st.status as EstadoExtensionAutoSync["estado"]) ||
          "ok";
        const msgExt =
          typeof st.lastMessage === "string"
            ? st.lastMessage
            : typeof st.message === "string"
              ? st.message
              : null;
        setExtensionAutoSync((prev) => ({
          conectada: true,
          version: prev.version ?? "1.0.1",
          ultimaRevision: typeof st.lastSyncAt === "string" ? st.lastSyncAt : prev.ultimaRevision,
          estado: estadoExt || prev.estado,
          mensaje: msgExt ?? prev.mensaje,
        }));
        if (estadoExt === "attention" && msgExt && !avisoSesionExtMostradoRef.current) {
          avisoSesionExtMostradoRef.current = true;
          setToast({ mensaje: msgExt, tipo: "error" });
        }
        return;
      }

      if (data.type === "EXT_ICS_PAYLOAD") {
        const feeds = Array.isArray(data.feeds) ? (data.feeds as string[]) : [];
        const ahora = typeof data.lastSyncAt === "string" ? data.lastSyncAt : new Date().toISOString();
        setExtensionAutoSync((prev) => ({
          conectada: true,
          version: prev.version ?? "1.0.0",
          ultimaRevision: ahora,
          estado: "ok",
          mensaje: typeof data.message === "string" ? data.message : "Calendario escolar sincronizado al día.",
        }));
        setCalendarioExterno((actual) => ({ ...actual, ultimaSincronizacion: ahora }));

        if (feeds.length > 0 && !syncIcsEnCursoRef.current) {
          syncIcsEnCursoRef.current = true;
          void sincronizarTextosIcs(feeds, depsIcsRef.current())
            .then((res) => {
              if (res.ok && (res.creados > 0 || res.actualizados > 0)) {
                aplicarResultadoIcs(res, false);
              } else {
                void tareasApi.reload();
              }
            })
            .finally(() => {
              syncIcsEnCursoRef.current = false;
            });
        } else {
          void tareasApi.reload();
        }
      }
    };

    window.addEventListener("message", onExtMessage);
    solicitarEstadoExtension();
    return () => window.removeEventListener("message", onExtMessage);
  }, [tareasApi]);

  useEffect(() => {
    if (!cloudCargado) return;
    void enviarConfiguracionAExtension({
      icsUrl: calendarioExterno.url,
      intervalMinutes: calendarioExterno.autoSyncMinutos || 2,
      excluirDamAsix: calendarioExterno.excluirDamAsix ?? true,
      forceNow: true,
    });
  }, [
    cloudCargado,
    extensionAutoSync.conectada,
    calendarioExterno.url,
    calendarioExterno.autoSyncMinutos,
    calendarioExterno.excluirDamAsix,
  ]);

  const crearRecordatorio = (nuevo: Omit<Recordatorio, "id" | "creadoEn" | "hecho">): void => {
    setRecordatorios((actual) => [
      { ...nuevo, id: `rec-${Date.now()}`, hecho: false, creadoEn: todayISO() },
      ...actual,
    ]);
    setToast({ mensaje: "Recordatorio guardado.", tipo: "exito" });
    window.setTimeout(() => void dispararPushInmediato(), 1200);
  };
  const actualizarRecordatorio = (id: string, cambios: Partial<Omit<Recordatorio, "id" | "creadoEn">>): void => {
    setRecordatorios((actual) => actual.map((r) => r.id === id ? { ...r, ...cambios } : r));
    if (cambios.fechaAviso !== undefined || cambios.horaAviso !== undefined || cambios.hecho === false) {
      window.setTimeout(() => void dispararPushInmediato(), 1200);
    }
  };
  const borrarRecordatorio = (id: string): void => {
    setRecordatorios((actual) => actual.filter((r) => r.id !== id));
    setToast({ mensaje: "Recordatorio eliminado.", tipo: "exito" });
  };
  const crearNotaBloc = (colorInicial = "#eab308"): string => {
    const id = `nota-${Date.now()}`;
    setNotasBloc((actual) => [
      { id, titulo: "Nueva nota", contenido: "", items: [], color: colorInicial, actualizadoEn: todayISO() },
      ...actual,
    ]);
    return id;
  };
  const actualizarNotaBloc = (id: string, cambios: Partial<Omit<NotaBloc, "id">>): void => {
    setNotasBloc((actual) => actual.map((n) => n.id === id ? { ...n, ...cambios, actualizadoEn: todayISO() } : n));
  };
  const borrarNotaBloc = (id: string): void => {
    setNotasBloc((actual) => actual.filter((n) => n.id !== id));
  };

  useEffect(() => { document.documentElement.dataset.theme = tema; localStorage.setItem("agenda-tema", tema); }, [tema]);
  useEffect(() => {
    localStorage.setItem(CATEGORY_KEY, JSON.stringify(categorias));
    if (cloudListoPrevioRef.current) void userData.save({ categorias });
  }, [categorias, userData]);
  useEffect(() => {
    localStorage.setItem(CATEGORY_ASSIGNMENTS_KEY, JSON.stringify(categoriaPorAsignatura));
    if (cloudListoPrevioRef.current) void userData.save({ categoriaPorAsignatura });
  }, [categoriaPorAsignatura, userData]);
  useEffect(() => {
    if (cloudCargado) {
      cloudListoPrevioRef.current = true;
    }
  }, [cloudCargado]);

  useUrgencyBadge(tareasApi.tareas);

  useEffect(() => {
    if (!menuMovil) return;
    const scrollY = window.scrollY;
    const prevPosition = document.body.style.position;
    const prevTop = document.body.style.top;
    const prevWidth = document.body.style.width;
    const prevOverflow = document.body.style.overflow;

    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = "100%";
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.position = prevPosition;
      document.body.style.top = prevTop;
      document.body.style.width = prevWidth;
      document.body.style.overflow = prevOverflow;
      window.scrollTo(0, scrollY);
    };
  }, [menuMovil]);

  const salir = async (): Promise<void> => {
    setMenuMovil(false);
    try {
      await auth.signOut();
    } catch {
      // Ignorar
    }
  };
  const error = tareasApi.error ?? asigApi.error ?? push.error;
  useEffect(() => { if (error) setToast({ mensaje: error, tipo: "error" }); }, [error]);

  useEffect(() => {
    if (push.estado !== "activo") return;
    const evaluar = async (): Promise<void> => {
      const huboNuevas = await evaluarYNotificarPendientes(tareasApi.tareas, recordatorios);
      if (huboNuevas) void dispararPushInmediato();
    };
    void evaluar();
    const id = window.setInterval(() => {
      void evaluar();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [push.estado, tareasApi.tareas, recordatorios]);

  const solicitarPermisoAvisos = async (): Promise<void> => {
    const resultado = await push.activar();
    if (resultado === "activo") {
      setToast({
        mensaje: "Notificaciones activadas. Recibirás avisos a medida que se acerque cada evento.",
        tipo: "exito",
      });
    } else if (resultado === "bloqueado") {
      setToast({
        mensaje: "Permiso bloqueado: actívalo en el candado del navegador y en Ajustes del Sistema → Notificaciones.",
        tipo: "error",
      });
    } else if (resultado === "no-soportado") {
      setToast({
        mensaje: "Tu navegador actual no soporta notificaciones aquí. Ábrelo en Safari o Google Chrome.",
        tipo: "error",
      });
    } else {
      setToast({
        mensaje: "No se pudo completar la suscripción push. Pulsa «Probar aviso» para ver el diagnóstico.",
        tipo: "error",
      });
    }
  };

  const probarAvisoDispositivo = async (): Promise<void> => {
    // En escritorio (especialmente macOS), disparamos también un banner nativo directo con tag único
    // si Web Push falla, y verificamos la entrega real a este dispositivo concreto.
    const remoto = await probarPushRemoto();
    if (remoto.ok) {
      setToast({
        mensaje: remoto.detalle,
        tipo: "exito",
      });
      return;
    }

    const okLocal = await mostrarNotificacionDispositivo(
      "CalendarAppio · Aviso local",
      "Los avisos con la pestaña abierta funcionan en este dispositivo.",
      `calendarappio-test-${Date.now()}`,
    );
    setToast({
      mensaje: okLocal
        ? `Aviso local enviado. Segundo plano: ${remoto.detalle}`
        : remoto.detalle,
      tipo: okLocal ? "exito" : "error",
    });
  };
  const abrirDia = (fecha: ISODate, asignaturaId: string | null = null): void => { setAsignaturaInicial(asignaturaId); setDia(fecha); };
  const validarCambioTareaOficial = (tareaPrevia: { externalData?: { fechaOficial?: ISODate | null } | null; fecha: ISODate }, nuevaFecha: ISODate): void => {
    const limiteOficial = tareaPrevia.externalData?.fechaOficial;
    if (!limiteOficial || nuevaFecha === limiteOficial) return;
    if (nuevaFecha > limiteOficial) {
      setToast({
        mensaje: `Aviso: has movido la tarea después de su entrega oficial (${limiteOficial}). En Sallenet la fecha oficial no cambia.`,
        tipo: "error",
      });
    } else {
      setToast({
        mensaje: `Planificada antes de la entrega oficial (${limiteOficial}). Solo cambia en tu agenda, no en Sallenet.`,
        tipo: "exito",
      });
    }
  };
  const actualizarTareaConValidacion = async (id: string, cambios: Parameters<typeof tareasApi.update>[1]): Promise<void> => {
    const previa = tareasApi.tareas.find((x) => x.id === id);
    await tareasApi.update(id, cambios);
    if (previa && cambios.fecha !== previa.fecha) {
      validarCambioTareaOficial(previa, cambios.fecha);
    }
  };
  const moverTarea = (id: string, fecha: ISODate, hora?: string | null): void => {
    const tarea = tareasApi.tareas.find((actual) => actual.id === id);
    if (!tarea) return;
    void actualizarTareaConValidacion(id, { titulo: tarea.titulo, descripcion: tarea.descripcion, tipo: tarea.tipo, asignaturaId: tarea.asignaturaId, fecha, hora: hora === undefined ? tarea.hora : hora });
  };
  const tipoCreacionActiva =
    filtros.tipo !== "todos" && filtros.mapaTipos.has(filtros.tipo)
      ? filtros.tipo
      : (filtros.tiposVisibles[0]?.value ?? "ejercicio");

  const crearDesdeAsignatura = (fecha: ISODate, asignaturaId: string, hora: string | null = null): void => {
    const asignatura = mapa.get(asignaturaId);
    void tareasApi.add({ titulo: `Tarea de ${asignatura?.nombre ?? "categoría"}`, tipo: tipoCreacionActiva, fecha, hora, asignaturaId });
    setToast({ mensaje: `Tarea creada${hora ? ` a las ${hora}` : ""}. Puedes editarla al pulsarla.`, tipo: "exito" });
  };
  const crearDesdeBloqueHorario = (fecha: ISODate, claseId: string, hora?: string | null): void => {
    const clase = clasesSemanales.find((c) => c.id === claseId);
    if (!clase) return;
    const asig = clase.asignaturaId ? mapa.get(clase.asignaturaId) : null;
    const nombre = clase.titulo?.trim() || asig?.nombre || "Bloque horario";
    void tareasApi.add({
      titulo: nombre,
      descripcion: clase.aula ? `Ubicación: ${clase.aula}` : null,
      tipo: tipoCreacionActiva,
      fecha,
      hora: hora || clase.horaInicio,
      asignaturaId: clase.asignaturaId || null,
    });
    setToast({ mensaje: `Bloque "${nombre}" añadido al calendario.`, tipo: "exito" });
  };
  const reordenarAsignaturas = (origen: string, destino: string): void => {
    if (origen === destino) return;
    const ids = asigApi.asignaturas.map((a) => a.id);
    const idxOrigen = ids.indexOf(origen);
    const idxDestino = ids.indexOf(destino);
    if (idxOrigen === -1 || idxDestino === -1) return;
    const copia = [...ids];
    const [movida] = copia.splice(idxOrigen, 1);
    copia.splice(idxDestino, 0, movida);
    void asigApi.reorder(copia);
  };
  const reordenarCategorias = (origen: string, destino: string): void => {
    if (origen === destino) return;
    setCategorias((actual) => {
      const idxOrigen = actual.findIndex((c) => c.id === origen);
      const idxDestino = actual.findIndex((c) => c.id === destino);
      if (idxOrigen === -1 || idxDestino === -1) return actual;
      const copia = [...actual];
      const [movida] = copia.splice(idxOrigen, 1);
      copia.splice(idxDestino, 0, movida);
      return copia;
    });
  };
  const crearCategoriaRapida = (nombre: string): string => {
    const id = `categoria-${Date.now()}`;
    setCategorias((actual) => [...actual, { id, nombre, abierta: true }]);
    setToast({ mensaje: "Sección creada.", tipo: "exito" });
    return id;
  };
  const renombrarCategoria = (id: string, nombre: string): void => setCategorias((actual) => actual.map((categoria) => categoria.id === id ? { ...categoria, nombre } : categoria));
  const borrarCategoria = (id: string): void => {
    setCategorias((actual) => actual.filter((categoria) => categoria.id !== id));
    setCategoriaPorAsignatura((actual) => Object.fromEntries(Object.entries(actual).map(([asignaturaId, categoriaId]) => [asignaturaId, categoriaId === id ? "general" : categoriaId])));
    setToast({ mensaje: "Sección eliminada. Sus categorías vuelven a General.", tipo: "exito" });
  };

  const hoyISO = todayISO();
  const diaHoySemana = new Date().getDay() === 0 ? 7 : new Date().getDay();
  const nombreDiaSemana = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"][new Date().getDay()];
  const fechaHoyFormateada = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  const tareasPendientes = tareasApi.tareas.filter((t) => !t.hecha);
  const tareasPendientesFiltradas = filtros.visibles.filter((t) => !t.hecha);
  const tareasHoy = tareasPendientes.filter((t) => t.fecha === hoyISO);
  const recordatoriosActivos = recordatorios.filter((r) => !r.hecho);
  const clasesHoy = clasesSemanales
    .filter((c) => c.diaSemana === diaHoySemana)
    .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

  const compartirApp = async (): Promise<void> => {
    const url = window.location.origin;
    const datosBase = {
      title: "CalendarAppio",
      text: "Organiza tu calendario, horario semanal, recordatorios y bloc de notas con CalendarAppio.",
      url,
    };
    if (navigator.share) {
      try {
        try {
          const resp = await fetch("/brand/calendarappio-share.png");
          if (resp.ok) {
            const blob = await resp.blob();
            const archivoLogo = new File([blob], "calendarappio.png", { type: "image/png" });
            if (navigator.canShare && navigator.canShare({ files: [archivoLogo] })) {
              await navigator.share({
                ...datosBase,
                files: [archivoLogo],
              });
              setToast({ mensaje: "Enlace y tarjeta compartidos.", tipo: "exito" });
              return;
            }
          }
        } catch {
          // Fallback a compartir texto normal
        }

        await navigator.share(datosBase);
        setToast({ mensaje: "Enlace compartido.", tipo: "exito" });
      } catch {
        // Cancelado por el usuario
      }
    } else {
      try {
        await navigator.clipboard.writeText(url);
        setToast({ mensaje: "Enlace copiado al portapapeles. ¡Listo para compartir!", tipo: "exito" });
      } catch {
        setToast({ mensaje: `Copia este enlace: ${url}`, tipo: "exito" });
      }
    }
  };

  const etiquetaSeccion =
    seccion === "resumen"
      ? "Resumen"
      : seccion === "horario"
        ? "Horario semanal"
        : seccion === "recordatorios"
          ? "Recordatorios"
          : seccion === "notas"
            ? "Bloc de notas"
            : "Calendario";

  return (
    <div className={`app ${tema === "oscuro" ? "dark" : ""}`}>
      <div className={barraContraida ? "app-shell collapsed" : "app-shell"}>
      <Sidebar
        asignaturas={asigApi.asignaturas}
        tareas={tareasApi.tareas}
        activa={filtros.asignatura}
        onElegir={(id) => { filtros.setAsignatura(id); setSeccion("calendario"); }}
        onAbrirGestor={abrirGestor}
        onSalir={salir}
        seccion={seccion}
        onSeccion={(nueva) => { if (nueva === "calendario") filtros.setAsignatura("todas"); setSeccion(nueva); }}
        recordatoriosPendientes={recordatorios.filter((r) => !r.hecho).length}
        notasCount={notasBloc.length}
        contraida={barraContraida}
        onAlternar={() => setBarraContraida((v) => !v)}
        onReorder={reordenarAsignaturas}
        categorias={categorias}
        categoriaPorAsignatura={categoriaPorAsignatura}
        onAsignarCategoria={(asignaturaId, categoriaId) =>
          setCategoriaPorAsignatura((actual) => ({ ...actual, [asignaturaId]: categoriaId }))
        }
        onAlternarCategoria={(id) =>
          setCategorias((actual) =>
            actual.map((categoria) => (categoria.id === id ? { ...categoria, abierta: !categoria.abierta } : categoria))
          )
        }
        onReorderCategorias={reordenarCategorias}
        onBorrarCategoria={borrarCategoria}
        onRemoveAsignatura={asigApi.remove}
        perfil={perfil}
        onGuardarPerfil={(cambios) => {
          setPerfil((actual) => ({ ...actual, ...cambios }));
          setToast({ mensaje: "Perfil actualizado.", tipo: "exito" });
        }}
        onCompartir={() => void compartirApp()}
        textoBusqueda={filtros.texto}
        onTextoBusqueda={filtros.setTexto}
      />
      <main className="main">
        <div className="crumbs">
          <div className="crumbs-left">
            <span className="desktop-crumb">CalendarAppio</span>
            <span className="desktop-crumb"><Icon name="chevron-right" size={14} /></span>
            <b className="desktop-crumb">{etiquetaSeccion}</b>
            <button
              type="button"
              className={`synced-compact status-${syncState.status}`}
              onClick={syncState.syncNow}
              data-tip-pos="bottom"
              data-tip={
                syncState.status === "offline"
                  ? "Sin internet: tus cambios se guardan en este dispositivo y se subirán automáticamente al reconectar"
                  : syncState.pendingCount > 0
                    ? "Pulsa para sincronizar ahora los cambios pendientes con tu cuenta"
                    : "Tus tareas y ajustes están guardados y protegidos en tu cuenta privada"
              }
            >
              <i className={`synced-dot status-${syncState.status}`} />
              <span className="synced-label">{syncLabelDesktop}</span>
            </button>
          </div>
          <div className="mobile-brand">
            <span className="logo"><img src="/brand/calendarappio-logo.svg?v=3" alt="CalendarAppio" /></span>
            <span className="mobile-brand-name">CalendarAppio</span>
          </div>
          <div className="header-right-actions">
            <button
              type="button"
              className="ics-header-btn"
              onClick={() => setModalCalendarioEscolar(true)}
              data-tip-pos="bottom"
              data-tip={
                extensionAutoSync.conectada
                  ? `Auto-sincronización activa cada ${calendarioExterno.autoSyncMinutos || 2} min con la extensión de Chrome`
                  : "Configurar sincronización automática .ics o importar entregas escolares"
              }
            >
              <Icon name="calendar" size={14} />
              <span>{extensionAutoSync.conectada ? "Auto .ics activo" : "Sincronizar .ics"}</span>
            </button>
            <NotificationPanel
              tareas={tareasApi.tareas}
              recordatorios={recordatorios}
              asignaturas={asigApi.asignaturas}
              mapaTipos={filtros.mapaTipos}
              estado={push.estado}
              onActivate={() => void solicitarPermisoAvisos()}
              onTest={() => void probarAvisoDispositivo()}
              onSelect={(t) => { cal.setAncla(t.fecha); abrirDia(t.fecha); }}
              onToggleTarea={(t) => void tareasApi.toggle(t)}
              onToggleRecordatorio={(id) => actualizarRecordatorio(id, { hecho: true })}
              onSelectRecordatorio={() => setSeccion("recordatorios")}
            />
            <div className="theme-pill desktop-theme-pill" aria-label="Apariencia">
              <button aria-label="Modo claro" data-tip-pos="bottom" data-tip="Cambiar a modo claro" className={tema === "claro" ? "on" : ""} onClick={() => setTema("claro")}><Icon name="sun" size={14} /><span>Claro</span></button>
              <button aria-label="Modo oscuro" data-tip-pos="bottom" data-tip="Cambiar a modo oscuro" className={tema === "oscuro" ? "on" : ""} onClick={() => setTema("oscuro")}><Icon name="moon" size={14} /><span>Oscuro</span></button>
            </div>
            <div className="mobile-actions">
              <button className="icon-btn" onClick={() => setMenuMovil((abierto) => !abierto)} aria-label="Abrir menú" data-tip-pos="bottom" data-tip="Abrir menú de navegación" aria-expanded={menuMovil}><Icon name="menu" /></button>
            </div>
          </div>
        </div>
        {seccion !== "calendario" && (
          <div className="page-title">
            <div>
              <h1>{etiquetaSeccion}</h1>
              {seccion === "resumen" && (
                <p className="overview-welcome">
                  Hola, <strong>{perfil.nombre.trim() || perfil.email.trim() || "bienvenido"}</strong> · {fechaHoyFormateada}
                </p>
              )}
            </div>
          </div>
        )}

        {seccion === "resumen" ? (
          <section className="overview" aria-label="Resumen de actividad">
            {/* Tarjetas KPI interactivas */}
            <div className="summary-cards" role="region" aria-label="Indicadores clave">
              <article className="summary-card summary-card-tasks" onClick={() => setSeccion("calendario")} title="Ver todas las tareas pendientes">
                <div className="summary-card-tasks-content">
                  <div className="summary-card-tasks-left">
                    <span className="summary-card-icon icon-tasks"><Icon name="calendar" size={17} /></span>
                    <div className="summary-card-tasks-text">
                      <span className="summary-card-tag">Tareas</span>
                      <span className="summary-card-label">Por hacer · {tareasHoy.length} hoy</span>
                    </div>
                  </div>
                  <strong className="summary-card-num">{tareasPendientes.length}</strong>
                </div>
              </article>

              <article className="summary-card summary-card-square" onClick={() => setSeccion("calendario")} title="Ver tareas de hoy">
                <div className="summary-card-top">
                  <span className="summary-card-icon icon-today"><Icon name="clock" size={16} /></span>
                  <span className="summary-card-tag">Hoy</span>
                </div>
                <strong className="summary-card-num">{tareasHoy.length}</strong>
                <span className="summary-card-label">Entregas de hoy</span>
              </article>

              <article className="summary-card summary-card-square" onClick={() => setSeccion("horario")} title="Ver horario semanal">
                <div className="summary-card-top">
                  <span className="summary-card-icon icon-schedule"><Icon name="book" size={16} /></span>
                  <span className="summary-card-tag">Horario</span>
                </div>
                <strong className="summary-card-num">{clasesHoy.length}</strong>
                <span className="summary-card-label">Bloques hoy ({clasesSemanales.length} sem)</span>
              </article>

              <article className="summary-card summary-card-square" onClick={() => setSeccion("recordatorios")} title="Ver recordatorios">
                <div className="summary-card-top">
                  <span className="summary-card-icon icon-reminders"><Icon name="bell" size={16} /></span>
                  <span className="summary-card-tag">Avisos</span>
                </div>
                <strong className="summary-card-num">{recordatoriosActivos.length}</strong>
                <span className="summary-card-label">Avisos activos</span>
              </article>

              <article className="summary-card summary-card-square" onClick={() => setSeccion("notas")} title="Ver bloc de notas">
                <div className="summary-card-top">
                  <span className="summary-card-icon icon-notes"><Icon name="note" size={16} /></span>
                  <span className="summary-card-tag">Notas</span>
                </div>
                <strong className="summary-card-num">{notasBloc.length}</strong>
                <span className="summary-card-label">Notas en tu bloc</span>
              </article>
            </div>

            {/* Cuadrícula central: Próximas tareas + Widgets de Horario, Recordatorios y Notas */}
            <div className="overview-grid">
              <section className="overview-panel overview-tasks">
                <div className="overview-panel-head">
                  <div>
                    <h2>Próximas tareas</h2>
                    <span className="overview-subtitle">
                      {filtros.tipo === "todos" && !filtros.texto.trim()
                        ? `${tareasPendientes.length} pendientes en tu agenda`
                        : `${tareasPendientesFiltradas.length} de ${tareasPendientes.length} pendientes`}
                    </span>
                  </div>
                  <button type="button" className="overview-link-btn" onClick={() => setSeccion("calendario")}>
                    Ver calendario →
                  </button>
                </div>

                <div className="overview-filter-bar" role="tablist" aria-label="Filtrar próximas tareas">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filtros.tipo === "todos"}
                    className={`overview-filter-chip${filtros.tipo === "todos" ? " on" : ""}`}
                    onClick={() => filtros.setTipo("todos")}
                  >
                    Todos
                  </button>
                  {filtros.tiposVisibles.map((tf) => (
                    <button
                      key={tf.value}
                      type="button"
                      role="tab"
                      aria-selected={filtros.tipo === tf.value}
                      className={`overview-filter-chip${filtros.tipo === tf.value ? " on" : ""}`}
                      onClick={() => filtros.setTipo(tf.value)}
                    >
                      <i style={{ background: tf.color }} />
                      <span>{tf.label}</span>
                    </button>
                  ))}
                </div>

                <div className="overview-task-list">
                  {tareasPendientesFiltradas.slice(0, 6).map((t) => {
                    const cat = t.asignaturaId ? mapa.get(t.asignaturaId) : null;
                    const infoTipo = filtros.mapaTipos.get(t.tipo);
                    const etiquetaTipo = infoTipo?.label ?? tipoLabel(t.tipo);
                    const colorTipo = infoTipo?.color ?? "#0a84ff";
                    const esHoy = t.fecha === hoyISO;
                    return (
                      <article key={t.id} className={`overview-task-item${esHoy ? " is-today" : ""}`}>
                        <button
                          type="button"
                          className={`overview-check-btn${t.hecha ? " checked" : ""}`}
                          onClick={(e) => { e.stopPropagation(); void tareasApi.toggle(t); }}
                          title="Marcar como hecha"
                          aria-label="Marcar como hecha"
                        >
                          <span className="check-box" />
                        </button>
                        <div className="overview-task-body" onClick={() => { cal.setAncla(t.fecha); abrirDia(t.fecha); }}>
                          <div className="overview-task-title-row">
                            <strong>{t.titulo}</strong>
                            <div className="overview-task-badges">
                              <span className="overview-type-pill" style={{ "--tag-c": colorTipo } as CSSProperties}>
                                {etiquetaTipo}
                              </span>
                              {cat && <span className="overview-cat-pill" style={{ "--cat-c": cat.color } as CSSProperties}>{cat.nombre}</span>}
                            </div>
                          </div>
                          <div className="overview-task-meta">
                            <span className={`overview-date-pill${esHoy ? " today" : ""}`}>
                              {describeDays(t.fecha)}
                            </span>
                            {t.hora && <span className="overview-time-pill"><Icon name="clock" size={11} />{t.hora.slice(0, 5)}</span>}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                  {tareasPendientesFiltradas.length === 0 && (
                    <div className="overview-empty">
                      <p>
                        {tareasPendientes.length === 0
                          ? "¡Todo al día! No tienes tareas pendientes."
                          : "No hay tareas pendientes con este filtro."}
                      </p>
                      <button type="button" className="primary" onClick={() => abrirDia(hoyISO)}>
                        <Icon name="plus" size={14} /> Añadir tarea
                      </button>
                    </div>
                  )}
                </div>
              </section>

              <div className="overview-widgets">
                {/* Horario de hoy */}
                <section className="overview-panel overview-today-schedule">
                  <div className="overview-panel-head">
                    <div>
                      <h2>Horario de hoy</h2>
                      <span className="overview-subtitle">{nombreDiaSemana} · {clasesHoy.length} {clasesHoy.length === 1 ? "bloque" : "bloques"}</span>
                    </div>
                    <button type="button" className="overview-link-btn" onClick={() => setSeccion("horario")}>
                      Ver horario →
                    </button>
                  </div>
                  <div className="overview-schedule-list">
                    {clasesHoy.map((c) => {
                      const asig = c.asignaturaId ? mapa.get(c.asignaturaId) : null;
                      const nombreBloque = c.titulo?.trim() || asig?.nombre || "Actividad";
                      const colorBloque = c.color || asig?.color || "#3b82f6";
                      return (
                        <div key={c.id} className="overview-schedule-item" style={{ "--c": colorBloque } as CSSProperties} onClick={() => setSeccion("horario")}>
                          <span className="schedule-item-time">{c.horaInicio} – {c.horaFin}</span>
                          <div className="schedule-item-info">
                            <strong>{nombreBloque}</strong>
                            {c.aula && <small>{c.aula}</small>}
                          </div>
                        </div>
                      );
                    })}
                    {clasesHoy.length === 0 && (
                      <p className="overview-empty-text">Sin bloques fijos programados para hoy {nombreDiaSemana}.</p>
                    )}
                  </div>
                </section>

                {/* Avisos pendientes */}
                <section className="overview-panel overview-reminders">
                  <div className="overview-panel-head">
                    <div>
                      <h2>Avisos pendientes</h2>
                      <span className="overview-subtitle">{recordatoriosActivos.length} activos</span>
                    </div>
                    <button type="button" className="overview-link-btn" onClick={() => setSeccion("recordatorios")}>
                      Ver todos →
                    </button>
                  </div>
                  <div className="overview-reminders-list">
                    {recordatoriosActivos.slice(0, 3).map((r) => (
                      <div key={r.id} className="overview-reminder-item">
                        <button
                          type="button"
                          className="overview-check-btn"
                          onClick={() => void actualizarRecordatorio(r.id, { hecho: true })}
                          title="Marcar recordatorio como hecho"
                        >
                          <span className="check-box" />
                        </button>
                        <div className="overview-reminder-info" onClick={() => setSeccion("recordatorios")}>
                          <p>{r.titulo}</p>
                          {r.fechaAviso && <small className="reminder-due">{r.fechaAviso}</small>}
                        </div>
                      </div>
                    ))}
                    {recordatoriosActivos.length === 0 && (
                      <p className="overview-empty-text">Sin avisos pendientes. ¡Todo en orden!</p>
                    )}
                  </div>
                </section>

                {/* Bloc de notas preview */}
                <section className="overview-panel overview-notes">
                  <div className="overview-panel-head">
                    <div>
                      <h2>Bloc de notas</h2>
                      <span className="overview-subtitle">{notasBloc.length} notas guardadas</span>
                    </div>
                    <button type="button" className="overview-link-btn" onClick={() => setSeccion("notas")}>
                      Abrir bloc →
                    </button>
                  </div>
                  <div className="overview-notes-preview" onClick={() => setSeccion("notas")}>
                    {notasBloc.slice(0, 2).map((n) => (
                      <article key={n.id} className="overview-note-mini" style={{ "--note-c": n.color } as CSSProperties}>
                        <strong>{n.titulo.trim() || "Nota sin título"}</strong>
                        {n.contenido && <p>{n.contenido.slice(0, 75)}...</p>}
                        {n.items && n.items.length > 0 && (
                          <small>{n.items.filter((i) => i.hecho).length}/{n.items.length} casillas listas</small>
                        )}
                      </article>
                    ))}
                    {notasBloc.length === 0 && (
                      <p className="overview-empty-text">No tienes notas todavía. Toca para redactar una.</p>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </section>
        ) : seccion === "horario" ? (
          <WeeklySchedule
            clases={clasesSemanales}
            asignaturas={asigApi.asignaturas}
            onGuardarClase={guardarClaseSemanal}
            onBorrarClase={borrarClaseSemanal}
            onGestionarAsignaturas={() => abrirGestor({ tab: "asignaturas", vista: "lista" })}
          />
        ) : seccion === "recordatorios" ? (
          <RemindersSection
            recordatorios={recordatorios}
            onCrearRecordatorio={crearRecordatorio}
            onActualizarRecordatorio={actualizarRecordatorio}
            onBorrarRecordatorio={borrarRecordatorio}
          />
        ) : seccion === "notas" ? (
          <NotesSection
            notas={notasBloc}
            onCrearNota={crearNotaBloc}
            onActualizarNota={actualizarNotaBloc}
            onBorrarNota={borrarNotaBloc}
          />
        ) : <>
          <Toolbar
            tipo={filtros.tipo}
            onTipo={filtros.setTipo}
            editorFiltros={filtros}
            asignatura={filtros.asignatura}
            onAsignatura={filtros.setAsignatura}
            asignaturas={asigApi.asignaturas}
          />
          <section className="mobile-subject-tray" aria-label="Categorías disponibles">
            <div className="mobile-tray-head">
              <div>
                <b>Categorías</b>
                <span>Toca una para crear una tarea</span>
              </div>
              <div className="mobile-tray-actions">
                <button
                  type="button"
                  className="mobile-tray-manage-btn"
                  onClick={() => abrirGestor({ tab: "asignaturas", vista: "lista" })}
                  title="Editar o eliminar categorías"
                  aria-label="Gestionar categorías"
                >
                  <Icon name="pencil" size={12} />Gestionar
                </button>
                <button
                  type="button"
                  className="mobile-tray-add-btn"
                  onClick={() => abrirGestor({ tab: "asignaturas", vista: "crear" })}
                  title="Crear nueva categoría"
                >
                  <Icon name="plus" size={12} />Nueva
                </button>
              </div>
            </div>
            <div className="mobile-subjects">
              {asigApi.asignaturas.map((asignatura) => (
                <button
                  key={asignatura.id}
                  className="cat-badge-btn"
                  style={{ "--c": asignatura.color } as CSSProperties}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-agenda-subject", asignatura.id);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => abrirDia(todayISO(), asignatura.id)}
                >
                  <i style={{ background: asignatura.color }} />
                  {asignatura.nombre}
                </button>
              ))}
            </div>
          </section>
          <section className="cal">
            <CalendarHeader titulo={cal.titulo} inicio={cal.inicio} fin={cal.fin} vista={cal.vista} onVista={cal.setVista} onMover={cal.mover} onHoy={cal.irAHoy} onAnadir={() => abrirDia(todayISO())} />
            {cal.vista === "mes"
              ? <MonthView year={cal.year} month={cal.month} tareas={filtros.visibles} asignaturas={mapa} mapaTipos={filtros.mapaTipos} onSelectDay={abrirDia} onToggle={tareasApi.toggle} onDropSubject={crearDesdeAsignatura} onDropScheduleClass={crearDesdeBloqueHorario} onMoveTask={moverTarea} />
              : <WeekView inicio={cal.inicio} dias={cal.vista === "dia" ? 1 : 7} tareas={filtros.visibles} asignaturas={mapa} mapaTipos={filtros.mapaTipos} onSelectDay={abrirDia} onToggle={tareasApi.toggle} onDropSubject={crearDesdeAsignatura} onDropScheduleClass={crearDesdeBloqueHorario} onMoveTask={moverTarea} />}
          </section>
        </>}
      </main>
      </div>
      <nav className={`mobile-section-nav${menuMovil ? " open" : ""}`} aria-label="Navegación móvil">
        <header className="mobile-drawer-header">
          <div className="mobile-drawer-brand">
            <span className="logo"><img src="/brand/calendarappio-logo.svg?v=3" alt="" /></span>
            <span>CalendarAppio</span>
          </div>
          <button type="button" className="icon-btn mobile-drawer-close" onClick={() => setMenuMovil(false)} aria-label="Cerrar menú">
            <Icon name="x" />
          </button>
        </header>

        <div className="mobile-drawer-scroll">
          <div className="mobile-drawer-search">
            <Icon name="search" size={15} />
            <input
              type="text"
              placeholder="Buscar..."
              value={filtros.texto}
              onChange={(e) => filtros.setTexto(e.target.value)}
              aria-label="Buscar en la agenda"
            />
            {filtros.texto && (
              <button
                type="button"
                className="mobile-search-clear"
                onClick={() => filtros.setTexto("")}
                aria-label="Limpiar búsqueda"
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>

          <div className="mobile-menu-links">
            <button type="button" className={seccion === "resumen" ? "on" : ""} onClick={() => { setSeccion("resumen"); setMenuMovil(false); }}><Icon name="book" />Resumen</button>
            <button type="button" className={seccion === "calendario" ? "on" : ""} onClick={() => { setSeccion("calendario"); setMenuMovil(false); }}><Icon name="calendar" />Calendario</button>
            <button type="button" className={seccion === "horario" ? "on" : ""} onClick={() => { setSeccion("horario"); setMenuMovil(false); }}><Icon name="clock" />Horario semanal</button>
            <button type="button" className={seccion === "recordatorios" ? "on" : ""} onClick={() => { setSeccion("recordatorios"); setMenuMovil(false); }}><Icon name="bell" />Recordatorios</button>
            <button type="button" className={seccion === "notas" ? "on" : ""} onClick={() => { setSeccion("notas"); setMenuMovil(false); }}><Icon name="note" />Bloc de notas</button>
          </div>

          <hr className="mobile-drawer-divider" />

          {/* Categorías y Secciones adaptadas con el diseño limpio de Desktop */}
          <div className="mobile-drawer-sections-block">
            <div className="mobile-quick-actions">
              <button
                type="button"
                className="quick-create-pill primary-tint"
                onClick={() => { abrirGestor({ tab: "asignaturas" }); setMenuMovil(false); }}
              >
                <Icon name="plus" size={13} />
                <span>Categoría</span>
              </button>
              <button
                type="button"
                className="quick-create-pill"
                onClick={() => { abrirGestor({ tab: "secciones" }); setMenuMovil(false); }}
              >
                <Icon name="plus" size={13} />
                <span>Sección</span>
              </button>
            </div>

            <div className="mobile-drawer-sections-head">
              <span className="group-title">CATEGORÍAS Y SECCIONES</span>
              <div className="mobile-drawer-head-actions">
                <button
                  type="button"
                  className="mobile-drawer-manage-pill"
                  onClick={() => { abrirGestor({ tab: "asignaturas", vista: "lista" }); setMenuMovil(false); }}
                  title="Ver, editar o eliminar categorías"
                >
                  <Icon name="pencil" size={12} />
                  <span>Categorías</span>
                </button>
                <button
                  type="button"
                  className="mobile-drawer-manage-btn"
                  onClick={() => { abrirGestor({ tab: "secciones" }); setMenuMovil(false); }}
                  title="Gestionar secciones"
                  aria-label="Gestionar secciones"
                >
                  <Icon name="sliders" size={14} />
                </button>
              </div>
            </div>

            <div className="mobile-drawer-sections-tree">
              {categorias.map((cat) => {
                const items = asigApi.asignaturas.filter((a) => (categoriaPorAsignatura[a.id] ?? "general") === cat.id);
                const abierta = cat.abierta ?? true;
                return (
                  <div key={cat.id} className="mobile-section-group">
                    <div className="mobile-section-row">
                      <button
                        type="button"
                        className="mobile-section-toggle"
                        onClick={() => {
                          setCategorias((prev) =>
                            prev.map((c) => (c.id === cat.id ? { ...c, abierta: !c.abierta } : c))
                          );
                        }}
                      >
                        <Icon name={abierta ? "chevron-down" : "chevron-right"} size={13} />
                        <span className="mobile-section-name">{cat.nombre}</span>
                        {items.length > 0 && <span className="mobile-section-count">{items.length}</span>}
                      </button>
                      <div className="mobile-section-row-actions">
                        <button
                          type="button"
                          className="mobile-section-add-btn"
                          onClick={() => {
                            abrirGestor({ tab: "secciones", editarSeccionId: cat.id });
                            setMenuMovil(false);
                          }}
                          title={`Editar sección ${cat.nombre}`}
                          aria-label={`Editar sección ${cat.nombre}`}
                        >
                          <Icon name="pencil" size={12} />
                        </button>
                        <button
                          type="button"
                          className="mobile-section-add-btn"
                          onClick={() => {
                            abrirGestor({ tab: "asignaturas", seccionId: cat.id });
                            setMenuMovil(false);
                          }}
                          title={`Añadir categoría en ${cat.nombre}`}
                          aria-label={`Añadir categoría en ${cat.nombre}`}
                        >
                          <Icon name="plus" size={12} />
                        </button>
                      </div>
                    </div>

                    {abierta && (
                      <div className="mobile-sub-list">
                        {items.map((a, idxItem) => (
                          <div key={a.id} className="mobile-sub-row">
                            <button
                              type="button"
                              className={`mobile-sub-item${filtros.asignatura === a.id ? " on" : ""}`}
                              onClick={() => {
                                filtros.setAsignatura(filtros.asignatura === a.id ? "todas" : a.id);
                                setSeccion("calendario");
                                setMenuMovil(false);
                              }}
                            >
                              <i className="dot" style={{ background: a.color }} />
                              <span className="sub-name">{a.nombre}</span>
                            </button>
                            <div className="mobile-sub-actions">
                              <DropdownMenu.Root>
                                <DropdownMenu.Trigger asChild>
                                  <button
                                    type="button"
                                    className="mobile-sub-action"
                                    title={`Opciones de ${a.nombre}`}
                                    aria-label={`Opciones de categoría ${a.nombre}`}
                                  >
                                    <Icon name="more-horizontal" size={14} />
                                  </button>
                                </DropdownMenu.Trigger>
                                <DropdownMenu.Portal>
                                  <DropdownMenu.Content className="sidebar-dropdown sidebar-category-dropdown" side="left" align="start" sideOffset={6}>
                                    {idxItem > 0 && (
                                      <DropdownMenu.Item onSelect={() => reordenarAsignaturas(a.id, items[idxItem - 1].id)}>
                                        <Icon name="chevron-up" size={15} />Subir
                                      </DropdownMenu.Item>
                                    )}
                                    {idxItem < items.length - 1 && (
                                      <DropdownMenu.Item onSelect={() => reordenarAsignaturas(a.id, items[idxItem + 1].id)}>
                                        <Icon name="chevron-down" size={15} />Bajar
                                      </DropdownMenu.Item>
                                    )}
                                    {(idxItem > 0 || idxItem < items.length - 1) && <DropdownMenu.Separator />}
                                    <DropdownMenu.Item onSelect={() => { abrirGestor({ tab: "asignaturas", editarAsignaturaId: a.id }); setMenuMovil(false); }}>
                                      <Icon name="pencil" size={15} />Editar categoría
                                    </DropdownMenu.Item>
                                    {categorias.length > 1 && (
                                      <>
                                        <DropdownMenu.Separator />
                                        <div className="dropdown-sublabel">Mover a sección</div>
                                        {categorias
                                          .filter((c) => c.id !== cat.id)
                                          .map((c) => (
                                            <DropdownMenu.Item
                                              key={c.id}
                                              onSelect={() => {
                                                setCategoriaPorAsignatura((actual) => ({ ...actual, [a.id]: c.id }));
                                                setToast({ mensaje: `"${a.nombre}" movida a ${c.nombre}.`, tipo: "exito" });
                                              }}
                                            >
                                              <Icon name="chevron-right" size={14} />{c.nombre}
                                            </DropdownMenu.Item>
                                          ))}
                                      </>
                                    )}
                                    <DropdownMenu.Separator />
                                    <DropdownMenu.Item
                                      className="danger"
                                      onSelect={() => {
                                        abrirGestor({ tab: "asignaturas", vista: "lista", borrarAsignaturaId: a.id });
                                        setMenuMovil(false);
                                      }}
                                    >
                                      <Icon name="trash" size={15} />Eliminar categoría
                                    </DropdownMenu.Item>
                                  </DropdownMenu.Content>
                                </DropdownMenu.Portal>
                              </DropdownMenu.Root>
                            </div>
                          </div>
                        ))}
                        {items.length === 0 && (
                          <span className="mobile-empty-sec">Sin categorías</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <hr className="mobile-drawer-divider" />

          <div className="mobile-menu-bottom">
            <div className="mobile-drawer-extra">
              <button
                type="button"
                className={`mobile-drawer-sync-row status-${syncState.status}`}
                onClick={syncState.syncNow}
                style={{ width: "100%", textAlign: "left" }}
              >
                <i className={`synced-dot status-${syncState.status}`} />
                <span>{syncLabelMobile}</span>
              </button>
              <div className="mobile-drawer-theme-row">
                <span className="mobile-drawer-theme-label">Tema</span>
                <div className="theme-pill" aria-label="Apariencia">
                  <button type="button" aria-label="Modo claro" className={tema === "claro" ? "on" : ""} onClick={() => setTema("claro")}><Icon name="sun" size={14} /><span>Claro</span></button>
                  <button type="button" aria-label="Modo oscuro" className={tema === "oscuro" ? "on" : ""} onClick={() => setTema("oscuro")}><Icon name="moon" size={14} /><span>Oscuro</span></button>
                </div>
              </div>
            </div>
            <button
              type="button"
              className="mobile-profile-card"
              onClick={() => {
                abrirPerfil();
                setMenuMovil(false);
              }}
              title="Ver y editar tu perfil"
              aria-label="Editar perfil"
            >
              <span className="user-avatar" style={{ background: perfil.color }}>{obtenerIniciales(perfil.nombre, perfil.email)}</span>
              <div className="mobile-profile-card-info">
                <div className="user-name-row">
                  <strong>{perfil.nombre.trim() || perfil.email.trim() || "Usuario"}</strong>
                  <span className="user-course-badge">{/^(CFGS|Mi curso)/i.test(perfil.curso.trim()) ? "Personal" : (perfil.curso.trim() || "Personal")}</span>
                </div>
                <small>{perfil.email || "Mi cuenta"}</small>
              </div>
              <span className="mobile-profile-edit-badge" aria-hidden="true">
                <Icon name="pencil" size={14} />
              </span>
            </button>
            <div className="mobile-account-actions">
              <button
                type="button"
                className="mobile-share-account"
                onClick={() => {
                  void compartirApp();
                  setMenuMovil(false);
                }}
              >
                <Icon name="share" size={16} />
                <span>Compartir app</span>
              </button>
              <button type="button" className="mobile-logout" onClick={() => void salir()}>
                <Icon name="logout" size={16} />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        </div>
      </nav>
      {menuMovil && <button className="mobile-menu-backdrop" aria-label="Cerrar menú" onClick={() => setMenuMovil(false)} />}
      <Toast mensaje={toast?.mensaje ?? null} tipo={toast?.tipo ?? "error"} onCerrar={() => setToast(null)} />

      <Dialog abierto={dia !== null} titulo={dia ? formatLong(dia) : ""} onCerrar={() => { setDia(null); setAsignaturaInicial(null); }}>
        {dia && (
          <DayPanel
            fecha={dia}
            tareas={tareasApi.tareas.filter((t) => tareaOcurreEnDia(t, dia))}
            asignaturas={asigApi.asignaturas}
            tiposDisponibles={filtros.tiposVisibles}
            definicionesFiltros={filtros.definiciones}
            mapaTipos={filtros.mapaTipos}
            tipoInicial={filtros.tipo !== "todos" ? filtros.tipo : null}
            onAdd={tareasApi.add}
            onToggle={tareasApi.toggle}
            onUpdate={actualizarTareaConValidacion}
            onRemove={tareasApi.remove}
            asignaturaInicial={asignaturaInicial}
          />
        )}
      </Dialog>
      <CategoriesModal
        abierto={modalCategorias}
        onCerrar={() => {
          setModalCategorias(false);
          setCategoriaEditarId(null);
          setCategoriaBorrarId(null);
        }}
        asignaturas={asigApi.asignaturas}
        categorias={categorias}
        categoriaPorAsignatura={categoriaPorAsignatura}
        onAdd={asigApi.add}
        onUpdate={asigApi.update}
        onRemove={asigApi.remove}
        onReorder={reordenarAsignaturas}
        onAsignarCategoria={(asignaturaId, categoriaId) =>
          setCategoriaPorAsignatura((actual) => ({ ...actual, [asignaturaId]: categoriaId }))
        }
        seccionInicialId={seccionInicialCat}
        editarAsignaturaId={categoriaEditarId}
        borrarAsignaturaId={categoriaBorrarId}
        vistaInicial={vistaCategorias}
      />

              <SectionsModal
        abierto={modalSecciones}
        onCerrar={() => setModalSecciones(false)}
        categorias={categorias}
        asignaturas={asigApi.asignaturas}
        categoriaPorAsignatura={categoriaPorAsignatura}
        onCrearCategoria={crearCategoriaRapida}
        onRenombrarCategoria={renombrarCategoria}
        onBorrarCategoria={borrarCategoria}
        onReorderCategorias={reordenarCategorias}
        editarSeccionId={seccionEditarId}
      />

      <SchoolCalendarModal
        abierto={modalCalendarioEscolar}
        onCerrar={() => setModalCalendarioEscolar(false)}
        config={calendarioExterno}
        sincronizando={sincronizandoIcs}
        totalEventosEscolares={
          tareasApi.tareas.filter((t) => Boolean(t.externalUid || t.externalData) && t.tipo !== "festivo").length
        }
        totalFestivosCargados={tareasApi.tareas.filter((t) => t.tipo === "festivo").length}
        extensionEstado={extensionAutoSync}
        onForzarSyncExtension={() => {
          setSincronizandoIcs(true);
          forzarSincronizacionExtension();
          window.setTimeout(() => setSincronizandoIcs(false), 1600);
        }}
        carpetaVinculada={carpetaIcsVinculada}
        permisoCarpetaConcedido={permisoCarpetaIcs}
        ultimaLecturaCarpeta={ultimaLecturaCarpetaIcs}
        mensajeEstado={mensajeEstadoIcs}
        onGuardarYSincronizarUrl={guardarYSincronizarUrlIcs}
        onBorrarUrl={borrarUrlIcs}
        onCambiarIntervaloAutoSync={cambiarIntervaloAutoSync}
        onCambiarFiltroDamAsix={cambiarFiltroDamAsix}
        onImportarArchivo={importarArchivoIcs}
        onCargarFestivosEscolares={cargarFestivosEscolares}
        onVincularCarpeta={vincularCarpetaEscolar}
        onDesvincularCarpeta={desvincularCarpetaEscolar}
        onReactivarPermisoCarpeta={reactivarPermisoCarpetaEscolar}
        onIniciarDescargaNavegador={activarEscuchaRapidaDescarga}
      />

      <Dialog abierto={editandoPerfil} titulo="Tu perfil" onCerrar={() => setEditandoPerfil(false)}>
        <form
          className="profile-edit-form"
          onSubmit={(e) => {
            e.preventDefault();
            const n = nombrePerfil.trim() || perfil.email.trim();
            const c = cursoPerfil.trim() || "Personal";
            setPerfil((actual) => ({ ...actual, nombre: n, curso: c, color: colorPerfil }));
            setToast({ mensaje: "Perfil actualizado.", tipo: "exito" });
            setEditandoPerfil(false);
          }}
        >
          <div className="profile-edit-preview">
            <span className="user-avatar large" style={{ background: colorPerfil }}>
              {obtenerIniciales(nombrePerfil, perfil.email)}
            </span>
            <div>
              <strong>{nombrePerfil.trim() || perfil.email.trim() || "Usuario"}</strong>
              <small>{perfil.email || "Mi cuenta"}</small>
            </div>
          </div>
          <label>
            <span>Nombre visible</span>
            <input
              value={nombrePerfil}
              onChange={(e) => setNombrePerfil(e.target.value)}
              placeholder="Ej. Matheus"
              autoFocus
            />
          </label>
          <label>
            <span>Rol, equipo o etiqueta (se muestra como badge)</span>
            <input
              value={cursoPerfil}
              onChange={(e) => setCursoPerfil(e.target.value)}
              placeholder="Ej. Personal, Trabajo, Freelance…"
            />
          </label>
          <div className="profile-color-picker">
            <span>Color de perfil</span>
            <ColorPalettePicker value={colorPerfil} onChange={setColorPerfil} ariaLabel="Color de perfil" />
          </div>
          <div className="profile-form-actions">
            <button type="button" className="secondary" onClick={() => setEditandoPerfil(false)}>
              Cancelar
            </button>
            <button type="submit" className="primary">
              Guardar cambios
            </button>
          </div>
        </form>
      </Dialog>
      <GlobalTooltip />
    </div>
  );
}

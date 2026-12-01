import type {
  Asignatura,
  NuevaAsignatura,
  NuevaTarea,
  Tarea,
  TareaEditable,
} from "../../domain/entities";
import { FESTIVOS_ESCOLARES_BCN_26_27 } from "../../domain/festivos";
import { buscarAsignaturaExistente, esEventoDeDamOAsix, parsearCalendarioIcs } from "../../domain/ical";
import { supabase } from "../supabase/client";
import { supabaseTareasRepository } from "../supabase/tareas.repository";

const PALETA_CURSOS_NUEVOS = [
  "#0ea5e9",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#14b8a6",
  "#6366f1",
];

const IDB_NAME = "calendarappio-ics-handles-v1";
const IDB_STORE = "handles";
const IDB_KEY = "ics-folder";
const LAST_FINGERPRINT_KEY = "agenda-ics-folder-last-fingerprint";

function huellaTexto(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export interface ResultadoSincronizacionIcs {
  ok: boolean;
  totalEnFeed: number;
  creados: number;
  actualizados: number;
  eliminados?: number;
  sinCambios: number;
  asignaturasCreadas: number;
  contieneFestivos: boolean;
  bloqueadoCloudflare?: boolean;
  error?: string;
}

export interface DependenciasSyncIcs {
  tareasActuales: readonly Tarea[];
  asignaturasActuales: readonly Asignatura[];
  seccionEscolarId: string;
  excluirDamAsix?: boolean;
  crearTarea: (n: NuevaTarea) => Promise<void>;
  actualizarTarea: (id: string, cambios: TareaEditable) => Promise<void>;
  borrarTarea?: (id: string) => Promise<void>;
  marcarTareaHecha?: (t: Tarea) => Promise<void>;
  crearAsignatura: (n: NuevaAsignatura) => Promise<Asignatura>;
  asignarCategoria: (asignaturaId: string, categoriaId: string) => void;
  asegurarFiltroFestivo?: () => void;
  recargarTareas?: () => Promise<void>;
}

function pareceTareaEscolarImportada(t: Tarea): boolean {
  return Boolean(
    t.externalUid ||
      t.externalData ||
      /^venciment de\s+/i.test(t.titulo.trim()),
  );
}

/**
 * Limpia tareas escolares de ciclos excluidos (DAM / ASIX) y fusiona copias duplicadas
 * creadas antes de tener `external_uid`, conservando siempre `hecha = true` si alguna copia estaba completada.
 */
export async function limpiarTareasImportadasYDuplicadas(
  deps: Pick<DependenciasSyncIcs, "excluirDamAsix" | "borrarTarea" | "marcarTareaHecha" | "recargarTareas">,
): Promise<number> {
  if (!deps.borrarTarea) return 0;
  const excluirDamAsix = deps.excluirDamAsix ?? true;

  let lista: Tarea[];
  try {
    lista = await supabaseTareasRepository.list();
  } catch {
    return 0;
  }

  let eliminadas = 0;
  const grupos = new Map<string, Tarea[]>();

  for (const t of lista) {
    if (!pareceTareaEscolarImportada(t)) continue;

    if (excluirDamAsix && esEventoDeDamOAsix(t.titulo, t.externalData?.cursoOrigen)) {
      await deps.borrarTarea(t.id);
      eliminadas++;
      continue;
    }

    const clave = `${t.fecha}|${t.titulo.trim().toLowerCase()}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), t]);
  }

  for (const [, items] of grupos) {
    if (items.length <= 1) continue;
    const algunaHecha = items.some((x) => x.hecha);
    // Preferimos conservar la copia que ya tenga `externalUid` o que ya esté marcada como `hecha`
    const ordenadas = [...items].sort((a, b) => {
      const score = (x: Tarea): number => (x.externalUid ? 2 : 0) + (x.hecha ? 1 : 0);
      return score(b) - score(a);
    });
    const principal = ordenadas[0];
    if (algunaHecha && !principal.hecha && deps.marcarTareaHecha) {
      await deps.marcarTareaHecha(principal);
    }
    for (let i = 1; i < ordenadas.length; i++) {
      await deps.borrarTarea(ordenadas[i].id);
      eliminadas++;
    }
  }

  if (eliminadas > 0 && deps.recargarTareas) {
    await deps.recargarTareas();
  }
  return eliminadas;
}

/** Carga los festivos oficiales de Barcelona / Catalunya (curs 2026-2027) bajo la etiqueta «Festivos». */
export async function importarFestivosEscolaresBarcelona(
  deps: DependenciasSyncIcs,
): Promise<{ creados: number; total: number }> {
  deps.asegurarFiltroFestivo?.();

  let tareasFrescas: readonly Tarea[] = deps.tareasActuales;
  try {
    tareasFrescas = await supabaseTareasRepository.list();
  } catch {
    /* usar caché en memoria */
  }

  const existentesPorUid = new Set(
    tareasFrescas.map((t) => t.externalUid ?? t.externalData?.uid).filter(Boolean),
  );
  const existentesTituloFecha = new Set(
    tareasFrescas.map((t) => `${t.fecha}|${t.titulo.trim().toLowerCase()}`),
  );

  let creados = 0;
  for (const festivo of FESTIVOS_ESCOLARES_BCN_26_27) {
    if (
      (festivo.externalUid && existentesPorUid.has(festivo.externalUid)) ||
      existentesTituloFecha.has(`${festivo.fecha}|${festivo.titulo.trim().toLowerCase()}`)
    ) {
      continue;
    }
    await deps.crearTarea(festivo);
    creados++;
  }

  if (creados > 0 && deps.recargarTareas) {
    await deps.recargarTareas();
  }
  return { creados, total: FESTIVOS_ESCOLARES_BCN_26_27.length };
}

/** Sincroniza eventos parseados de uno o varios `.ics` contra las tareas del usuario sin duplicar por `UID`. */
export async function sincronizarTextosIcs(
  textosIcs: string | readonly string[],
  deps: DependenciasSyncIcs,
): Promise<ResultadoSincronizacionIcs> {
  const excluirDamAsix = deps.excluirDamAsix ?? true;
  const eventos = parsearCalendarioIcs(textosIcs, { excluirDamAsix });
  if (eventos.length === 0) {
    return {
      ok: false,
      totalEnFeed: 0,
      creados: 0,
      actualizados: 0,
      sinCambios: 0,
      asignaturasCreadas: 0,
      contieneFestivos: false,
      error: "El archivo no contiene eventos aplicables (.ics / VEVENT).",
    };
  }

  const eliminadosLimpieza = await limpiarTareasImportadasYDuplicadas(deps);

  let tareasBase: readonly Tarea[] = deps.tareasActuales;
  try {
    tareasBase = await supabaseTareasRepository.list();
  } catch {
    /* fallback a memoria */
  }

  const tieneFestivos = eventos.some((e) => e.esFestivo);
  if (tieneFestivos && deps.asegurarFiltroFestivo) {
    deps.asegurarFiltroFestivo();
  }

  let listaAsignaturas = [...deps.asignaturasActuales];
  let asignaturasCreadas = 0;

  const porUid = new Map<string, Tarea>();
  const porClaveTituloFecha = new Map<string, Tarea>();
  for (const t of tareasBase) {
    const uid = t.externalUid ?? t.externalData?.uid;
    if (uid) porUid.set(uid, t);
    porClaveTituloFecha.set(`${t.fecha}|${t.titulo.trim().toLowerCase()}`, t);
  }

  let creados = 0;
  let actualizados = 0;
  let sinCambios = 0;

  for (const ev of eventos) {
    let asig = buscarAsignaturaExistente(ev.externalData.cursoOrigen, listaAsignaturas);

    if (!asig && !ev.esFestivo && ev.nombreAsignaturaSugerida) {
      const usados = new Set(listaAsignaturas.map((a) => a.color.toLowerCase()));
      const color =
        PALETA_CURSOS_NUEVOS.find((c) => !usados.has(c.toLowerCase())) ??
        PALETA_CURSOS_NUEVOS[listaAsignaturas.length % PALETA_CURSOS_NUEVOS.length];
      try {
        const creada = await deps.crearAsignatura({
          nombre: ev.nombreAsignaturaSugerida,
          color,
        });
        listaAsignaturas = [...listaAsignaturas, creada];
        deps.asignarCategoria(creada.id, deps.seccionEscolarId);
        asig = creada;
        asignaturasCreadas++;
      } catch {
        asig = buscarAsignaturaExistente(ev.nombreAsignaturaSugerida, listaAsignaturas);
      }
    }

    const existente =
      porUid.get(ev.uid) ?? porClaveTituloFecha.get(`${ev.fecha}|${ev.titulo.trim().toLowerCase()}`);

    const tipoFinal = existente ? existente.tipo : (ev.esFestivo ? "festivo" : ev.tipoSugerido);
    const asignaturaFinal = asig?.id ?? existente?.asignaturaId ?? null;

    if (!existente) {
      await deps.crearTarea({
        titulo: ev.titulo,
        descripcion: ev.descripcion,
        tipo: tipoFinal,
        fecha: ev.fecha,
        hora: ev.hora,
        asignaturaId: asignaturaFinal,
        externalUid: ev.uid,
        externalData: ev.externalData,
      });
      creados++;
      continue;
    }

    // Si el alumno adelantó/movió la tarea en su agenda personal pero el profesor NO cambió
    // la fecha oficial en Sallenet, respetamos la fecha personal del alumno.
    const fechaOficialPrevia = existente.externalData?.fechaOficial ?? existente.fecha;
    const horaOficialPrevia =
      existente.externalData?.horaOficial !== undefined ? existente.externalData.horaOficial : existente.hora;
    const profesorCambioFecha = fechaOficialPrevia !== ev.fecha;
    const profesorCambioHora =
      (horaOficialPrevia ? horaOficialPrevia.slice(0, 5) : null) !== (ev.hora ? ev.hora.slice(0, 5) : null);

    const fechaDestino = profesorCambioFecha ? ev.fecha : existente.fecha;
    const horaDestino = profesorCambioHora ? ev.hora : existente.hora;

    const cambioDatos =
      existente.titulo !== ev.titulo ||
      (existente.descripcion ?? null) !== (ev.descripcion ?? null) ||
      existente.fecha !== fechaDestino ||
      (existente.hora ? existente.hora.slice(0, 5) : null) !== (horaDestino ? horaDestino.slice(0, 5) : null) ||
      existente.asignaturaId !== asignaturaFinal ||
      existente.externalUid !== ev.uid ||
      JSON.stringify(existente.externalData ?? null) !== JSON.stringify(ev.externalData);

    if (cambioDatos) {
      await deps.actualizarTarea(existente.id, {
        titulo: ev.titulo,
        descripcion: ev.descripcion,
        tipo: tipoFinal,
        fecha: fechaDestino,
        hora: horaDestino,
        asignaturaId: asignaturaFinal,
        externalUid: ev.uid,
        externalData: ev.externalData,
      });
      actualizados++;
    } else {
      sinCambios++;
    }
  }

  if (deps.recargarTareas && (creados > 0 || actualizados > 0 || eliminadosLimpieza > 0)) {
    await deps.recargarTareas();
  }

  return {
    ok: true,
    totalEnFeed: eventos.length,
    creados,
    actualizados,
    eliminados: eliminadosLimpieza,
    sinCambios,
    asignaturasCreadas,
    contieneFestivos: tieneFestivos,
  };
}

/** Invoca la Edge Function `sincronizar-ics` para sincronizar directamente desde una URL iCalendar (.ics). */
export async function sincronizarDesdeUrlIcs(
  url: string,
  deps: DependenciasSyncIcs,
): Promise<ResultadoSincronizacionIcs> {
  if (!url.trim()) {
    return {
      ok: false,
      totalEnFeed: 0,
      creados: 0,
      actualizados: 0,
      sinCambios: 0,
      asignaturasCreadas: 0,
      contieneFestivos: false,
      error: "Introduce la URL del calendario .ics.",
    };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      ok: false,
      totalEnFeed: 0,
      creados: 0,
      actualizados: 0,
      sinCambios: 0,
      asignaturasCreadas: 0,
      contieneFestivos: false,
      error: "Sin conexión a internet.",
    };
  }

  try {
    const { data, error } = await supabase.functions.invoke("sincronizar-ics", {
      body: { url: url.trim() },
    });

    if (error) {
      return {
        ok: false,
        totalEnFeed: 0,
        creados: 0,
        actualizados: 0,
        sinCambios: 0,
        asignaturasCreadas: 0,
        contieneFestivos: false,
        error: `No se pudo contactar con el sincronizador: ${error.message}`,
      };
    }

    const res = data as {
      ok?: boolean;
      feeds?: string[];
      bloqueadoCloudflare?: boolean;
      error?: string;
    } | null;

    if (!res?.ok || !res.feeds?.length) {
      return {
        ok: false,
        totalEnFeed: 0,
        creados: 0,
        actualizados: 0,
        sinCambios: 0,
        asignaturasCreadas: 0,
        contieneFestivos: false,
        bloqueadoCloudflare: Boolean(res?.bloqueadoCloudflare),
        error: res?.error ?? "No se recibieron eventos desde la URL.",
      };
    }

    return sincronizarTextosIcs(res.feeds, deps);
  } catch (e) {
    return {
      ok: false,
      totalEnFeed: 0,
      creados: 0,
      actualizados: 0,
      sinCambios: 0,
      asignaturasCreadas: 0,
      contieneFestivos: false,
      error: e instanceof Error ? e.message : "Error inesperado al sincronizar URL.",
    };
  }
}

// --- Vigilancia automática de carpeta local (File System Access API estándar en Chrome / Edge / Arc / Brave) ---

interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}

export function soportaCarpetaAutoSync(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as DirectoryPickerWindow).showDirectoryPicker === "function";
}

function abrirIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function guardarHandleCarpeta(handle: FileSystemDirectoryHandle | null): Promise<void> {
  const db = await abrirIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    if (handle) store.put(handle, IDB_KEY);
    else store.delete(IDB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function leerHandleCarpeta(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await abrirIdb();
    const res = await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export interface EstadoCarpetaIcs {
  nombre: string | null;
  permisoConcedido: boolean;
}

export async function obtenerEstadoCarpetaVinculada(): Promise<EstadoCarpetaIcs> {
  const base = await leerHandleCarpeta();
  if (!base) return { nombre: null, permisoConcedido: false };
  const h = base as PermisoDirectoryHandle;
  try {
    if (h.queryPermission) {
      const perm = await h.queryPermission({ mode: "read" });
      return { nombre: base.name, permisoConcedido: perm === "granted" };
    }
    return { nombre: base.name, permisoConcedido: true };
  } catch {
    return { nombre: base.name, permisoConcedido: false };
  }
}

export async function obtenerNombreCarpetaVinculada(): Promise<string | null> {
  const h = await leerHandleCarpeta();
  return h?.name ?? null;
}

export async function desvincularCarpetaIcs(): Promise<void> {
  await guardarHandleCarpeta(null);
  try {
    localStorage.removeItem(LAST_FINGERPRINT_KEY);
  } catch {
    /* ignore */
  }
}

export async function vincularCarpetaDescargasIcs(): Promise<string | null> {
  const win = window as unknown as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) return null;
  const handle = await win.showDirectoryPicker({ mode: "read" });
  await guardarHandleCarpeta(handle);
  try {
    localStorage.removeItem(LAST_FINGERPRINT_KEY);
  } catch {
    /* ignore */
  }
  return handle.name;
}

interface PermisoDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
}

/**
 * Revisa la carpeta vinculada buscando el archivo `.ics` más reciente.
 * Si `forzar` es `true` (sincronización periódica cada X minutos), vuelve a evaluar el archivo
 * aunque el sistema de archivos no haya cambiado `lastModified` (útil en carpetas de Google Drive).
 */
export async function revisarCarpetaVinculadaIcs(
  deps: DependenciasSyncIcs,
  forzar = false,
  pedirPermisoSiFalta = false,
): Promise<(ResultadoSincronizacionIcs & { permisoDenegado?: boolean }) | null> {
  const baseHandle = await leerHandleCarpeta();
  if (!baseHandle) return null;
  const handle = baseHandle as PermisoDirectoryHandle;

  try {
    if (handle.queryPermission) {
      let perm = await handle.queryPermission({ mode: "read" });
      if (perm !== "granted" && pedirPermisoSiFalta && handle.requestPermission) {
        perm = await handle.requestPermission({ mode: "read" });
      }
      if (perm !== "granted") {
        return {
          ok: false,
          permisoDenegado: true,
          totalEnFeed: 0,
          creados: 0,
          actualizados: 0,
          sinCambios: 0,
          asignaturasCreadas: 0,
          contieneFestivos: false,
        };
      }
    }

    if (!handle.values) return null;

    let archivoMasReciente: File | null = null;
    for await (const entry of handle.values()) {
      if (entry.kind !== "file") continue;
      if (!entry.name.toLowerCase().endsWith(".ics")) continue;
      const fileHandle = entry as FileSystemFileHandle;
      const file = await fileHandle.getFile();
      if (!archivoMasReciente || file.lastModified > archivoMasReciente.lastModified) {
        archivoMasReciente = file;
      }
    }

    if (!archivoMasReciente) {
      return forzar
        ? {
            ok: false,
            totalEnFeed: 0,
            creados: 0,
            actualizados: 0,
            sinCambios: 0,
            asignaturasCreadas: 0,
            contieneFestivos: false,
            error: `No se encontró ningún archivo .ics dentro de la carpeta «${handle.name}».`,
          }
        : null;
    }

    const texto = await archivoMasReciente.text();
    const fingerprintActual = `${archivoMasReciente.name}:${archivoMasReciente.lastModified}:${archivoMasReciente.size}:${huellaTexto(texto)}`;
    const prevFingerprint = localStorage.getItem(LAST_FINGERPRINT_KEY) ?? "";

    if (!forzar && fingerprintActual === prevFingerprint) {
      return null;
    }

    const res = await sincronizarTextosIcs(texto, deps);
    if (res.ok) {
      try {
        localStorage.setItem(LAST_FINGERPRINT_KEY, fingerprintActual);
      } catch {
        /* ignore */
      }
    }
    return res;
  } catch {
    return null;
  }
}

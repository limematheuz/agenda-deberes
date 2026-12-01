import type { TareasRepository } from "../../domain/ports";
import type { DatosEventoExterno, NuevaTarea, Tarea, TareaEditable } from "../../domain/entities";
import type { Database } from "./database.types";
import { assertOk, supabase } from "./client";
import {
  enqueueOp,
  flushSyncQueue,
  generateOfflineId,
  isNetworkError,
  isOfflineId,
  readTareasCache,
  registerSyncExecutors,
  writeTareasCache,
} from "../offline/syncManager";

type Row = Database["public"]["Tables"]["tareas"]["Row"];
const FALLBACK_DESC_KEY = "agenda-descripciones-fallback";
const FALLBACK_EXT_KEY = "agenda-external-events-fallback";

let columnaDescripcionDisponible: boolean | null = null;
let columnasExternasDisponibles: boolean | null = null;

interface ExternalFallbackEntry {
  externalUid: string | null;
  externalData: DatosEventoExterno | null;
}

const readFallbackDesc = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(FALLBACK_DESC_KEY) ?? "{}"); } catch { return {}; }
};
const saveFallbackDesc = (id: string, descripcion: string | null | undefined): void => {
  const mapa = readFallbackDesc();
  if (descripcion?.trim()) mapa[id] = descripcion.trim();
  else delete mapa[id];
  try { localStorage.setItem(FALLBACK_DESC_KEY, JSON.stringify(mapa)); } catch { /* ignore */ }
};

const readFallbackExt = (): Record<string, ExternalFallbackEntry> => {
  try { return JSON.parse(localStorage.getItem(FALLBACK_EXT_KEY) ?? "{}"); } catch { return {}; }
};
const saveFallbackExt = (id: string, externalUid?: string | null, externalData?: DatosEventoExterno | null): void => {
  const mapa = readFallbackExt();
  if (externalUid || externalData) {
    mapa[id] = { externalUid: externalUid ?? null, externalData: externalData ?? null };
  } else {
    delete mapa[id];
  }
  try { localStorage.setItem(FALLBACK_EXT_KEY, JSON.stringify(mapa)); } catch { /* ignore */ }
};

const fromRow = (
  r: Row,
  fallbackDesc: Readonly<Record<string, string>>,
  fallbackExt: Readonly<Record<string, ExternalFallbackEntry>>,
): Tarea => {
  const extLocal = fallbackExt[r.id];
  const extData = (r.external_data as DatosEventoExterno | null | undefined) ?? extLocal?.externalData ?? null;
  const extUid = r.external_uid ?? extLocal?.externalUid ?? extData?.uid ?? null;
  return {
    id: r.id,
    titulo: r.titulo,
    descripcion: r.descripcion ?? fallbackDesc[r.id] ?? null,
    tipo: r.tipo,
    fecha: r.fecha,
    hora: r.hora,
    hecha: r.hecha,
    asignaturaId: r.asignatura_id,
    externalUid: extUid,
    externalData: extData,
  };
};

async function createRemote(n: NuevaTarea): Promise<Tarea> {
  const descripcion = n.descripcion?.trim() || null;
  const base: Database["public"]["Tables"]["tareas"]["Insert"] = {
    titulo: n.titulo,
    tipo: n.tipo,
    fecha: n.fecha,
    hora: n.hora,
    asignatura_id: n.asignaturaId,
  };
  const conDesc = columnaDescripcionDisponible === false ? base : { ...base, descripcion };
  const conExt =
    columnasExternasDisponibles === false || (!n.externalUid && !n.externalData)
      ? conDesc
      : { ...conDesc, external_uid: n.externalUid ?? null, external_data: n.externalData ?? null };

  let res = await supabase.from("tareas").insert(conExt).select().single();
  if (res.error && (res.error.message.includes("external_uid") || res.error.message.includes("external_data"))) {
    columnasExternasDisponibles = false;
    res = await supabase.from("tareas").insert(conDesc).select().single();
  } else if (!res.error && (n.externalUid || n.externalData) && columnasExternasDisponibles === null) {
    columnasExternasDisponibles = true;
  }

  if (res.error && res.error.message.includes("descripcion")) {
    columnaDescripcionDisponible = false;
    res = await supabase.from("tareas").insert(base).select().single();
  } else if (!res.error && columnaDescripcionDisponible === null) {
    columnaDescripcionDisponible = true;
  }

  assertOk(res.error);
  if (!res.data) throw new Error("No se recibió la tarea creada");
  saveFallbackDesc(res.data.id, descripcion);
  if (n.externalUid || n.externalData) {
    saveFallbackExt(res.data.id, n.externalUid ?? null, n.externalData ?? null);
  }
  return fromRow(
    {
      ...res.data,
      descripcion: res.data.descripcion ?? descripcion,
      external_uid: res.data.external_uid ?? n.externalUid ?? null,
      external_data: res.data.external_data ?? n.externalData ?? null,
    },
    readFallbackDesc(),
    readFallbackExt(),
  );
}

async function setDoneRemote(id: string, hecha: boolean): Promise<void> {
  assertOk((await supabase.from("tareas").update({ hecha }).eq("id", id)).error);
}

async function updateRemote(id: string, cambios: TareaEditable): Promise<void> {
  const descripcion = cambios.descripcion === undefined ? undefined : (cambios.descripcion?.trim() || null);
  const base: Database["public"]["Tables"]["tareas"]["Update"] = {
    titulo: cambios.titulo,
    tipo: cambios.tipo,
    fecha: cambios.fecha,
    hora: cambios.hora,
    asignatura_id: cambios.asignaturaId,
  };
  const conDesc = descripcion === undefined || columnaDescripcionDisponible === false ? base : { ...base, descripcion };
  const incluyeExt = cambios.externalUid !== undefined || cambios.externalData !== undefined;
  const conExt =
    !incluyeExt || columnasExternasDisponibles === false
      ? conDesc
      : {
          ...conDesc,
          ...(cambios.externalUid !== undefined ? { external_uid: cambios.externalUid } : {}),
          ...(cambios.externalData !== undefined ? { external_data: cambios.externalData } : {}),
        };

  let { error } = await supabase.from("tareas").update(conExt).eq("id", id);
  if (error && (error.message.includes("external_uid") || error.message.includes("external_data"))) {
    columnasExternasDisponibles = false;
    ({ error } = await supabase.from("tareas").update(conDesc).eq("id", id));
  } else if (!error && incluyeExt && columnasExternasDisponibles === null) {
    columnasExternasDisponibles = true;
  }

  if (error && error.message.includes("descripcion")) {
    columnaDescripcionDisponible = false;
    ({ error } = await supabase.from("tareas").update(base).eq("id", id));
  } else if (!error && descripcion !== undefined && columnaDescripcionDisponible === null) {
    columnaDescripcionDisponible = true;
  }
  assertOk(error);
  if (descripcion !== undefined) saveFallbackDesc(id, descripcion);
  if (incluyeExt) saveFallbackExt(id, cambios.externalUid ?? null, cambios.externalData ?? null);
}

async function removeRemote(id: string): Promise<void> {
  assertOk((await supabase.from("tareas").delete().eq("id", id)).error);
  saveFallbackDesc(id, null);
  saveFallbackExt(id, null, null);
}

registerSyncExecutors({
  createTareaRemote: createRemote,
  setTareaDoneRemote: setDoneRemote,
  updateTareaRemote: updateRemote,
  removeTareaRemote: removeRemote,
});

export const supabaseTareasRepository: TareasRepository = {
  async list(): Promise<Tarea[]> {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return readTareasCache();
    }
    try {
      await flushSyncQueue();
      const { data, error } = await supabase.from("tareas").select("*").order("fecha").order("hora", { nullsFirst: true });
      assertOk(error);
      const fallbackDesc = readFallbackDesc();
      const fallbackExt = readFallbackExt();
      const lista = (data ?? []).map((r) => fromRow(r, fallbackDesc, fallbackExt));
      writeTareasCache(lista);
      return lista;
    } catch (err) {
      if (isNetworkError(err)) {
        return readTareasCache();
      }
      throw err;
    }
  },

  async create(n: NuevaTarea): Promise<Tarea> {
    const descripcion = n.descripcion?.trim() || null;
    if (typeof navigator === "undefined" || navigator.onLine) {
      try {
        const creada = await createRemote(n);
        writeTareasCache([...readTareasCache(), creada]);
        return creada;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    const tempId = generateOfflineId("tarea");
    const tareaLocal: Tarea = {
      id: tempId,
      titulo: n.titulo,
      descripcion,
      tipo: n.tipo,
      fecha: n.fecha,
      hora: n.hora,
      hecha: false,
      asignaturaId: n.asignaturaId,
      externalUid: n.externalUid ?? null,
      externalData: n.externalData ?? null,
    };
    saveFallbackDesc(tempId, descripcion);
    if (n.externalUid || n.externalData) {
      saveFallbackExt(tempId, n.externalUid ?? null, n.externalData ?? null);
    }
    writeTareasCache([...readTareasCache(), tareaLocal]);
    enqueueOp({ kind: "tarea:create", tempId, payload: n, createdAt: Date.now() });
    return tareaLocal;
  },

  async setDone(id: string, hecha: boolean): Promise<void> {
    writeTareasCache(readTareasCache().map((t) => (t.id === id ? { ...t, hecha } : t)));
    if ((typeof navigator === "undefined" || navigator.onLine) && !isOfflineId(id)) {
      try {
        await setDoneRemote(id, hecha);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    enqueueOp({ kind: "tarea:setDone", id, hecha, createdAt: Date.now() });
  },

  async update(id: string, cambios: TareaEditable): Promise<void> {
    const descripcion = cambios.descripcion === undefined ? undefined : (cambios.descripcion?.trim() || null);
    writeTareasCache(
      readTareasCache().map((t) =>
        t.id === id
          ? {
              ...t,
              ...cambios,
              descripcion: descripcion === undefined ? t.descripcion : descripcion,
              externalUid: cambios.externalUid === undefined ? t.externalUid : cambios.externalUid,
              externalData: cambios.externalData === undefined ? t.externalData : cambios.externalData,
            }
          : t,
      ),
    );
    if (descripcion !== undefined) saveFallbackDesc(id, descripcion);
    if (cambios.externalUid !== undefined || cambios.externalData !== undefined) {
      saveFallbackExt(id, cambios.externalUid ?? null, cambios.externalData ?? null);
    }

    if ((typeof navigator === "undefined" || navigator.onLine) && !isOfflineId(id)) {
      try {
        await updateRemote(id, cambios);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    enqueueOp({ kind: "tarea:update", id, cambios, createdAt: Date.now() });
  },

  async remove(id: string): Promise<void> {
    writeTareasCache(readTareasCache().filter((t) => t.id !== id));
    saveFallbackDesc(id, null);
    saveFallbackExt(id, null, null);

    if ((typeof navigator === "undefined" || navigator.onLine) && !isOfflineId(id)) {
      try {
        await removeRemote(id);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    enqueueOp({ kind: "tarea:remove", id, createdAt: Date.now() });
  },
};

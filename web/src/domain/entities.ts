export type ISODate = string; // YYYY-MM-DD
export type TipoTarea = string;

export const TIPOS: ReadonlyArray<{ value: TipoTarea; label: string }> = [
  { value: "ejercicio", label: "Tareas" },
  { value: "examen", label: "Importante" },
  { value: "practica", label: "Proyectos" },
  { value: "otro", label: "Otro" },
];
export const COLORES_TIPO_BASE: Readonly<Record<string, string>> = {
  ejercicio: "#0a84ff",
  examen: "#ff453a",
  practica: "#30b46b",
  otro: "#af52de",
};
const PALETA_FILTROS_EXTRA = [
  "#f59e0b",
  "#14b8a6",
  "#ec4899",
  "#6366f1",
  "#f97316",
  "#06b6d4",
  "#84cc16",
  "#0a84ff",
];

export interface TagExtra {
  value: TipoTarea;
  label: string;
  color: string;
}

export interface PreferenciasFiltros {
  visibles: TipoTarea[];
  etiquetas: Partial<Record<TipoTarea, string>>;
  colores: Partial<Record<TipoTarea, string>>;
  extras: TagExtra[];
  orden: TipoTarea[];
}

export interface DefinicionFiltro {
  value: TipoTarea;
  label: string;
  baseLabel: string;
  color: string;
  visible: boolean;
  esExtra: boolean;
}

export const preferenciasFiltrosPorDefecto = (): PreferenciasFiltros => ({
  visibles: TIPOS.map((tipo) => tipo.value),
  etiquetas: {},
  colores: {},
  extras: [],
  orden: TIPOS.map((tipo) => tipo.value),
});

export function normalizarPreferenciasFiltros(
  raw: Partial<PreferenciasFiltros> | null | undefined,
): PreferenciasFiltros {
  if (!raw || typeof raw !== "object") return preferenciasFiltrosPorDefecto();
  const baseIds = new Set(TIPOS.map((t) => t.value));
  const seenExtras = new Set<TipoTarea>();
  const etiquetas: Partial<Record<TipoTarea, string>> = { ...(raw.etiquetas ?? {}) };
  const colores: Partial<Record<TipoTarea, string>> = { ...(raw.colores ?? {}) };

  const extras: TagExtra[] = [];
  for (const tag of raw.extras ?? []) {
    if (!tag?.value || typeof tag.value !== "string" || baseIds.has(tag.value) || seenExtras.has(tag.value)) continue;
    const baseLabel = typeof tag.label === "string" && tag.label.trim() ? tag.label.trim() : "Etiqueta";
    const resolvedLabel = etiquetas[tag.value]?.trim() || baseLabel;
    const resolvedColor = colores[tag.value] || (typeof tag.color === "string" && tag.color ? tag.color : "#0a84ff");
    seenExtras.add(tag.value);
    extras.push({ value: tag.value, label: resolvedLabel, color: resolvedColor });
    colores[tag.value] = resolvedColor;
  }

  const todosIds = [...TIPOS.map((t) => t.value), ...extras.map((e) => e.value)];
  const validas = new Set<TipoTarea>(todosIds);
  const ordenGuardado: TipoTarea[] = [];
  for (const id of raw.orden ?? []) {
    if (typeof id === "string" && validas.has(id) && !ordenGuardado.includes(id)) {
      ordenGuardado.push(id);
    }
  }
  const orden = [...ordenGuardado, ...todosIds.filter((id) => !ordenGuardado.includes(id))];

  const visiblesRaw = Array.isArray(raw.visibles)
    ? raw.visibles.filter((id): id is TipoTarea => typeof id === "string" && validas.has(id))
    : [...orden];
  const visiblesUnicos = [...new Set(visiblesRaw)];
  const visibles = visiblesUnicos.length > 0 ? visiblesUnicos : [orden[0] ?? "ejercicio"];

  return { visibles, etiquetas, colores, extras, orden };
}

export function resolverDefinicionesFiltros(prefs: PreferenciasFiltros): DefinicionFiltro[] {
  const baseMap = new Map(TIPOS.map((t) => [t.value, t.label]));
  const extraMap = new Map(prefs.extras.map((e) => [e.value, e]));
  const visiblesSet = new Set(prefs.visibles);

  return prefs.orden
    .filter((id) => baseMap.has(id) || extraMap.has(id))
    .map((id) => {
      const extra = extraMap.get(id);
      const baseLabel = baseMap.get(id) ?? extra?.label ?? id;
      const customLabel = prefs.etiquetas[id]?.trim();
      const label = customLabel || baseLabel;
      const color = prefs.colores[id] ?? extra?.color ?? COLORES_TIPO_BASE[id] ?? "#0a84ff";
      return {
        value: id,
        label,
        baseLabel,
        color,
        visible: visiblesSet.has(id),
        esExtra: Boolean(extra),
      };
    });
}

export function siguienteColorFiltro(prefs: PreferenciasFiltros): string {
  const usados = new Set(resolverDefinicionesFiltros(prefs).map((d) => d.color.toLowerCase()));
  return PALETA_FILTROS_EXTRA.find((c) => !usados.has(c.toLowerCase())) ?? PALETA_FILTROS_EXTRA[0];
}

export const tipoLabel = (t: TipoTarea): string => TIPOS.find((x) => x.value === t)?.label ?? t;

export interface EnlaceEventoExterno {
  etiqueta: string;
  url: string;
}

export interface DatosEventoExterno {
  uid: string;
  fuente: "sallenet" | "ics";
  cursoOrigen: string | null;
  ubicacion: string | null;
  enlaceEvento: string | null;
  enlaces: EnlaceEventoExterno[];
  fechaOficial?: ISODate | null;
  horaOficial?: string | null;
  fechaFin: ISODate | null;
  horaFin: string | null;
  todoElDia: boolean;
  ultimaModificacion: string | null;
}

export interface ConfigCalendarioExterno {
  url: string;
  nombre: string;
  autoSyncMinutos: number;
  ultimaSincronizacion: string | null;
  totalImportados: number;
  bloqueadoCloudflare?: boolean;
  excluirDamAsix?: boolean;
}

export interface Asignatura { id: string; nombre: string; color: string; orden: number }
export interface Tarea {
  id: string;
  titulo: string;
  descripcion: string | null;
  tipo: TipoTarea;
  fecha: ISODate;
  hora: string | null; // HH:MM; null = tarea sin hora concreta
  hecha: boolean;
  asignaturaId: string | null; // null = recordatorio general, sin asignatura
  externalUid?: string | null;
  externalData?: DatosEventoExterno | null;
}
export type NuevaTarea = Omit<Tarea, "id" | "hecha" | "descripcion"> & { descripcion?: string | null };
export type TareaEditable = Pick<Tarea, "titulo" | "tipo" | "fecha" | "hora" | "asignaturaId"> & {
  descripcion?: string | null;
  externalUid?: string | null;
  externalData?: DatosEventoExterno | null;
};
export type NuevaAsignatura = Omit<Asignatura, "id" | "orden">;

export interface ClaseSemanal {
  id: string;
  diaSemana: number; // 1 = Lunes .. 5 = Viernes (Date.getDay())
  horaInicio: string; // HH:MM
  horaFin: string; // HH:MM
  asignaturaId: string;
  titulo?: string;
  color?: string;
  aula?: string | null;
}

export interface ItemChecklist {
  id: string;
  texto: string;
  hecho: boolean;
}

export interface Recordatorio {
  id: string;
  titulo: string;
  nota: string;
  items: ItemChecklist[];
  fechaAviso: ISODate | null;
  horaAviso: string | null;
  hecho: boolean;
  creadoEn: string;
}

export interface NotaBloc {
  id: string;
  titulo: string;
  contenido: string;
  items: ItemChecklist[];
  color: string;
  actualizadoEn: string;
}

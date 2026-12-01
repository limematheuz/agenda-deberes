import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { filtrarTareas, type Filtro } from "../../domain/agenda";
import {
  normalizarPreferenciasFiltros,
  preferenciasFiltrosPorDefecto,
  resolverDefinicionesFiltros,
  siguienteColorFiltro,
  type Asignatura,
  type DefinicionFiltro,
  type PreferenciasFiltros,
  type Tarea,
  type TipoTarea,
} from "../../domain/entities";

export const FILTROS_STORAGE_KEY = "agenda-filtros";

export function leerPreferenciasFiltrosLocal(): PreferenciasFiltros {
  try {
    const raw = localStorage.getItem(FILTROS_STORAGE_KEY);
    if (!raw) return preferenciasFiltrosPorDefecto();
    return normalizarPreferenciasFiltros(JSON.parse(raw) as Partial<PreferenciasFiltros>);
  } catch {
    return preferenciasFiltrosPorDefecto();
  }
}

function guardarPreferenciasFiltrosLocal(prefs: PreferenciasFiltros): void {
  try {
    localStorage.setItem(FILTROS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota errors */
  }
}

export function tieneFiltrosPersonalizadosLocal(): boolean {
  try {
    return localStorage.getItem(FILTROS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function useTaskFilters(
  tareas: readonly Tarea[],
  asignaturas: ReadonlyMap<string, Asignatura>,
  onPersistirPreferencias?: (prefs: PreferenciasFiltros) => void,
) {
  const [tipo, setTipo] = useState<Filtro>("todos");
  const [asignatura, setAsignatura] = useState("todas");
  const [texto, setTexto] = useState("");
  const [preferencias, setPreferencias] = useState<PreferenciasFiltros>(leerPreferenciasFiltrosLocal);
  const persistRef = useRef(onPersistirPreferencias);
  persistRef.current = onPersistirPreferencias;

  const definiciones = useMemo<DefinicionFiltro[]>(
    () => resolverDefinicionesFiltros(preferencias),
    [preferencias],
  );
  const tiposVisibles = useMemo<DefinicionFiltro[]>(
    () => definiciones.filter((d) => d.visible),
    [definiciones],
  );
  const mapaTipos = useMemo<ReadonlyMap<TipoTarea, DefinicionFiltro>>(
    () => new Map(definiciones.map((d) => [d.value, d] as const)),
    [definiciones],
  );

  useEffect(() => {
    for (const def of definiciones) {
      document.documentElement.style.setProperty(`--tag-${def.value}`, def.color);
    }
  }, [definiciones]);

  useEffect(() => {
    if (tipo !== "todos" && !preferencias.visibles.includes(tipo)) {
      setTipo("todos");
    }
  }, [tipo, preferencias.visibles]);

  const actualizarPreferencias = useCallback(
    (updater: (actual: PreferenciasFiltros) => PreferenciasFiltros, sincronizarRemoto = true) => {
      setPreferencias((actual) => {
        const siguientes = normalizarPreferenciasFiltros(updater(actual));
        guardarPreferenciasFiltrosLocal(siguientes);
        if (sincronizarRemoto) {
          persistRef.current?.(siguientes);
        }
        return siguientes;
      });
    },
    [],
  );

  const alternarVisible = useCallback(
    (id: TipoTarea): void => {
      actualizarPreferencias((actual) => {
        const estaVisible = actual.visibles.includes(id);
        if (estaVisible && actual.visibles.length <= 1) {
          return actual;
        }
        const visibles = estaVisible
          ? actual.visibles.filter((valor) => valor !== id)
          : [...actual.visibles, id];
        return { ...actual, visibles };
      });
    },
    [actualizarPreferencias],
  );

  const cambiarEtiqueta = useCallback(
    (id: TipoTarea, etiqueta: string): void => {
      actualizarPreferencias((actual) => {
        const limpia = etiqueta.trim();
        const extras = actual.extras.map((tag) =>
          tag.value === id && limpia ? { ...tag, label: limpia } : tag,
        );
        return {
          ...actual,
          extras,
          etiquetas: { ...actual.etiquetas, [id]: etiqueta },
        };
      });
    },
    [actualizarPreferencias],
  );

  const normalizarEtiquetaVacia = useCallback(
    (id: TipoTarea): void => {
      actualizarPreferencias((actual) => {
        const valorActual = actual.etiquetas[id];
        if (valorActual === undefined || valorActual.trim().length > 0) return actual;
        const siguientesEtiquetas = { ...actual.etiquetas };
        delete siguientesEtiquetas[id];
        return { ...actual, etiquetas: siguientesEtiquetas };
      });
    },
    [actualizarPreferencias],
  );

  const cambiarColor = useCallback(
    (id: TipoTarea, color: string): void => {
      actualizarPreferencias((actual) => ({
        ...actual,
        extras: actual.extras.map((tag) => (tag.value === id ? { ...tag, color } : tag)),
        colores: { ...actual.colores, [id]: color },
      }));
    },
    [actualizarPreferencias],
  );

  const moverFiltro = useCallback(
    (origen: TipoTarea, destino: TipoTarea): void => {
      if (origen === destino) return;
      actualizarPreferencias((actual) => {
        const orden = actual.orden.filter((item) => item !== origen);
        const indiceDestino = orden.indexOf(destino);
        if (indiceDestino === -1) return actual;
        orden.splice(indiceDestino, 0, origen);
        return { ...actual, orden };
      });
    },
    [actualizarPreferencias],
  );

  const crearFiltro = useCallback(
    (etiquetaRaw: string, colorElegido?: string): TipoTarea | null => {
      const etiqueta = etiquetaRaw.trim();
      if (!etiqueta) return null;
      const nuevoId: TipoTarea = `etiqueta-${Date.now()}`;
      actualizarPreferencias((actual) => {
        const color = colorElegido || siguienteColorFiltro(actual);
        return {
          ...actual,
          extras: [...actual.extras, { value: nuevoId, label: etiqueta, color }],
          visibles: [...actual.visibles, nuevoId],
          orden: [...actual.orden, nuevoId],
          etiquetas: { ...actual.etiquetas, [nuevoId]: etiqueta },
          colores: { ...actual.colores, [nuevoId]: color },
        };
      });
      return nuevoId;
    },
    [actualizarPreferencias],
  );

  const asegurarFiltro = useCallback(
    (id: TipoTarea, etiqueta: string, color: string): void => {
      actualizarPreferencias((actual) => {
        const yaExiste = actual.extras.some((e) => e.value === id) || actual.orden.includes(id);
        if (yaExiste) {
          if (!actual.visibles.includes(id)) {
            return { ...actual, visibles: [...actual.visibles, id] };
          }
          return actual;
        }
        return {
          ...actual,
          extras: [...actual.extras, { value: id, label: etiqueta, color }],
          visibles: [...actual.visibles, id],
          orden: [...actual.orden, id],
          etiquetas: { ...actual.etiquetas, [id]: etiqueta },
          colores: { ...actual.colores, [id]: color },
        };
      });
    },
    [actualizarPreferencias],
  );

  const borrarFiltro = useCallback(
    (id: TipoTarea): void => {
      actualizarPreferencias((actual) => {
        const siguientesEtiquetas = { ...actual.etiquetas };
        const siguientesColores = { ...actual.colores };
        delete siguientesEtiquetas[id];
        delete siguientesColores[id];
        return {
          ...actual,
          extras: actual.extras.filter((tag) => tag.value !== id),
          visibles: actual.visibles.filter((tag) => tag !== id),
          orden: actual.orden.filter((tag) => tag !== id),
          etiquetas: siguientesEtiquetas,
          colores: siguientesColores,
        };
      });
    },
    [actualizarPreferencias],
  );

  const restablecerFiltros = useCallback((): void => {
    actualizarPreferencias(() => preferenciasFiltrosPorDefecto());
  }, [actualizarPreferencias]);

  const hidratarPreferencias = useCallback(
    (remotas: PreferenciasFiltros): void => {
      actualizarPreferencias(() => remotas, false);
    },
    [actualizarPreferencias],
  );

  const visibles = useMemo(() => {
    const base = filtrarTareas(tareas, { tipo, asignatura, texto: "" }, (id) => asignaturas.get(id)?.nombre ?? "");
    const q = texto.trim().toLowerCase();
    if (!q) return base;
    return base.filter((t) => {
      const nombreAsig = t.asignaturaId ? (asignaturas.get(t.asignaturaId)?.nombre ?? "").toLowerCase() : "";
      const nombreTipo = (mapaTipos.get(t.tipo)?.label ?? t.tipo).toLowerCase();
      return (
        t.titulo.toLowerCase().includes(q) ||
        (t.descripcion !== null && t.descripcion.toLowerCase().includes(q)) ||
        nombreAsig.includes(q) ||
        nombreTipo.includes(q)
      );
    });
  }, [tareas, tipo, asignatura, texto, asignaturas, mapaTipos]);

  return {
    tipo,
    setTipo,
    asignatura,
    setAsignatura,
    texto,
    setTexto,
    visibles,
    preferencias,
    definiciones,
    tiposVisibles,
    mapaTipos,
    alternarVisible,
    cambiarEtiqueta,
    normalizarEtiquetaVacia,
    cambiarColor,
    moverFiltro,
    crearFiltro,
    asegurarFiltro,
    borrarFiltro,
    restablecerFiltros,
    hidratarPreferencias,
  };
}

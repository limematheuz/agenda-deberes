import { useEffect, useState } from "react";
import {
  resolverDefinicionesFiltros,
  siguienteColorFiltro,
  type DefinicionFiltro,
  type PreferenciasFiltros,
  type TipoTarea,
} from "../../../domain/entities";
import type { Filtro } from "../../../domain/agenda";
import { leerPreferenciasFiltrosLocal } from "../../hooks/useTaskFilters";
import { Icon } from "../Icon/Icon";
import "./Tabs.css";

export interface FilterEditorControls {
  preferencias: PreferenciasFiltros;
  definiciones: readonly DefinicionFiltro[];
  tiposVisibles: readonly DefinicionFiltro[];
  alternarVisible: (tipo: TipoTarea) => void;
  cambiarEtiqueta: (tipo: TipoTarea, etiqueta: string) => void;
  normalizarEtiquetaVacia: (tipo: TipoTarea) => void;
  cambiarColor: (tipo: TipoTarea, color: string) => void;
  moverFiltro: (origen: TipoTarea, destino: TipoTarea) => void;
  crearFiltro: (etiqueta: string, color?: string) => TipoTarea | null;
  borrarFiltro: (tipo: TipoTarea) => void;
  restablecerFiltros: () => void;
}

interface Props {
  value: Filtro;
  onChange: (f: Filtro) => void;
  editor: FilterEditorControls;
}

function ColorSwatch({ color, onChange, label }: { color: string; onChange: (color: string) => void; label: string }) {
  return (
    <label className="color-swatch" title={label}>
      <input type="color" value={color} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      <span style={{ background: color }} />
    </label>
  );
}

export const tiposPersonalizados = (): ReadonlyArray<DefinicionFiltro> =>
  resolverDefinicionesFiltros(leerPreferenciasFiltrosLocal());

export function Tabs({ value, onChange, editor }: Props) {
  const {
    preferencias,
    definiciones,
    tiposVisibles,
    alternarVisible,
    cambiarEtiqueta,
    normalizarEtiquetaVacia,
    cambiarColor,
    moverFiltro,
    crearFiltro,
    borrarFiltro,
    restablecerFiltros,
  } = editor;

  const [configurando, setConfigurando] = useState(false);
  const [nuevaEtiqueta, setNuevaEtiqueta] = useState("");
  const [nuevoColor, setNuevoColor] = useState(() => siguienteColorFiltro(preferencias));

  useEffect(() => {
    if (configurando) {
      setNuevoColor(siguienteColorFiltro(preferencias));
    }
  }, [configurando, preferencias.extras.length]);

  useEffect(() => {
    if (!configurando) return;
    const alPulsarTecla = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setConfigurando(false);
    };
    window.addEventListener("keydown", alPulsarTecla);
    return () => window.removeEventListener("keydown", alPulsarTecla);
  }, [configurando]);

  const opciones: ReadonlyArray<{ value: Filtro; label: string }> = [
    { value: "todos", label: "Todos" },
    ...tiposVisibles.map((tipo) => ({ value: tipo.value, label: tipo.label })),
  ];

  const anadirNuevaEtiqueta = (): boolean => {
    const limpia = nuevaEtiqueta.trim();
    if (!limpia) return false;
    const creada = crearFiltro(limpia, nuevoColor);
    if (creada) {
      setNuevaEtiqueta("");
      setNuevoColor(siguienteColorFiltro({
        ...preferencias,
        extras: [...preferencias.extras, { value: creada, label: limpia, color: nuevoColor }],
        colores: { ...preferencias.colores, [creada]: nuevoColor },
        orden: [...preferencias.orden, creada],
      }));
      return true;
    }
    return false;
  };

  const guardarYCerrar = (): void => {
    if (nuevaEtiqueta.trim()) {
      anadirNuevaEtiqueta();
    }
    for (const def of definiciones) {
      normalizarEtiquetaVacia(def.value);
    }
    setConfigurando(false);
  };

  const usarSelectorMovil = opciones.length > 4;

  return (
    <div className={`tabs-wrap${usarSelectorMovil ? " has-mobile-select" : ""}`}>
      <div className="tabs" role="tablist" aria-label="Filtrar por tipo">
        {opciones.map((opcion) => (
          <button
            key={opcion.value}
            type="button"
            role="tab"
            aria-selected={value === opcion.value}
            className={value === opcion.value ? "on" : ""}
            onClick={() => onChange(opcion.value)}
            data-tip={
              opcion.value === "todos"
                ? "Mostrar todos los eventos, entregas y festivos"
                : `Filtrar el calendario para ver solo «${opcion.label}»`
            }
          >
            {opcion.label}
          </button>
        ))}
      </div>
      {usarSelectorMovil && (
        <select
          className="tabs-mobile-select"
          value={value}
          onChange={(e) => onChange(e.target.value as Filtro)}
          aria-label="Filtrar por tipo"
        >
          {opciones.map((opcion) => (
            <option key={opcion.value} value={opcion.value}>
              {opcion.label}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="tabs-config"
        onClick={() => setConfigurando((abierto) => !abierto)}
        aria-label="Personalizar filtros"
        aria-expanded={configurando}
        data-tip="Crear, ocultar, cambiar el color o reordenar tus etiquetas de filtro"
      >
        <Icon name="sliders" size={16} />
        <span>Personalizar</span>
      </button>
      {configurando && (
        <>
          <button
            type="button"
            className="tabs-editor-dismiss"
            onClick={guardarYCerrar}
            aria-label="Cerrar personalización"
          />
          <section className="tabs-editor" aria-label="Personalizar filtros">
            <header>
              <strong>Personaliza tus filtros</strong>
              <button type="button" onClick={() => setConfigurando(false)} aria-label="Cerrar">
                ×
              </button>
            </header>
            <p>Arrastra para ordenar; muestra, oculta, renombra y cambia el color de cada etiqueta.</p>
            <div className="tabs-editor-list">
              {definiciones.map((tipo) => {
                const textoInput = preferencias.etiquetas[tipo.value] ?? tipo.label;
                const ultimaVisible = tipo.visible && tiposVisibles.length <= 1;
                return (
                  <div
                    key={tipo.value}
                    className="tabs-editor-row"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-agenda-tag", tipo.value);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const origen = e.dataTransfer.getData("application/x-agenda-tag") as TipoTarea;
                      if (origen) moverFiltro(origen, tipo.value);
                    }}
                  >
                    <span className="tabs-drag-handle" aria-label={`Arrastrar ${tipo.label}`}>
                      ⠿
                    </span>
                    <input
                      type="checkbox"
                      checked={tipo.visible}
                      disabled={ultimaVisible}
                      title={ultimaVisible ? "Debe quedar al menos un filtro activo" : `Mostrar ${tipo.label}`}
                      onChange={() => alternarVisible(tipo.value)}
                      aria-label={`Mostrar ${tipo.baseLabel}`}
                    />
                    <input
                      value={textoInput}
                      placeholder={tipo.baseLabel}
                      onChange={(e) => cambiarEtiqueta(tipo.value, e.target.value)}
                      onBlur={() => normalizarEtiquetaVacia(tipo.value)}
                      aria-label={`Nombre para ${tipo.baseLabel}`}
                    />
                    <ColorSwatch
                      color={tipo.color}
                      onChange={(nuevo) => cambiarColor(tipo.value, nuevo)}
                      label={`Color para ${tipo.label}`}
                    />
                    {tipo.esExtra && (
                      <button
                        type="button"
                        className="tag-remove"
                        onClick={() => borrarFiltro(tipo.value)}
                        aria-label={`Borrar ${tipo.label}`}
                        title={`Eliminar filtro ${tipo.label}`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <form
              className="tabs-new"
              onSubmit={(e) => {
                e.preventDefault();
                anadirNuevaEtiqueta();
              }}
            >
              <input
                value={nuevaEtiqueta}
                onChange={(e) => setNuevaEtiqueta(e.target.value)}
                placeholder="Nueva etiqueta"
                aria-label="Nueva etiqueta"
              />
              <ColorSwatch
                color={nuevoColor}
                onChange={setNuevoColor}
                label="Color para nueva etiqueta"
              />
              <button type="submit">Añadir</button>
            </form>
            <div className="tabs-editor-footer">
              <button type="button" className="tabs-reset" onClick={restablecerFiltros}>
                Restablecer
              </button>
              <button type="button" className="tabs-save-btn" onClick={guardarYCerrar}>
                Guardar
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

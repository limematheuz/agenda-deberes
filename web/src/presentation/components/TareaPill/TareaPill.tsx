import type { Tarea } from "../../../domain/entities";
import { contieneEnlace } from "../../../domain/links";
import { describeDays, urgencyOf } from "../../../domain/urgency";
import { colorVar } from "../../colors";
import { Icon } from "../Icon/Icon";
import "./TareaPill.css";

interface Props {
  tarea: Tarea;
  color?: string;
  detalle?: string;
  etiquetaTipo?: string;
  onToggle: (t: Tarea) => void;
  compacto?: boolean;
  mostrarControl?: boolean;
}

/** Evento del calendario: barra pastel para tareas y cinta ámbar diferenciada para días festivos. */
export function TareaPill({ tarea: t, color, detalle, etiquetaTipo, onToggle, compacto = false, mostrarControl = false }: Props) {
  const esFestivo = t.tipo === "festivo";
  const u = urgencyOf(t);
  const tieneEnlace = !esFestivo && contieneEnlace(t.descripcion);
  const tituloBase = etiquetaTipo ? `[${etiquetaTipo}] ${t.titulo}` : t.titulo;
  const subtitulo = !compacto ? [etiquetaTipo, detalle].filter(Boolean).join(" · ") : detalle;

  if (esFestivo) {
    return (
      <div
        className={`pill is-holiday${compacto ? " compact" : ""}`}
        data-tip={t.descripcion ? `Festivo: ${t.titulo} — ${t.descripcion}` : `Día festivo: ${t.titulo}`}
      >
        <span className="holiday-emblem" aria-hidden="true">✦</span>
        {compacto ? (
          <span className="pill-inline">
            <strong>{t.titulo}</strong>
          </span>
        ) : (
          <span className="pill-text">
            <strong>{t.titulo}</strong>
            <small>Día no lectivo · Festivo</small>
          </span>
        )}
      </div>
    );
  }

  const resumenTip = `${tituloBase}${t.hora ? ` · ${t.hora.slice(0, 5)}` : ""} (${describeDays(t.fecha)})${
    t.hecha ? " · Completada" : ""
  }`;

  return (
    <div
      className={`pill${compacto ? " compact" : ""} u-${u}${t.hecha ? " done" : ""}`}
      style={colorVar(color)}
      data-tip={resumenTip}
    >
      {mostrarControl && (
        <input
          type="checkbox"
          checked={t.hecha}
          aria-label={`Hecho: ${t.titulo}`}
          data-tip={t.hecha ? "Desmarcar tarea" : "Marcar tarea como hecha"}
          onClick={(e) => e.stopPropagation()}
          onChange={() => onToggle(t)}
        />
      )}
      {compacto ? (
        <span className="pill-inline">
          {detalle && <span className="pill-hour">{detalle}</span>}
          <strong>{t.titulo}</strong>
        </span>
      ) : (
        <span className="pill-text">
          <strong>{t.titulo}</strong>
          {subtitulo && <small>{subtitulo}</small>}
        </span>
      )}
      {tieneEnlace && (
        <span className="pill-link-ind" data-tip="Esta tarea contiene enlaces adjuntos" aria-label="Contiene enlace">
          <Icon name="link" size={11} />
        </span>
      )}
      {u !== "ninguna" && !compacto && <i className="udot" data-tip={describeDays(t.fecha)} />}
    </div>
  );
}

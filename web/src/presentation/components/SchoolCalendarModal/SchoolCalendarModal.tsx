import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { ConfigCalendarioExterno } from "../../../domain/entities";
import { soportaCarpetaAutoSync } from "../../../infrastructure/ical/ical-sync.service";
import { Dialog } from "../Dialog/Dialog";
import { Icon } from "../Icon/Icon";
import "./SchoolCalendarModal.css";

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  config: ConfigCalendarioExterno;
  sincronizando: boolean;
  totalEventosEscolares: number;
  totalFestivosCargados: number;
  carpetaVinculada: string | null;
  permisoCarpetaConcedido?: boolean;
  ultimaLecturaCarpeta?: string | null;
  mensajeEstado: { texto: string; tipo: "info" | "exito" | "alerta" } | null;
  onGuardarYSincronizarUrl: (url: string, autoSyncMinutos: number) => Promise<void>;
  onCambiarIntervaloAutoSync?: (minutos: number) => void;
  onCambiarFiltroDamAsix: (excluir: boolean) => void;
  onImportarArchivo: (archivo: File) => Promise<void>;
  onCargarFestivosEscolares: () => Promise<void>;
  onVincularCarpeta: () => Promise<void>;
  onDesvincularCarpeta: () => Promise<void>;
  onReactivarPermisoCarpeta: () => Promise<void>;
  onIniciarDescargaNavegador?: () => void;
}

function urlConCursoCompleto(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.pathname.includes("export_execute.php")) {
      u.searchParams.set("preset_what", "all");
      u.searchParams.set("preset_time", "custom");
    }
    return u.toString();
  } catch {
    return null;
  }
}

export function SchoolCalendarModal({
  abierto,
  onCerrar,
  config,
  sincronizando,
  totalEventosEscolares,
  totalFestivosCargados,
  carpetaVinculada,
  permisoCarpetaConcedido = true,
  ultimaLecturaCarpeta = null,
  mensajeEstado,
  onGuardarYSincronizarUrl,
  onCambiarIntervaloAutoSync,
  onCambiarFiltroDamAsix,
  onImportarArchivo,
  onCargarFestivosEscolares,
  onVincularCarpeta,
  onDesvincularCarpeta,
  onReactivarPermisoCarpeta,
  onIniciarDescargaNavegador,
}: Props) {
  const [url, setUrl] = useState(config.url);
  const [intervalo, setIntervalo] = useState<number>(config.autoSyncMinutos || 2);
  const [arrastrando, setArrastrando] = useState(false);
  const inputArchivoRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (abierto) {
      setUrl(config.url);
      setIntervalo(config.autoSyncMinutos || 2);
    }
  }, [abierto, config.url, config.autoSyncMinutos]);

  const enlaceDescargaDirecta = urlConCursoCompleto(url);
  const soportaCarpeta = soportaCarpetaAutoSync();
  const excluirDamAsix = config.excluirDamAsix ?? true;

  const handleSubmitUrl = (e: FormEvent): void => {
    e.preventDefault();
    void onGuardarYSincronizarUrl(url.trim(), intervalo);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setArrastrando(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void onImportarArchivo(file);
  };

  return (
    <Dialog abierto={abierto} titulo="Sincronizar calendario (.ics)" onCerrar={onCerrar}>
      <div className="school-cal-modal">
        <div className="school-cal-summary">
          <div>
            <strong>
              {totalEventosEscolares} eventos sincronizados
              {totalFestivosCargados > 0 ? ` · ${totalFestivosCargados} festivos` : ""}
            </strong>
            <span>
              {config.ultimaSincronizacion
                ? `Última actualización: ${new Date(config.ultimaSincronizacion).toLocaleString("es-ES", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : "Conecta un enlace .ics o importa tu archivo de calendario"}
            </span>
          </div>
        </div>

        {mensajeEstado && (
          <div className={`school-cal-alert is-${mensajeEstado.tipo}`} role="status">
            {mensajeEstado.texto}
          </div>
        )}

        <label className="school-cal-filter-check">
          <input
            type="checkbox"
            checked={excluirDamAsix}
            onChange={(e) => onCambiarFiltroDamAsix(e.target.checked)}
          />
          <div>
            <strong>Ocultar entregas de otros ciclos (DAM y ASIX)</strong>
            <span>Mantiene tus asignaturas de DAW y módulos comunes (como IPO), descartando avisos exclusivos de DAM o ASIX.</span>
          </div>
        </label>

        <form className="school-cal-section" onSubmit={handleSubmitUrl}>
          <div className="school-cal-section-head">
            <h4>1. Enlace dinámico (.ics)</h4>
            <p>
              Guarda el enlace iCalendar de tu centro o plataforma para conservar descripciones íntegras, categorías y
              enlaces directos de cada evento.
            </p>
          </div>

          <input
            type="url"
            className="school-cal-input"
            placeholder="https://.../calendar/export_execute.php?userid=...&authtoken=..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="URL del calendario .ics"
          />

          <div className="school-cal-row">
            <label className="school-cal-interval">
              <span>Frecuencia automática</span>
              <select
                value={intervalo}
                onChange={(e) => {
                  const mins = Number(e.target.value);
                  setIntervalo(mins);
                  onCambiarIntervaloAutoSync?.(mins);
                }}
              >
                <option value={1}>Cada 1 min</option>
                <option value={2}>Cada 2 min (recomendado)</option>
                <option value={5}>Cada 5 min</option>
                <option value={15}>Cada 15 min</option>
              </select>
            </label>

            <button type="submit" className="primary school-cal-btn" disabled={sincronizando || !url.trim()}>
              <Icon name="calendar" size={15} />
              <span>{sincronizando ? "Sincronizando…" : "Guardar y sincronizar URL"}</span>
            </button>
          </div>

          {enlaceDescargaDirecta && (
            <div className="school-cal-direct-box">
              <a
                href={enlaceDescargaDirecta}
                target="_blank"
                rel="noopener noreferrer"
                className="school-cal-direct-link"
                onClick={() => onIniciarDescargaNavegador?.()}
              >
                <Icon name="calendar" size={14} />
                <span>
                  {carpetaVinculada
                    ? "Actualizar en 1 clic (descarga y auto-importa)"
                    : "Descargar .ics actualizado desde el navegador"}
                </span>
              </a>
              <small>
                {carpetaVinculada
                  ? `Al pulsar, tu navegador descarga el último .ics en «${carpetaVinculada}» y CalendarAppio lo importa automáticamente sin arrastrar archivos.`
                  : "Si el servidor del centro usa protección Cloudflare frente a nubes externas, este botón descarga el .ics directo desde tu sesión del navegador."}
              </small>
            </div>
          )}
        </form>

        {soportaCarpeta && (
          <section className="school-cal-section">
            <div className="school-cal-section-head">
              <h4>2. Auto-importación desde carpeta local</h4>
              <p>
                Vincula exactamente la carpeta donde tu navegador guarda las descargas (normalmente{" "}
                <code>Descargas</code> / <code>Downloads</code>): así cada `.ics` recién bajado se importa solo sin
                mover ni arrastrar archivos.
              </p>
            </div>

            {carpetaVinculada ? (
              <div className={`school-cal-folder-active${!permisoCarpetaConcedido ? " is-paused" : ""}`}>
                <div className="school-cal-folder-info">
                  <span className={`folder-dot${!permisoCarpetaConcedido ? " is-paused" : ""}`} />
                  <div>
                    <strong>Vigilando carpeta «{carpetaVinculada}»</strong>
                    <small>
                      {permisoCarpetaConcedido
                        ? `Se actualiza sola cada ${intervalo} min (y al instante si cambia el archivo)${
                            ultimaLecturaCarpeta
                              ? ` · Última revisión: ${new Date(ultimaLecturaCarpeta).toLocaleTimeString("es-ES", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  second: "2-digit",
                                })}`
                              : ""
                          }`
                        : "Tras reiniciar el navegador, pulsa «Activar» una vez para reanudar la lectura automática"}
                    </small>
                  </div>
                </div>
                <div className="school-cal-folder-actions">
                  {permisoCarpetaConcedido ? (
                    <select
                      className="school-cal-folder-interval"
                      aria-label="Frecuencia de sincronización de carpeta"
                      value={intervalo}
                      onChange={(e) => {
                        const mins = Number(e.target.value);
                        setIntervalo(mins);
                        onCambiarIntervaloAutoSync?.(mins);
                      }}
                    >
                      <option value={1}>Cada 1 min</option>
                      <option value={2}>Cada 2 min</option>
                      <option value={5}>Cada 5 min</option>
                      <option value={15}>Cada 15 min</option>
                    </select>
                  ) : (
                    <button
                      type="button"
                      className="primary school-cal-reactivate-btn"
                      onClick={() => void onReactivarPermisoCarpeta()}
                      disabled={sincronizando}
                    >
                      Activar auto-lectura
                    </button>
                  )}
                  <button type="button" className="secondary danger-text" onClick={() => void onDesvincularCarpeta()}>
                    Desvincular
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="secondary school-cal-folder-btn"
                onClick={() => void onVincularCarpeta()}
                disabled={sincronizando}
              >
                <Icon name="plus" size={15} />
                <span>Vincular carpeta de descargas</span>
              </button>
            )}
          </section>
        )}

        <section className="school-cal-section">
          <div className="school-cal-section-head">
            <h4>{soportaCarpeta ? "3." : "2."} Subir o arrastrar archivo .ics manualmente</h4>
            <p>
              Importa cualquier archivo `.ics` actualizando cambios sin duplicar eventos y conservando tus tareas
              completadas.
            </p>
          </div>

          <div
            className={`school-cal-dropzone${arrastrando ? " is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setArrastrando(true);
            }}
            onDragLeave={() => setArrastrando(false)}
            onDrop={handleDrop}
            onClick={() => inputArchivoRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputArchivoRef.current?.click();
              }
            }}
          >
            <input
              ref={inputArchivoRef}
              type="file"
              accept=".ics,text/calendar"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onImportarArchivo(f);
                e.target.value = "";
              }}
            />
            <Icon name="calendar" size={20} />
            <strong>{sincronizando ? "Importando eventos…" : "Haz clic o arrastra aquí un archivo .ics"}</strong>
            <span>Soporta descripciones completas, enlaces directos y categorías</span>
          </div>
        </section>

        <section className="school-cal-section">
          <div className="school-cal-section-head">
            <h4>{soportaCarpeta ? "4." : "3."} Festivos escolares y laborales (2026–2027)</h4>
            <p>
              Moodle/Sallenet solo incluye entregas de asignaturas en su `.ics` y no exporta los días festivos. Puedes
              añadir aquí el calendario oficial de festivos y vacaciones escolares de Barcelona / Catalunya.
            </p>
          </div>
          <button
            type="button"
            className="secondary school-cal-holidays-btn"
            onClick={() => void onCargarFestivosEscolares()}
            disabled={sincronizando}
          >
            <Icon name="calendar" size={15} />
            <span>
              {totalFestivosCargados > 0
                ? `Actualizar festivos Barcelona / Catalunya 2026–2027 (${totalFestivosCargados} activos)`
                : "Añadir festivos escolares Barcelona / Catalunya 2026–2027"}
            </span>
          </button>
        </section>
      </div>
    </Dialog>
  );
}

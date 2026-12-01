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
  onBorrarUrl?: () => void;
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
  onBorrarUrl,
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

  const enlaceDescargaDirecta = urlConCursoCompleto(config.url || url);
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
    <Dialog abierto={abierto} titulo="Actualizar calendario (.ics)" onCerrar={onCerrar}>
      <div className="school-cal-modal">
        {/* Resumen superior simple y tranquilizador */}
        <div
          className="school-cal-summary"
          data-tip="Tus tareas importadas ya están guardadas de forma privada en tu cuenta. Aunque borres el archivo .ics de tu ordenador o Google Drive, no perderás nada."
        >
          <div className="school-cal-summary-copy">
            <strong>
              {totalEventosEscolares} entregas guardadas en tu cuenta
              {totalFestivosCargados > 0 ? ` · ${totalFestivosCargados} festivos` : ""}
            </strong>
            <span>
              {config.ultimaSincronizacion
                ? `Última actualización: ${new Date(config.ultimaSincronizacion).toLocaleString("es-ES", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })} · Privado y protegido`
                : "Tus tareas quedan guardadas de forma privada en tu cuenta"}
            </span>
          </div>
          <span
            className="school-cal-privacy-pill"
            data-tip="Protegido con cifrado HTTPS y acceso exclusivo de tu usuario (RLS en Supabase): nadie más puede ver tus tareas ni tu enlace."
          >
            🔒 Privado
          </span>
        </div>

        {mensajeEstado && (
          <div className={`school-cal-alert is-${mensajeEstado.tipo}`} role="status">
            {mensajeEstado.texto}
          </div>
        )}

        {/* BLOQUE PRINCIPAL ÚNICO Y CLARO: traer tareas nuevas cuando un profe publica algo */}
        <section className="school-cal-section school-cal-primary-card">
          <div className="school-cal-section-head">
            <h4>¿Un profe ha subido una tarea nueva?</h4>
            <p>
              Un archivo <code>.ics</code> guardado en tu Mac o en Google Drive no cambia solo. Para traer tareas nuevas:
            </p>
          </div>

          {enlaceDescargaDirecta && (
            <a
              href={enlaceDescargaDirecta}
              target="_blank"
              rel="noopener noreferrer"
              className="school-cal-step1-btn"
              onClick={() => onIniciarDescargaNavegador?.()}
              data-tip="Descarga desde Sallenet un archivo .ics recién generado con todas las tareas nuevas que hayan puesto tus profesores hoy."
            >
              <span className="step-badge">Paso 1</span>
              <span>Descargar archivo actualizado de Sallenet</span>
            </a>
          )}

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
            data-tip="Haz clic para elegir tu archivo .ics (de Google Drive o de Descargas) o arrástralo aquí. No duplica tareas ni borra lo que ya marcaste como hecho."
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
            {enlaceDescargaDirecta && <span className="step-badge is-dark">Paso 2</span>}
            <Icon name="calendar" size={20} />
            <strong>
              {sincronizando
                ? "Actualizando tus tareas…"
                : "Sube o arrastra aquí el archivo .ics"}
            </strong>
            <span>Actualiza entregas nuevas sin duplicar nada y respeta tus tareas completadas</span>
          </div>
        </section>

        {/* Preferencias directas en 1 clic: filtro DAW + festivos */}
        <div className="school-cal-quick-prefs">
          <label
            className="school-cal-filter-check"
            data-tip="Si está marcado, oculta automáticamente las tareas que sean exclusivas de DAM o ASIX y deja solo las tuyas de DAW y asignaturas comunes."
          >
            <input
              type="checkbox"
              checked={excluirDamAsix}
              onChange={(e) => onCambiarFiltroDamAsix(e.target.checked)}
            />
            <div>
              <strong>Mostrar solo mi curso (ocultar DAM y ASIX)</strong>
              <span>Filtra entregas de otros grupos y conserva DAW + módulos comunes como IPO.</span>
            </div>
          </label>

          <button
            type="button"
            className="secondary school-cal-holidays-btn"
            onClick={() => void onCargarFestivosEscolares()}
            disabled={sincronizando}
            data-tip="Añade o actualiza los festivos oficiales y vacaciones escolares (Navidad, Semana Santa y festivos de Barcelona) con diseño diferenciado."
          >
            <Icon name="calendar" size={15} />
            <span>
              {totalFestivosCargados > 0
                ? `Festivos Barcelona 2026–2027 cargados (${totalFestivosCargados})`
                : "Añadir festivos de Barcelona 2026–2027"}
            </span>
          </button>
        </div>

        {/* Opciones avanzadas plegadas con <details> para no abrumar */}
        <details className="school-cal-advanced">
          <summary data-tip="Opcional: guarda o borra tu enlace de Sallenet, o elige una carpeta de tu ordenador para que se lea sola.">
            <span>Opciones opcionales (enlace guardado y carpeta automática)</span>
            <Icon name="chevron-down" size={15} />
          </summary>

          <div className="school-cal-advanced-body">
            <form className="school-cal-subblock" onSubmit={handleSubmitUrl}>
              <div className="school-cal-section-head">
                <h4>Enlace de tu calendario (.ics)</h4>
                <p>
                  Sirve para tener a mano el botón «Paso 1» de descarga rápida. Se guarda de forma privada solo en tu
                  cuenta y puedes quitarlo cuando quieras.
                </p>
              </div>

              <input
                type="url"
                className="school-cal-input"
                placeholder="Pega aquí el enlace «Obtén el URL del calendari» de Sallenet…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="Enlace del calendario .ics"
                data-tip="Enlace de exportación .ics de tu plataforma escolar. Solo da permiso de lectura al calendario, nunca a tu contraseña."
              />

              <div className="school-cal-row">
                <button
                  type="submit"
                  className="primary school-cal-btn"
                  disabled={sincronizando || !url.trim()}
                  data-tip="Guarda este enlace en tu cuenta privada e intenta sincronizar."
                >
                  <Icon name="calendar" size={15} />
                  <span>{sincronizando ? "Guardando…" : "Guardar enlace"}</span>
                </button>

                {config.url && onBorrarUrl && (
                  <button
                    type="button"
                    className="secondary danger-outline-btn"
                    onClick={() => {
                      setUrl("");
                      onBorrarUrl();
                    }}
                    data-tip="Borra el enlace guardado tanto de este dispositivo como de tu cuenta en Supabase (tus tareas ya importadas se mantienen)."
                  >
                    <Icon name="trash" size={14} />
                    <span>Quitar enlace guardado</span>
                  </button>
                )}
              </div>
            </form>

            {soportaCarpeta && (
              <div className="school-cal-subblock">
                <div className="school-cal-section-head">
                  <h4>Lectura automática de una carpeta (solo en este ordenador)</h4>
                  <p>
                    Opcional: si eliges la carpeta donde guardas el <code>.ics</code>, CalendarAppio la revisa sola sin
                    tener que arrastrar el archivo. Si borras el archivo de esa carpeta, tus tareas ya importadas{" "}
                    <strong>no se borran</strong>.
                  </p>
                </div>

                {carpetaVinculada ? (
                  <div className={`school-cal-folder-active${!permisoCarpetaConcedido ? " is-paused" : ""}`}>
                    <div className="school-cal-folder-info">
                      <span className={`folder-dot${!permisoCarpetaConcedido ? " is-paused" : ""}`} />
                      <div>
                        <strong>Carpeta conectada: «{carpetaVinculada}»</strong>
                        <small>
                          {permisoCarpetaConcedido
                            ? `Revisión automática cada ${intervalo} min${
                                ultimaLecturaCarpeta
                                  ? ` · Última lectura: ${new Date(ultimaLecturaCarpeta).toLocaleTimeString("es-ES", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}`
                                  : ""
                              }`
                            : "El navegador pausó el permiso al reiniciarse. Pulsa «Reanudar» si quieres que siga leyendo esta carpeta."}
                        </small>
                      </div>
                    </div>

                    <div className="school-cal-folder-actions">
                      {permisoCarpetaConcedido ? (
                        <select
                          className="school-cal-folder-interval"
                          aria-label="Cada cuánto revisar la carpeta"
                          value={intervalo}
                          data-tip="Elige cada cuántos minutos quieres que CalendarAppio compruebe si hay un archivo .ics más reciente en esa carpeta."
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
                          data-tip="Vuelve a dar permiso de lectura al navegador sobre la carpeta elegida."
                        >
                          Reanudar lectura
                        </button>
                      )}

                      <button
                        type="button"
                        className="secondary school-cal-change-folder-btn"
                        onClick={() => void onVincularCarpeta()}
                        disabled={sincronizando}
                        data-tip="Cambia a otra carpeta (por ejemplo Descargas o tu carpeta de Google Drive)."
                      >
                        Cambiar carpeta
                      </button>

                      <button
                        type="button"
                        className="secondary danger-text"
                        onClick={() => void onDesvincularCarpeta()}
                        data-tip="Deja de vigilar esta carpeta. Tus tareas ya guardadas en el calendario se conservan."
                      >
                        Desconectar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="secondary school-cal-folder-btn"
                    onClick={() => void onVincularCarpeta()}
                    disabled={sincronizando}
                    data-tip="Elige una carpeta de tu ordenador (como Descargas o una carpeta de Google Drive) para que CalendarAppio detecte archivos .ics nuevos sola."
                  >
                    <Icon name="plus" size={15} />
                    <span>Elegir carpeta automática (opcional)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </details>
      </div>
    </Dialog>
  );
}

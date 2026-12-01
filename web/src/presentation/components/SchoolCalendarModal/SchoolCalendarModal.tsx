import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { ConfigCalendarioExterno } from "../../../domain/entities";
import type { EstadoExtensionAutoSync } from "../../../infrastructure/ical/extension-bridge";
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
  extensionEstado?: EstadoExtensionAutoSync;
  onForzarSyncExtension?: () => void;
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
  extensionEstado,
  onForzarSyncExtension,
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
  const extConectada = Boolean(extensionEstado?.conectada);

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
    <Dialog abierto={abierto} titulo="Sincronización automática (.ics)" onCerrar={onCerrar}>
      <div className="school-cal-modal">
        {/* Resumen superior */}
        <div
          className="school-cal-summary"
          data-tip="Tus tareas importadas están guardadas en tu cuenta privada de Supabase. Aunque borres archivos locales, no pierdes nada."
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
            data-tip="Protegido con cifrado HTTPS y Row Level Security (RLS): solo tu usuario puede leer o modificar tus datos."
          >
            🔒 Privado
          </span>
        </div>

        {mensajeEstado && (
          <div className={`school-cal-alert is-${mensajeEstado.tipo}`} role="status">
            {mensajeEstado.texto}
          </div>
        )}

        {/* BLOQUE PRINCIPAL: Sincronización 100 % automática sin tocar nada */}
        {extConectada ? (
          <section className="school-cal-section school-cal-ext-active">
            <div className="school-cal-ext-row">
              <span className={`folder-dot${extensionEstado?.estado === "attention" ? " is-paused" : ""}`} />
              <div className="school-cal-ext-copy">
                <strong>
                  {extensionEstado?.estado === "attention"
                    ? "Extensión conectada · Requiere sesión en Sallenet"
                    : `100 % Automático activo (cada ${intervalo} min)`}
                </strong>
                <span>
                  {extensionEstado?.mensaje ||
                    "La extensión revisa Sallenet en segundo plano y actualiza tus tareas sola sin descargar archivos."}
                  {extensionEstado?.ultimaRevision &&
                    ` · Última revisión: ${new Date(extensionEstado.ultimaRevision).toLocaleTimeString("es-ES", {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}`}
                </span>
              </div>
            </div>

            <div className="school-cal-ext-controls">
              <select
                className="school-cal-folder-interval"
                value={intervalo}
                aria-label="Frecuencia automática"
                data-tip="Cada cuántos minutos la extensión comprobará automáticamente si tus profesores han subido tareas nuevas."
                onChange={(e) => {
                  const mins = Number(e.target.value);
                  setIntervalo(mins);
                  onCambiarIntervaloAutoSync?.(mins);
                }}
              >
                <option value={1}>Cada 1 minuto</option>
                <option value={2}>Cada 2 minutos</option>
                <option value={5}>Cada 5 minutos</option>
              </select>

              {extensionEstado?.estado === "attention" && (
                <a
                  href="https://gracia.sallenet.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary school-cal-change-folder-btn"
                  data-tip="Abre Sallenet una vez en este navegador para validar tu sesión; en cuanto cargue se sincronizará sola."
                >
                  Abrir Sallenet 1 vez
                </a>
              )}

              <button
                type="button"
                className="primary school-cal-btn"
                onClick={() => onForzarSyncExtension?.()}
                disabled={sincronizando}
                data-tip="Comprobar ahora mismo si hay tareas nuevas sin esperar al siguiente minuto."
              >
                <Icon name="calendar" size={14} />
                <span>{sincronizando ? "Revisando…" : "Comprobar ahora"}</span>
              </button>
            </div>
          </section>
        ) : (
          <section className="school-cal-section school-cal-primary-card">
            <div className="school-cal-section-head">
              <h4>Sincronización 100 % automática (sin tocar nada)</h4>
              <p>
                Instala una sola vez la mini-extensión de Chrome de CalendarAppio: revisará Sallenet sola cada{" "}
                <strong>1 o 2 minutos</strong> en segundo plano sin descargar archivos ni pulsar botones.
              </p>
            </div>

            <a
              href="/extension/calendarappio-extension.zip"
              download="calendarappio-extension.zip"
              className="school-cal-step1-btn"
              data-tip="Descarga la extensión oficial de CalendarAppio para que las tareas nuevas de tus profesores entren solas cada 1 o 2 minutos."
            >
              <span className="step-badge">Nuevo</span>
              <span>Descargar extensión Auto-Sync para Chrome (.zip)</span>
            </a>

            <ol className="school-cal-install-steps">
              <li>Descomprime el archivo <code>calendarappio-extension.zip</code>.</li>
              <li>En Chrome abre <code>chrome://extensions</code> y activa arriba a la derecha <strong>Modo de desarrollador</strong>.</li>
              <li>Pulsa <strong>Cargar descomprimida</strong> y elige esa carpeta. ¡Listo! Se conectará sola al instante.</li>
            </ol>
          </section>
        )}

        {/* Preferencias directas en 1 clic: filtro DAW + festivos */}
        <div className="school-cal-quick-prefs">
          <label
            className="school-cal-filter-check"
            data-tip="Oculta automáticamente las tareas que sean exclusivas de DAM o ASIX y muestra solo DAW y asignaturas comunes."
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
            data-tip="Añade o actualiza los festivos oficiales y vacaciones escolares de Barcelona 2026–2027."
          >
            <Icon name="calendar" size={15} />
            <span>
              {totalFestivosCargados > 0
                ? `Festivos Barcelona 2026–2027 cargados (${totalFestivosCargados})`
                : "Añadir festivos de Barcelona 2026–2027"}
            </span>
          </button>
        </div>

        {/* Alternativa manual u opciones de enlace / carpeta plegadas para no molestar */}
        <details className="school-cal-advanced">
          <summary data-tip="Subir un archivo .ics a mano, cambiar tu enlace de Sallenet o elegir una carpeta local.">
            <span>Importación manual y ajustes del enlace (.ics)</span>
            <Icon name="chevron-down" size={15} />
          </summary>

          <div className="school-cal-advanced-body">
            <div className="school-cal-subblock">
              <div className="school-cal-section-head">
                <h4>Subir archivo .ics manualmente (sin extensión)</h4>
                <p>Si estás en otro dispositivo sin la extensión, puedes bajar el archivo y soltarlo aquí:</p>
              </div>

              {enlaceDescargaDirecta && (
                <a
                  href={enlaceDescargaDirecta}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary school-cal-folder-btn"
                  onClick={() => onIniciarDescargaNavegador?.()}
                  data-tip="Descarga manualmente el archivo .ics más reciente desde Sallenet."
                >
                  <Icon name="calendar" size={15} />
                  <span>Descargar archivo .ics desde Sallenet</span>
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
                data-tip="Haz clic o arrastra un archivo .ics para importar tareas manualmente."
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
                <Icon name="calendar" size={19} />
                <strong>{sincronizando ? "Actualizando tareas…" : "Sube o arrastra aquí un archivo .ics"}</strong>
                <span>No duplica tareas ni borra las ya completadas</span>
              </div>
            </div>

            <form className="school-cal-subblock" onSubmit={handleSubmitUrl}>
              <div className="school-cal-section-head">
                <h4>Enlace de tu calendario (.ics)</h4>
                <p>
                  La extensión usa este enlace automáticamente cada {intervalo} min. Está protegido en tu cuenta privada.
                </p>
              </div>

              <input
                type="url"
                className="school-cal-input"
                placeholder="Pega aquí el enlace «Obtén el URL del calendari» de Sallenet…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="Enlace del calendario .ics"
                data-tip="Enlace de exportación .ics de Sallenet."
              />

              <div className="school-cal-row">
                <button
                  type="submit"
                  className="primary school-cal-btn"
                  disabled={sincronizando || !url.trim()}
                  data-tip="Guarda este enlace y lo envía automáticamente a la extensión."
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
                    data-tip="Elimina el enlace guardado de tu cuenta en Supabase."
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
                  <h4>Carpeta local vigilada (opcional sin extensión)</h4>
                  <p>Si descargas archivos `.ics` en una carpeta local, CalendarAppio puede revisarla sola.</p>
                </div>

                {carpetaVinculada ? (
                  <div className={`school-cal-folder-active${!permisoCarpetaConcedido ? " is-paused" : ""}`}>
                    <div className="school-cal-folder-info">
                      <span className={`folder-dot${!permisoCarpetaConcedido ? " is-paused" : ""}`} />
                      <div>
                        <strong>Carpeta conectada: «{carpetaVinculada}»</strong>
                        <small>
                          {permisoCarpetaConcedido
                            ? `Revisión cada ${intervalo} min${
                                ultimaLecturaCarpeta
                                  ? ` · Última lectura: ${new Date(ultimaLecturaCarpeta).toLocaleTimeString("es-ES", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}`
                                  : ""
                              }`
                            : "Pulsa «Reanudar» tras abrir el navegador para reactivar la carpeta."}
                        </small>
                      </div>
                    </div>

                    <div className="school-cal-folder-actions">
                      {!permisoCarpetaConcedido && (
                        <button
                          type="button"
                          className="primary school-cal-reactivate-btn"
                          onClick={() => void onReactivarPermisoCarpeta()}
                          disabled={sincronizando}
                        >
                          Reanudar lectura
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary school-cal-change-folder-btn"
                        onClick={() => void onVincularCarpeta()}
                        disabled={sincronizando}
                      >
                        Cambiar carpeta
                      </button>
                      <button
                        type="button"
                        className="secondary danger-text"
                        onClick={() => void onDesvincularCarpeta()}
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
                  >
                    <Icon name="plus" size={15} />
                    <span>Elegir carpeta local (opcional)</span>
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

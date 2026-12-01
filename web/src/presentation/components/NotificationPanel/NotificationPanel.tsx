import { useEffect, useState, type CSSProperties } from "react";
import { todayISO } from "../../../domain/dates";
import type { Asignatura, DefinicionFiltro, Recordatorio, Tarea, TipoTarea } from "../../../domain/entities";
import type { EstadoPush } from "../../../domain/ports";
import { describeDays, isUrgent, urgencyOf } from "../../../domain/urgency";
import { Icon } from "../Icon/Icon";
import "./NotificationPanel.css";
import "./NotificationPanel.badge.css";

export function NotificationPanel({
  tareas,
  recordatorios = [],
  asignaturas = [],
  mapaTipos,
  estado,
  onActivate,
  onTest,
  onSelect,
  onToggleTarea,
  onToggleRecordatorio,
  onSelectRecordatorio,
}: {
  tareas: readonly Tarea[];
  recordatorios?: readonly Recordatorio[];
  asignaturas?: readonly Asignatura[];
  mapaTipos?: ReadonlyMap<TipoTarea, DefinicionFiltro>;
  estado: EstadoPush;
  onActivate: () => void;
  onTest?: () => void;
  onSelect: (t: Tarea) => void;
  onToggleTarea?: (t: Tarea) => void;
  onToggleRecordatorio?: (id: string) => void;
  onSelectRecordatorio?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"ahora" | "proximas" | "planificadas">("ahora");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const hoy = todayISO();
  const mapaAsig = new Map(asignaturas.map((a) => [a.id, a] as const));

  // Excluir siempre tareas completadas (`t.hecha === true`) y días festivos del centro de avisos pendientes
  const tareasPendientes = tareas.filter((t) => !t.hecha && t.tipo !== "festivo");
  const recordatoriosConFecha = recordatorios.filter((r) => !r.hecho && r.fechaAviso !== null);
  const recAhora = recordatoriosConFecha.filter((r) => r.fechaAviso! <= hoy);
  const recProximas = recordatoriosConFecha.filter((r) => r.fechaAviso! > hoy);

  const groups = {
    ahora: tareasPendientes.filter((t) => isUrgent(t)),
    proximas: tareasPendientes.filter((t) => urgencyOf(t) === "media"),
    planificadas: tareasPendientes.filter((t) => urgencyOf(t) === "baja"),
  };

  const totalAhora = groups.ahora.length + recAhora.length;
  const totalSemana = groups.proximas.length + recProximas.length;
  const badgeTotal = totalAhora > 0 ? totalAhora : totalSemana;
  const avisosSinActivar = estado === "inactivo" || estado === "bloqueado";

  const labels = {
    ahora: { label: "Prioridad", count: totalAhora },
    proximas: { label: "Semana", count: totalSemana },
    planificadas: { label: "Más adelante", count: groups.planificadas.length },
  };

  const recsEnTab = tab === "ahora" ? recAhora : tab === "proximas" ? recProximas : [];
  const tareasEnTab = groups[tab];
  const vacio = tareasEnTab.length === 0 && recsEnTab.length === 0;

  const subtituloResumen =
    totalAhora > 0
      ? `${totalAhora} urgente${totalAhora === 1 ? "" : "s"} · ${totalSemana} esta semana`
      : totalSemana > 0
        ? `${totalSemana} prevista${totalSemana === 1 ? "" : "s"} esta semana`
        : "Todo al día por ahora";

  return (
    <div className="notifications">
      <button
        type="button"
        className={`notifications-trigger${open ? " is-open" : ""}${avisosSinActivar ? " needs-setup" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-label="Abrir centro de avisos"
        aria-expanded={open}
        data-tip-pos="bottom"
        data-tip="Ver entregas próximas, recordatorios y configurar notificaciones"
      >
        <Icon name="bell" size={18} />
        {badgeTotal > 0 ? (
          <i className={totalAhora > 0 ? "is-urgent" : "is-week"}>{badgeTotal > 99 ? "99+" : badgeTotal}</i>
        ) : (
          avisosSinActivar && <span className="notifications-setup-dot" aria-hidden="true" />
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            className="notifications-dismiss"
            onClick={() => setOpen(false)}
            aria-label="Cerrar centro de avisos"
          />
          <section className="notifications-panel" aria-label="Centro de avisos">
            <header className="notifications-head">
              <div className="notifications-head-titles">
                <strong>Centro de avisos</strong>
                <span>{subtituloResumen}</span>
              </div>
              {estado === "activo" && onTest && (
                <button
                  type="button"
                  className="notifications-status-btn is-active"
                  onClick={onTest}
                  data-tip="Enviar ahora mismo un aviso de prueba a este dispositivo"
                >
                  <span className="status-led" aria-hidden="true" />
                  <span>Probar</span>
                </button>
              )}
            </header>

            {estado !== "activo" && estado !== "no-soportado" && (
              <div className={`notifications-enable-card${estado === "bloqueado" ? " is-blocked" : ""}`}>
                <div className="notifications-enable-icon" aria-hidden="true">
                  <Icon name="bell" size={16} />
                </div>
                <div className="notifications-enable-copy">
                  <strong>
                    {estado === "bloqueado" ? "Permiso de avisos bloqueado" : "Activa los avisos en este dispositivo"}
                  </strong>
                  <span>
                    {estado === "bloqueado"
                      ? "Habilítalo en el icono de la barra de direcciones o en Ajustes del Sistema."
                      : "Avisos individuales 1 semana antes, 3 días antes, 24 h antes, 30 min antes y a la hora."}
                  </span>
                </div>
                <button type="button" className="notifications-enable-cta" onClick={onActivate}>
                  {estado === "bloqueado" ? "Reintentar" : "Activar"}
                </button>
              </div>
            )}

            <div className="notification-tabs" role="tablist" aria-label="Filtrar avisos por cercanía">
              {(Object.keys(labels) as Array<keyof typeof labels>).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  className={tab === key ? "on" : ""}
                  onClick={() => setTab(key)}
                >
                  <span>{labels[key].label}</span>
                  <small>{labels[key].count}</small>
                </button>
              ))}
            </div>

            <ul className="notifications-list">
              {recsEnTab.map((r) => {
                const horaTxt = r.horaAviso ? ` · ${r.horaAviso.slice(0, 5)}` : "";
                return (
                  <li key={`rec-${r.id}`} className="notification-row">
                    {onToggleRecordatorio && (
                      <button
                        type="button"
                        className="notification-done-btn"
                        data-tip="Marcar recordatorio como completado"
                        aria-label={`Completar ${r.titulo}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleRecordatorio(r.id);
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="notification-item is-reminder"
                      onClick={() => {
                        if (onSelectRecordatorio) onSelectRecordatorio();
                        setOpen(false);
                      }}
                    >
                      <span className="notification-accent" style={{ "--item-c": "#ec4899" } as CSSProperties} />
                      <div className="notification-item-body">
                        <div className="notification-item-top">
                          <b>{r.titulo}</b>
                          <span className="notification-when">
                            {r.fechaAviso ? `${describeDays(r.fechaAviso)}${horaTxt}` : "Recordatorio"}
                          </span>
                        </div>
                        <div className="notification-item-meta">
                          <span className="notification-tag is-reminder-tag">Recordatorio</span>
                        </div>
                      </div>
                      <span className="notification-chevron" aria-hidden="true">
                        <Icon name="chevron-right" size={14} />
                      </span>
                    </button>
                  </li>
                );
              })}

              {tareasEnTab.slice(0, 10).map((t) => {
                const asig = t.asignaturaId ? mapaAsig.get(t.asignaturaId) : undefined;
                const infoTipo = mapaTipos?.get(t.tipo);
                const etiquetaTipo = infoTipo?.label ?? t.tipo;
                const colorItem = asig?.color ?? infoTipo?.color ?? "#0a84ff";
                const urg = urgencyOf(t);
                const esUrgente = urg === "vencida" || urg === "hoy" || urg === "critica";
                const horaTxt = t.hora ? ` · ${t.hora.slice(0, 5)}` : "";

                return (
                  <li key={t.id} className="notification-row">
                    {onToggleTarea && (
                      <button
                        type="button"
                        className="notification-done-btn"
                        data-tip="Marcar como hecha (desaparecerá de los avisos pendientes)"
                        aria-label={`Completar ${t.titulo}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleTarea(t);
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="notification-item"
                      onClick={() => {
                        onSelect(t);
                        setOpen(false);
                      }}
                    >
                      <span className="notification-accent" style={{ "--item-c": colorItem } as CSSProperties} />
                      <div className="notification-item-body">
                        <div className="notification-item-top">
                          <b>{t.titulo}</b>
                          <span className={`notification-when${esUrgente ? " is-urgent" : ""}`}>
                            {describeDays(t.fecha)}
                            {horaTxt}
                          </span>
                        </div>
                        <div className="notification-item-meta">
                          {asig && (
                            <span className="notification-subject">
                              <i style={{ background: asig.color }} />
                              {asig.nombre}
                            </span>
                          )}
                          <span className="notification-tag">{etiquetaTipo}</span>
                        </div>
                      </div>
                      <span className="notification-chevron" aria-hidden="true">
                        <Icon name="chevron-right" size={14} />
                      </span>
                    </button>
                  </li>
                );
              })}

              {vacio && (
                <li className="notifications-empty">
                  <div className="notifications-empty-icon" aria-hidden="true">
                    <Icon name="bell" size={18} />
                  </div>
                  <strong>Sin avisos pendientes</strong>
                  <span>
                    {tab === "ahora"
                      ? "No tienes entregas ni recordatorios urgentes sin completar."
                      : tab === "proximas"
                        ? "No hay entregas pendientes para el resto de la semana."
                        : "No hay tareas pendientes planificadas más adelante."}
                  </span>
                </li>
              )}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

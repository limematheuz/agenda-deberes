import { daysUntil, todayISO } from "../../domain/dates";
import type { Recordatorio, Tarea } from "../../domain/entities";

const NOTIFIED_STORAGE_KEY = "agenda-progressive-notified-v3";
const MAX_STORED_KEYS = 500;

function leerClavesNotificadas(): Set<string> {
  try {
    const raw = localStorage.getItem(NOTIFIED_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function guardarClavesNotificadas(set: Set<string>): void {
  try {
    const lista = [...set].slice(-MAX_STORED_KEYS);
    localStorage.setItem(NOTIFIED_STORAGE_KEY, JSON.stringify(lista));
  } catch {
    /* ignore */
  }
}

/**
 * Muestra una notificación nativa en el sistema operativo (macOS, Android, iOS PWA, Windows).
 */
export async function mostrarNotificacionDispositivo(
  titulo: string,
  cuerpo: string,
  tag = `calendarappio-${Date.now()}`,
): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  const base = window.location.origin;
  const iconUrl = `${base}/notification-icon.png?v=5`;
  const badgeUrl = `${base}/badge-96.png?v=5`;

  try {
    const n = new Notification(titulo, {
      body: cuerpo,
      icon: iconUrl,
      tag,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    // Continuar con ServiceWorkerRegistration.showNotification (Android / iOS PWA)
  }

  try {
    if ("serviceWorker" in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
      ]);
      if (reg && "showNotification" in reg) {
        await reg.showNotification(titulo, {
          body: cuerpo,
          icon: iconUrl,
          badge: badgeUrl,
          tag,
          data: { url: "/" },
        });
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

function minutosAhora(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function parseHoraMinutos(hora: string | null): number | null {
  if (!hora) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hora);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function enVentanaManana(ahoraMin: number): boolean {
  return ahoraMin >= 9 * 60 && ahoraMin <= 9 * 60 + 15; // 09:00 - 09:15 local
}

function esHoraDiurnaRazonable(hMin: number | null): boolean {
  return hMin !== null && hMin >= 8 * 60 && hMin <= 21 * 60 + 30;
}

/**
 * Evalúa tareas y recordatorios de forma progresiva e individual (por evento, nunca general):
 * - 1 semana antes (7 días)
 * - 3 días antes
 * - 24 h antes
 * - 30 min antes
 * - A la hora exacta (o a las 09:00 para eventos sin hora)
 */
export async function evaluarYNotificarPendientes(
  tareas: readonly Tarea[],
  recordatorios: readonly Recordatorio[],
): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  const hoy = todayISO();
  const notificados = leerClavesNotificadas();
  let huboNuevas = false;
  const ahoraMin = minutosAhora();

  const emitirUnaVez = async (clave: string, titulo: string, cuerpo: string, tag: string): Promise<void> => {
    if (notificados.has(clave)) return;
    notificados.add(clave);
    huboNuevas = true;
    await mostrarNotificacionDispositivo(titulo, cuerpo, tag);
  };

  for (const t of tareas) {
    if (t.hecha) continue;
    const dias = daysUntil(t.fecha);

    if (t.tipo === "festivo") {
      if (dias === 1 && enVentanaManana(ahoraMin)) {
        await emitirUnaVez(
          `festivo-1d:${t.id}:${t.fecha}`,
          `🎉 Mañana es festivo · ${t.titulo}`,
          "Día no lectivo en tu calendario",
          `festivo-1d-${t.id}`,
        );
      }
      continue;
    }

    if (dias < -1 || dias > 8) continue;

    const hMin = parseHoraMinutos(t.hora);
    const hora5 = t.hora ? t.hora.slice(0, 5) : null;

    if (dias === 7 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      await emitirUnaVez(
        `prog-7d:${t.id}:${t.fecha}:${hora5 ?? "allday"}`,
        `📅 En 1 semana · ${t.titulo}`,
        hora5 ? `Previsto para el ${t.fecha} a las ${hora5}` : `Previsto para el ${t.fecha}`,
        `tarea-7d-${t.id}`,
      );
      continue;
    }

    if (dias === 3 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      await emitirUnaVez(
        `prog-3d:${t.id}:${t.fecha}:${hora5 ?? "allday"}`,
        `📅 En 3 días · ${t.titulo}`,
        hora5 ? `Previsto para el ${t.fecha} a las ${hora5}` : `Previsto para el ${t.fecha}`,
        `tarea-3d-${t.id}`,
      );
      continue;
    }

    if (hMin !== null && hora5) {
      const restantes = dias * 1440 + (hMin - ahoraMin);

      if (restantes >= 1436 && restantes <= 1444) {
        await emitirUnaVez(
          `prog-24h:${t.id}:${t.fecha}:${hora5}`,
          `📅 Mañana a las ${hora5} · ${t.titulo}`,
          "Falta 1 día para este evento",
          `tarea-24h-${t.id}`,
        );
      } else if (restantes >= 26 && restantes <= 33) {
        await emitirUnaVez(
          `prog-30m:${t.id}:${t.fecha}:${hora5}`,
          `⏰ En ${restantes} min · ${t.titulo}`,
          `Programado a las ${hora5}`,
          `tarea-30m-${t.id}`,
        );
      } else if (restantes >= -4 && restantes <= 3) {
        await emitirUnaVez(
          `prog-0m:${t.id}:${t.fecha}:${hora5}`,
          `🔔 Ahora (${hora5}) · ${t.titulo}`,
          "Es la hora programada",
          `tarea-0m-${t.id}`,
        );
      }
      continue;
    }

    if (enVentanaManana(ahoraMin)) {
      if (dias === 1) {
        await emitirUnaVez(
          `prog-allday-1d:${t.id}:${t.fecha}`,
          `📅 Mañana · ${t.titulo}`,
          "Previsto para mañana",
          `tarea-1d-${t.id}`,
        );
      } else if (dias === 0) {
        await emitirUnaVez(
          `prog-allday-0d:${t.id}:${t.fecha}`,
          `📌 Hoy · ${t.titulo}`,
          "Previsto para hoy",
          `tarea-0d-${t.id}`,
        );
      }
    }
  }

  for (const r of recordatorios) {
    if (r.hecho || !r.fechaAviso) continue;
    const dias = daysUntil(r.fechaAviso);
    if (dias < -1 || dias > 8) continue;

    const hMin = parseHoraMinutos(r.horaAviso);
    const hora5 = r.horaAviso ? r.horaAviso.slice(0, 5) : null;

    if (dias === 7 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      await emitirUnaVez(
        `rec-7d:${r.id}:${r.fechaAviso}:${hora5 ?? "allday"}`,
        `🔔 En 1 semana · ${r.titulo}`,
        hora5 ? `Recordatorio el ${r.fechaAviso} a las ${hora5}` : `Recordatorio el ${r.fechaAviso}`,
        `rec-7d-${r.id}`,
      );
      continue;
    }

    if (dias === 3 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      await emitirUnaVez(
        `rec-3d:${r.id}:${r.fechaAviso}:${hora5 ?? "allday"}`,
        `🔔 En 3 días · ${r.titulo}`,
        hora5 ? `Recordatorio el ${r.fechaAviso} a las ${hora5}` : `Recordatorio el ${r.fechaAviso}`,
        `rec-3d-${r.id}`,
      );
      continue;
    }

    if (hMin !== null && hora5) {
      const restantes = dias * 1440 + (hMin - ahoraMin);

      if (restantes >= 1436 && restantes <= 1444) {
        await emitirUnaVez(
          `rec-24h:${r.id}:${r.fechaAviso}:${hora5}`,
          `🔔 Mañana a las ${hora5} · ${r.titulo}`,
          "Falta 1 día para este recordatorio",
          `rec-24h-${r.id}`,
        );
      } else if (restantes >= 26 && restantes <= 33) {
        await emitirUnaVez(
          `rec-30m:${r.id}:${r.fechaAviso}:${hora5}`,
          `⏰ En ${restantes} min · ${r.titulo}`,
          `Recordatorio a las ${hora5}`,
          `rec-30m-${r.id}`,
        );
      } else if (restantes >= -4 && restantes <= 3) {
        await emitirUnaVez(
          `rec-0m:${r.id}:${r.fechaAviso}:${hora5}`,
          `🔔 ${r.titulo}`,
          `Recordatorio programado (${hora5})`,
          `rec-0m-${r.id}`,
        );
      }
      continue;
    }

    if (enVentanaManana(ahoraMin)) {
      if (dias === 1) {
        await emitirUnaVez(
          `rec-1d:${r.id}:${r.fechaAviso}`,
          `🔔 Mañana · ${r.titulo}`,
          "Recordatorio previsto para mañana",
          `rec-1d-${r.id}`,
        );
      } else if (dias === 0 && r.fechaAviso === hoy) {
        await emitirUnaVez(
          `rec-allday:${r.id}:${r.fechaAviso}`,
          `🔔 ${r.titulo}`,
          "Recordatorio para hoy",
          `rec-0d-${r.id}`,
        );
      }
    }
  }

  if (huboNuevas) {
    guardarClavesNotificadas(notificados);
  }
  return huboNuevas;
}

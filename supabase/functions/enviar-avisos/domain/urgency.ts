// Reglas puras de avisos progresivos estilo Google Calendar / Notion / Calendly:
// CADA evento genera su propia notificación individual (nunca resúmenes generales en bloque)
// a medida que se acerca su fecha/hora:
// - 1 semana antes (7 días antes)
// - 3 días antes
// - 24 horas antes (o el día anterior a las 09:00 si no tiene hora)
// - 30 min antes (eventos con hora)
// - A la hora exacta (o a las 09:00 del mismo día si no tiene hora)
import { diasHasta, parseHoraMinutos } from "./tiempo.ts";
import type { Candidata, CandidatoRecordatorio, RecordatorioPendiente, Tarea } from "./types.ts";

const VENTANA_MANANA_INICIO = 9 * 60; // 09:00 Europe/Madrid
const VENTANA_MANANA_FIN = 9 * 60 + 15; // 09:15 Europe/Madrid

function enVentanaManana(ahoraMin: number): boolean {
  return ahoraMin >= VENTANA_MANANA_INICIO && ahoraMin <= VENTANA_MANANA_FIN;
}

function esHoraDiurnaRazonable(hMin: number | null): boolean {
  return hMin !== null && hMin >= 8 * 60 && hMin <= 21 * 60 + 30;
}

/** Tareas cuyo hito individual progresivo corresponde al instante actual. */
export function candidatasProgresivas(
  tareas: readonly Tarea[],
  hoy: string,
  ahoraMin: number,
): Candidata[] {
  const resultado: Candidata[] = [];

  for (const tarea of tareas) {
    // Los festivos solo informan la víspera a las 09:00, sin alertas de entrega
    if (tarea.tipo === "festivo") {
      const diasFestivo = diasHasta(hoy, tarea.fecha);
      if (diasFestivo === 1 && enVentanaManana(ahoraMin)) {
        resultado.push({
          tarea,
          clave: `festivo-1d:${tarea.fecha}`,
          mensaje: {
            title: `🎉 Mañana es festivo · ${tarea.titulo}`,
            body: "Día no lectivo en tu calendario",
            tag: `festivo-1d-${tarea.id}`,
            url: "/",
          },
        });
      }
      continue;
    }

    const dias = diasHasta(hoy, tarea.fecha);
    if (dias < -1 || dias > 8) continue;

    const hMin = parseHoraMinutos(tarea.hora);
    const hora5 = tarea.hora ? tarea.hora.slice(0, 5) : null;

    // 1. Avisos anticipados individuales: 1 semana antes (7 días) y 3 días antes.
    // Si la hora es nocturna (p. ej. 23:59 de Moodle) o no tiene hora, avisa a las 09:00 de la mañana.
    if (dias === 7) {
      const toca7d = esHoraDiurnaRazonable(hMin)
        ? Math.abs(hMin! - ahoraMin) <= 4
        : enVentanaManana(ahoraMin);
      if (toca7d) {
        resultado.push({
          tarea,
          clave: `prog-7d:${tarea.fecha}:${hora5 ?? "allday"}`,
          mensaje: {
            title: `📅 En 1 semana · ${tarea.titulo}`,
            body: hora5 ? `Previsto para el ${tarea.fecha} a las ${hora5}` : `Previsto para el ${tarea.fecha}`,
            tag: `tarea-7d-${tarea.id}`,
            url: "/",
          },
        });
        continue;
      }
    }

    if (dias === 3) {
      const toca3d = esHoraDiurnaRazonable(hMin)
        ? Math.abs(hMin! - ahoraMin) <= 4
        : enVentanaManana(ahoraMin);
      if (toca3d) {
        resultado.push({
          tarea,
          clave: `prog-3d:${tarea.fecha}:${hora5 ?? "allday"}`,
          mensaje: {
            title: `📅 En 3 días · ${tarea.titulo}`,
            body: hora5 ? `Previsto para el ${tarea.fecha} a las ${hora5}` : `Previsto para el ${tarea.fecha}`,
            tag: `tarea-3d-${tarea.id}`,
            url: "/",
          },
        });
        continue;
      }
    }

    // 2. Tarea con hora exacta: 24 h antes, 30 min antes y a la hora exacta
    if (hMin !== null && hora5) {
      const restantes = dias * 1440 + (hMin - ahoraMin);

      if (restantes >= 1436 && restantes <= 1444) {
        resultado.push({
          tarea,
          clave: `prog-24h:${tarea.fecha}:${hora5}`,
          mensaje: {
            title: `📅 Mañana a las ${hora5} · ${tarea.titulo}`,
            body: "Falta 1 día para este evento",
            tag: `tarea-24h-${tarea.id}`,
            url: "/",
          },
        });
      } else if (restantes >= 26 && restantes <= 33) {
        resultado.push({
          tarea,
          clave: `prog-30m:${tarea.fecha}:${hora5}`,
          mensaje: {
            title: `⏰ En ${restantes} min · ${tarea.titulo}`,
            body: `Programado a las ${hora5}`,
            tag: `tarea-30m-${tarea.id}`,
            url: "/",
          },
        });
      } else if (restantes >= -4 && restantes <= 3) {
        resultado.push({
          tarea,
          clave: `prog-0m:${tarea.fecha}:${hora5}`,
          mensaje: {
            title: `🔔 Ahora (${hora5}) · ${tarea.titulo}`,
            body: "Es la hora programada",
            tag: `tarea-0m-${tarea.id}`,
            url: "/",
          },
        });
      }
      continue;
    }

    // 3. Tarea de todo el día (sin hora): día anterior a las 09:00 y mismo día a las 09:00
    if (!enVentanaManana(ahoraMin)) continue;

    if (dias === 1) {
      resultado.push({
        tarea,
        clave: `prog-allday-1d:${tarea.fecha}`,
        mensaje: {
          title: `📅 Mañana · ${tarea.titulo}`,
          body: "Previsto para mañana",
          tag: `tarea-1d-${tarea.id}`,
          url: "/",
        },
      });
    } else if (dias === 0) {
      resultado.push({
        tarea,
        clave: `prog-allday-0d:${tarea.fecha}`,
        mensaje: {
          title: `📌 Hoy · ${tarea.titulo}`,
          body: "Previsto para hoy",
          tag: `tarea-0d-${tarea.id}`,
          url: "/",
        },
      });
    }
  }

  return resultado;
}

/** Recordatorios cuyo hito progresivo individual corresponde al instante actual. */
export function candidatosRecordatoriosProgresivos(
  recordatorios: readonly RecordatorioPendiente[],
  hoy: string,
  ahoraMin: number,
): CandidatoRecordatorio[] {
  const resultado: CandidatoRecordatorio[] = [];

  for (const r of recordatorios) {
    if (!r.fechaAviso) continue;
    const dias = diasHasta(hoy, r.fechaAviso);
    if (dias < -1 || dias > 8) continue;

    const hMin = parseHoraMinutos(r.horaAviso);
    const hora5 = r.horaAviso ? r.horaAviso.slice(0, 5) : null;

    if (dias === 7 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      resultado.push({
        recordatorio: r,
        clave: `rec-7d:${r.fechaAviso}:${hora5 ?? "allday"}`,
        mensaje: {
          title: `🔔 En 1 semana · ${r.titulo}`,
          body: hora5 ? `Recordatorio el ${r.fechaAviso} a las ${hora5}` : `Recordatorio el ${r.fechaAviso}`,
          tag: `rec-7d-${r.id}`,
          url: "/",
        },
      });
      continue;
    }

    if (dias === 3 && (esHoraDiurnaRazonable(hMin) ? Math.abs(hMin! - ahoraMin) <= 4 : enVentanaManana(ahoraMin))) {
      resultado.push({
        recordatorio: r,
        clave: `rec-3d:${r.fechaAviso}:${hora5 ?? "allday"}`,
        mensaje: {
          title: `🔔 En 3 días · ${r.titulo}`,
          body: hora5 ? `Recordatorio el ${r.fechaAviso} a las ${hora5}` : `Recordatorio el ${r.fechaAviso}`,
          tag: `rec-3d-${r.id}`,
          url: "/",
        },
      });
      continue;
    }

    if (hMin !== null && hora5) {
      const restantes = dias * 1440 + (hMin - ahoraMin);

      if (restantes >= 1436 && restantes <= 1444) {
        resultado.push({
          recordatorio: r,
          clave: `rec-24h:${r.fechaAviso}:${hora5}`,
          mensaje: {
            title: `🔔 Mañana a las ${hora5} · ${r.titulo}`,
            body: "Falta 1 día para este recordatorio",
            tag: `rec-24h-${r.id}`,
            url: "/",
          },
        });
      } else if (restantes >= 26 && restantes <= 33) {
        resultado.push({
          recordatorio: r,
          clave: `rec-30m:${r.fechaAviso}:${hora5}`,
          mensaje: {
            title: `⏰ En ${restantes} min · ${r.titulo}`,
            body: `Recordatorio a las ${hora5}`,
            tag: `rec-30m-${r.id}`,
            url: "/",
          },
        });
      } else if (restantes >= -4 && restantes <= 3) {
        resultado.push({
          recordatorio: r,
          clave: `rec-0m:${r.fechaAviso}:${hora5}`,
          mensaje: {
            title: `🔔 ${r.titulo}`,
            body: `Recordatorio programado (${hora5})`,
            tag: `rec-0m-${r.id}`,
            url: "/",
          },
        });
      }
      continue;
    }

    if (enVentanaManana(ahoraMin)) {
      if (dias === 1) {
        resultado.push({
          recordatorio: r,
          clave: `rec-1d:${r.fechaAviso}`,
          mensaje: {
            title: `🔔 Mañana · ${r.titulo}`,
            body: "Recordatorio previsto para mañana",
            tag: `rec-1d-${r.id}`,
            url: "/",
          },
        });
      } else if (dias === 0) {
        resultado.push({
          recordatorio: r,
          clave: `rec-allday:${r.fechaAviso}`,
          mensaje: {
            title: `🔔 ${r.titulo}`,
            body: "Recordatorio para hoy",
            tag: `rec-0d-${r.id}`,
            url: "/",
          },
        });
      }
    }
  }

  return resultado;
}

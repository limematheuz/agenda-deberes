import { addDays } from "./dates";
import type { ISODate, Tarea, TipoTarea } from "./entities";

export type Vista = "mes" | "semana" | "dia";
export type Filtro = TipoTarea | "todos";
/** asignatura: "todas", "ninguna" (sin asignatura) o el id de una asignatura. */
export interface Filtros { tipo: Filtro; asignatura: string; texto: string }

/** Comprueba si una tarea o periodo festivo abarca el día `iso`. */
export function tareaOcurreEnDia(t: Tarea, iso: ISODate): boolean {
  if (t.fecha === iso) return true;
  const fin = t.externalData?.fechaFin;
  if (t.tipo === "festivo" && fin && fin > t.fecha) {
    return iso >= t.fecha && iso <= fin;
  }
  return false;
}

export function agruparPorDia(ts: readonly Tarea[]): Map<ISODate, Tarea[]> {
  const m = new Map<ISODate, Tarea[]>();
  const insertar = (dia: ISODate, t: Tarea): void => {
    const lista = m.get(dia);
    if (lista) {
      lista.push(t);
    } else {
      m.set(dia, [t]);
    }
  };

  for (const t of ts) {
    const fin = t.externalData?.fechaFin;
    if (t.tipo === "festivo" && fin && fin > t.fecha) {
      let cursor = t.fecha;
      let seguridad = 0;
      while (cursor <= fin && seguridad < 45) {
        insertar(cursor, t);
        cursor = addDays(cursor, 1);
        seguridad++;
      }
    } else {
      insertar(t.fecha, t);
    }
  }

  // Ordenar para que los días festivos aparezcan siempre arriba como cabecera de día no lectivo
  for (const [dia, lista] of m) {
    if (lista.length > 1) {
      lista.sort((a, b) => {
        const af = a.tipo === "festivo" ? 0 : 1;
        const bf = b.tipo === "festivo" ? 0 : 1;
        if (af !== bf) return af - bf;
        return (a.hora ?? "").localeCompare(b.hora ?? "");
      });
      m.set(dia, lista);
    }
  }

  return m;
}

export function filtrarTareas(ts: readonly Tarea[], f: Filtros, nombreDe: (asignaturaId: string) => string): Tarea[] {
  const s = f.texto.trim().toLowerCase();
  return ts.filter(
    (t) =>
      (f.tipo === "todos" || t.tipo === f.tipo) &&
      (f.asignatura === "todas" || (f.asignatura === "ninguna" ? t.asignaturaId === null : t.asignaturaId === f.asignatura)) &&
      (!s ||
        t.titulo.toLowerCase().includes(s) ||
        (t.descripcion !== null && t.descripcion.toLowerCase().includes(s)) ||
        (t.asignaturaId !== null && nombreDe(t.asignaturaId).toLowerCase().includes(s))),
  );
}

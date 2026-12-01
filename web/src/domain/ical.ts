import type {
  Asignatura,
  DatosEventoExterno,
  EnlaceEventoExterno,
  ISODate,
  TipoTarea,
} from "./entities";

export type { DatosEventoExterno, EnlaceEventoExterno };

export interface EventoIcsParseado {
  uid: string;
  titulo: string;
  descripcion: string | null;
  fecha: ISODate;
  hora: string | null;
  tipoSugerido: TipoTarea;
  esFestivo: boolean;
  nombreAsignaturaSugerida: string | null;
  externalData: DatosEventoExterno;
}

const ZONA_CALENDARIO = "Europe/Madrid";

/** Despliega líneas plegadas RFC 5545 (CRLF o LF seguido de espacio o tabulador). */
function desplegarLineasIcs(raw: string): string[] {
  const desplegado = raw.replace(/\r?\n[ \t]/g, "");
  return desplegado.split(/\r?\n/);
}

/** Desescapa secuencias RFC 5545 (\n, \N, \,, \;, \\) conservando párrafos limpios. */
function desescaparTextoIcs(valor: string): string {
  return valor
    .replace(/\\[nN]/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface PropiedadIcs {
  nombre: string;
  params: Record<string, string>;
  valor: string;
}

function parsearLineaPropiedad(linea: string): PropiedadIcs | null {
  const idx = linea.indexOf(":");
  if (idx <= 0) return null;
  const cabecera = linea.slice(0, idx);
  const valor = linea.slice(idx + 1);
  const partes = cabecera.split(";");
  const nombre = partes[0].trim().toUpperCase();
  const params: Record<string, string> = {};
  for (let i = 1; i < partes.length; i++) {
    const eq = partes[i].indexOf("=");
    if (eq > 0) {
      const k = partes[i].slice(0, eq).trim().toUpperCase();
      const v = partes[i].slice(eq + 1).trim().replace(/^"|"$/g, "");
      params[k] = v;
    }
  }
  return { nombre, params, valor };
}

function restarUnDiaISO(iso: ISODate): ISODate {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return dt.toISOString().slice(0, 10);
}

function formatearFechaHoraZona(instante: Date, tz: string): { fecha: ISODate; hora: string } {
  let zonaValida = tz || ZONA_CALENDARIO;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zonaValida });
  } catch {
    zonaValida = ZONA_CALENDARIO;
  }
  const fecha = new Intl.DateTimeFormat("en-CA", {
    timeZone: zonaValida,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instante);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zonaValida,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instante);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return { fecha, hora: `${hh}:${mm}` };
}

function parsearFechaIcs(
  valorRaw: string,
  params: Record<string, string>,
): { fecha: ISODate; hora: string | null; todoElDia: boolean; unixSeconds: number | null } | null {
  const v = valorRaw.trim();
  // Formato solo fecha: YYYYMMDD (ej. festivos o eventos de todo el día)
  const mDate = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (mDate || params.VALUE?.toUpperCase() === "DATE") {
    const m = mDate ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const fecha = `${m[1]}-${m[2]}-${m[3]}`;
    const unixSeconds = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0) / 1000);
    return { fecha, hora: null, todoElDia: true, unixSeconds };
  }

  // Formato fecha y hora: YYYYMMDDTHHMMSSZ o YYYYMMDDTHHMMSS
  const mDt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(v);
  if (!mDt) return null;
  const [, y, mo, d, hh, mm, ss, esUtc] = mDt;

  if (esUtc) {
    const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
    const local = formatearFechaHoraZona(dt, ZONA_CALENDARIO);
    return {
      fecha: local.fecha,
      hora: local.hora,
      todoElDia: false,
      unixSeconds: Math.floor(dt.getTime() / 1000),
    };
  }

  // Si trae TZID explícito o es hora flotante local
  const fecha = `${y}-${mo}-${d}`;
  const hora = `${hh}:${mm}`;
  const aproxUtc = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  return {
    fecha,
    hora,
    todoElDia: false,
    unixSeconds: Math.floor(aproxUtc.getTime() / 1000),
  };
}

function parsearLastModifiedLegible(valorRaw: string | null): string | null {
  if (!valorRaw) return null;
  const p = parsearFechaIcs(valorRaw, {});
  if (!p) return null;
  return p.hora ? `${p.fecha} ${p.hora}` : p.fecha;
}

function etiquetaCortaUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.replace(/^www\./i, "");
    const segmentos = u.pathname.split("/").filter(Boolean);
    const ultimo = segmentos[segmentos.length - 1] ?? "";
    if (ultimo) {
      const decodificado = decodeURIComponent(ultimo);
      return decodificado.length > 34 ? `${host}/${decodificado.slice(0, 30)}…` : `${host} · ${decodificado}`;
    }
    return host;
  } catch {
    return urlStr.slice(0, 36);
  }
}

/** Extrae tanto las notas al pie `[1] https://...` de Moodle como cualquier URL suelta, URL: o ATTACH:. */
function extraerEnlacesDeEvento(
  descripcion: string | null,
  propUrls: readonly string[],
): EnlaceEventoExterno[] {
  const resultado: EnlaceEventoExterno[] = [];
  const vistos = new Set<string>();

  const registrar = (urlRaw: string, etiquetaPreferida?: string): void => {
    const limpia = urlRaw.trim().replace(/[.,;:!?)]+$/, "");
    if (!/^https?:\/\//i.test(limpia)) return;
    if (vistos.has(limpia)) return;
    vistos.add(limpia);
    resultado.push({
      url: limpia,
      etiqueta: etiquetaPreferida?.trim() || etiquetaCortaUrl(limpia),
    });
  };

  for (const u of propUrls) {
    registrar(u);
  }

  if (descripcion) {
    // 1. Referencias numeradas estilo Moodle: [1] https://...
    const refRegex = /\[(\d+)\]\s*(https?:\/\/[^\s]+)/gi;
    let match: RegExpExecArray | null;
    while ((match = refRegex.exec(descripcion)) !== null) {
      const indice = match[1];
      const url = match[2];
      registrar(url, `[${indice}] ${etiquetaCortaUrl(url)}`);
    }

    // 2. Cualquier otro enlace HTTP/HTTPS presente en el cuerpo de la descripción
    const anyUrlRegex = /https?:\/\/[^\s<>"]+/gi;
    while ((match = anyUrlRegex.exec(descripcion)) !== null) {
      registrar(match[0]);
    }
  }

  return resultado;
}

function construirEnlaceMoodle(uid: string, unixSeconds: number | null): { esSallenet: boolean; enlace: string | null } {
  const m = /^(\d+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(uid.trim());
  if (!m) return { esSallenet: false, enlace: null };
  const [, eventId, host] = m;
  const esSallenet = host.toLowerCase().includes("sallenet") || host.toLowerCase().includes("moodle");
  const timeParam = unixSeconds ? `&time=${unixSeconds}` : "";
  return {
    esSallenet,
    enlace: `https://${host}/calendar/view.php?view=day${timeParam}#event_${eventId}`,
  };
}

function normalizarTextoComparacion(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function detectarFestivoOTipo(
  titulo: string,
  descripcion: string | null,
  cursoOrigen: string | null,
  todoElDia: boolean,
): { tipo: TipoTarea; esFestivo: boolean } {
  const texto = normalizarTextoComparacion(`${titulo} ${cursoOrigen ?? ""} ${descripcion ?? ""}`);
  const tTitulo = normalizarTextoComparacion(titulo);

  const palabrasFestivo = /\b(festiu|festivo|festa|vacances|vacaciones|nadal|navidad|setmana santa|semana santa|pont|puente|no lectiu|no lectivo|lliure disposicio|libre disposicion|diada| carnaval|sant jordi|tots sants|inmaculada|constitucio)\b/;
  if (palabrasFestivo.test(tTitulo) || (todoElDia && !tTitulo.includes("venciment") && palabrasFestivo.test(texto))) {
    return { tipo: "festivo", esFestivo: true };
  }

  if (/\b(examen|prova|prueba|parcial|recuperacio|convocatoria|control|test)\b/.test(tTitulo)) {
    return { tipo: "examen", esFestivo: false };
  }

  if (/(?:^|\b)(?:pr\d+|practica|projecte|proyecto|sprint|portafoli)/i.test(tTitulo)) {
    return { tipo: "practica", esFestivo: false };
  }

  if (/\b(venciment|exercici|ejercicio|entrega|lliurament|tasca|tarea|activitat|ra\d+)\b/.test(tTitulo)) {
    return { tipo: "ejercicio", esFestivo: false };
  }

  return { tipo: "otro", esFestivo: false };
}

/**
 * Limpia el código largo de Moodle (ej. "26-27) 0484-Aula: Bases de dades - DAW1A-Bases de Dades. Aula")
 * para obtener un nombre corto legible si hay que crear una asignatura nueva, conservando siempre `cursoOrigen` íntegro.
 */
export function extraerNombreCortoCurso(categoriaRaw: string | null): string | null {
  if (!categoriaRaw) return null;
  let limpio = categoriaRaw.trim();
  if (!limpio) return null;

  // Quitar prefijo de curso académico tipo "26-27) "
  limpio = limpio.replace(/^\d{2}-\d{2}\)\s*/, "");
  // Quitar código numérico inicial tipo "0484-Aula: " o "1665: "
  limpio = limpio.replace(/^\d{3,5}(?:-[A-Za-zÀ-ÿ]+)?:\s*/i, "");
  // Si tiene sufijo "- DAW1A-NombreCorto", aprovechar el alias corto cuando el título oficial es muy largo
  const partesGuion = limpio.split(/\s+-\s+/);
  if (partesGuion.length >= 2) {
    const sufijo = partesGuion[partesGuion.length - 1].replace(/\.?\s*Aula$/i, "").trim();
    const principal = partesGuion.slice(0, -1).join(" - ").trim();
    const mAlias = /^(?:DAW|DAM|ASIX|SMX)\d*[A-Z]*-(.+)$/i.exec(sufijo);
    if (mAlias && principal.length > 26 && mAlias[1].trim().length >= 3) {
      limpio = mAlias[1].trim();
    } else if (/^(?:DAW|DAM|ASIX|SMX|CFGS|CFGM)/i.test(sufijo)) {
      limpio = principal;
    }
  }
  limpio = limpio.replace(/\.?\s*Aula$/i, "").trim();

  if (limpio.length > 38) {
    limpio = `${limpio.slice(0, 36).trim()}…`;
  }
  return limpio || categoriaRaw.trim();
}

const REGLAS_MODULOS_FP: ReadonlyArray<{ codigos: RegExp; aliasAsignatura: RegExp }> = [
  {
    codigos: /\b0484\b|bases?\s+de\s+dad|bases?\s+de\s+dat|bbdd/i,
    aliasAsignatura: /\b(bbdd|base\s*de\s*datos|bases\s*de\s*dades|bd)\b/i,
  },
  {
    codigos: /\b(0485|0487|0612|0613)\b|programac/i,
    aliasAsignatura: /\b(programacion|programacio)\b/i,
  },
  {
    codigos: /\b0615\b|disseny\s+d'interficies|diseno\s+de\s+interfaces|diseno\s+web/i,
    aliasAsignatura: /\b(diseno\s*web|disseny|interfaces|interficies)\b/i,
  },
  {
    codigos: /\b0483\b|sistemes\s+informatics|sistemas\s+informaticos/i,
    aliasAsignatura: /\b(sistemas|sistemes)\b/i,
  },
  {
    codigos: /\b0373\b|llenguatges\s+de\s+marques|lenguajes?\s+de\s+marcas/i,
    aliasAsignatura: /\b(lenguaje\s*de\s*marcas|llenguatges|marcas|html)\b/i,
  },
  {
    codigos: /\b(0179|0156)\b|\bangles\b|\bingles\b/i,
    aliasAsignatura: /\b(ingles|angles|english)\b/i,
  },
  {
    codigos: /\b(1709|1710)\b|ocupabilitat|empleabilidad|\bipo\d*\b|\bfol\b/i,
    aliasAsignatura: /\b(ipo\d*|fol|ocupabilitat)\b/i,
  },
  {
    codigos: /\b1665\b|digitalitzacio|digitalizacion/i,
    aliasAsignatura: /\b(digitalizacion|digitalitzacio)\b/i,
  },
  {
    codigos: /\b1708\b|sostenibilitat|sostenibilidad/i,
    aliasAsignatura: /\b(sostenibilidad|sostenibilitat)\b/i,
  },
];

/** Busca si el curso de Moodle/Sallenet corresponde a alguna asignatura ya creada por el usuario. */
export function buscarAsignaturaExistente(
  cursoOrigen: string | null,
  asignaturas: readonly Asignatura[],
): Asignatura | null {
  if (!cursoOrigen || asignaturas.length === 0) return null;
  const normCurso = normalizarTextoComparacion(cursoOrigen);
  const corto = extraerNombreCortoCurso(cursoOrigen);
  const normCorto = corto ? normalizarTextoComparacion(corto) : "";

  // 1. Coincidencia exacta por nombre o nombre corto
  for (const a of asignaturas) {
    const normAsig = normalizarTextoComparacion(a.nombre);
    if (normAsig === normCurso || (normCorto && normAsig === normCorto)) {
      return a;
    }
  }

  // 2. Coincidencia por código oficial / familia de módulo FP (ej. 0484 -> BBDD, 0485 -> Programación)
  for (const regla of REGLAS_MODULOS_FP) {
    if (regla.codigos.test(normCurso)) {
      const encontrada = asignaturas.find((a) => regla.aliasAsignatura.test(normalizarTextoComparacion(a.nombre)));
      if (encontrada) return encontrada;
    }
  }

  // 3. Inclusión directa significativa (>= 4 letras)
  for (const a of asignaturas) {
    const normAsig = normalizarTextoComparacion(a.nombre);
    if (normAsig.length >= 4 && (normCurso.includes(normAsig) || (normCorto && normCorto.includes(normAsig)))) {
      return a;
    }
  }

  return null;
}

/**
 * Detecta si un evento escolar corresponde específicamente a los ciclos DAM o ASIX (y no a DAW).
 * Nota: No excluye por `cursoOrigen` si es un módulo común (como IPO1 en DAM1A-IPO1), solo cuando
 * el título del evento apunta a DAM/ASIX sin mencionar DAW o el curso es exclusivo de ASIX.
 */
export function esEventoDeDamOAsix(titulo: string, cursoOrigen?: string | null): boolean {
  const normTitulo = normalizarTextoComparacion(titulo);
  const mencionaDawEnTitulo = /\bdaw\d*[a-z]*\b/.test(normTitulo);
  const mencionaDamOAsixEnTitulo = /\b(?:cfgs\s+)?(?:dam\d*[a-z]*|asix\d*[a-z]*)\b/.test(normTitulo);
  if (mencionaDamOAsixEnTitulo && !mencionaDawEnTitulo) {
    return true;
  }

  if (cursoOrigen) {
    const normCurso = normalizarTextoComparacion(cursoOrigen);
    if (/\basix\d*[a-z]*\b/.test(normCurso) && !/\bdaw\d*[a-z]*\b/.test(normCurso)) {
      return true;
    }
  }

  return false;
}

/** Parsea uno o varios textos `.ics` (RFC 5545) devolviendo todos sus eventos deduplicados por `UID`. */
export function parsearCalendarioIcs(
  textosIcs: string | readonly string[],
  opciones?: { excluirDamAsix?: boolean },
): EventoIcsParseado[] {
  const excluirOtrosCiclos = opciones?.excluirDamAsix ?? true;
  const entradas = typeof textosIcs === "string" ? [textosIcs] : textosIcs;
  const porUid = new Map<string, EventoIcsParseado>();

  for (const raw of entradas) {
    if (!raw || !raw.includes("BEGIN:VEVENT")) continue;
    const lineas = desplegarLineasIcs(raw);
    let enEvento = false;
    let props: PropiedadIcs[] = [];

    for (const linea of lineas) {
      const upper = linea.trim().toUpperCase();
      if (upper === "BEGIN:VEVENT") {
        enEvento = true;
        props = [];
        continue;
      }
      if (upper === "END:VEVENT") {
        if (enEvento) {
          const ev = construirEventoDesdeProps(props);
          if (ev && (!excluirOtrosCiclos || !esEventoDeDamOAsix(ev.titulo, ev.externalData.cursoOrigen))) {
            porUid.set(ev.uid, ev);
          }
        }
        enEvento = false;
        props = [];
        continue;
      }
      if (enEvento) {
        const p = parsearLineaPropiedad(linea);
        if (p) props.push(p);
      }
    }
  }

  return [...porUid.values()].sort((a, b) =>
    a.fecha.localeCompare(b.fecha) || (a.hora ?? "").localeCompare(b.hora ?? ""),
  );
}

function construirEventoDesdeProps(props: readonly PropiedadIcs[]): EventoIcsParseado | null {
  const get = (n: string): PropiedadIcs | undefined => props.find((p) => p.nombre === n);
  const getAll = (n: string): PropiedadIcs[] => props.filter((p) => p.nombre === n);

  const summaryProp = get("SUMMARY");
  const dtStartProp = get("DTSTART");
  if (!summaryProp || !dtStartProp) return null;

  const inicio = parsearFechaIcs(dtStartProp.valor, dtStartProp.params);
  if (!inicio) return null;

  const dtEndProp = get("DTEND");
  const fin = dtEndProp ? parsearFechaIcs(dtEndProp.valor, dtEndProp.params) : null;

  let fechaFin: ISODate | null = null;
  let horaFin: string | null = null;
  if (fin) {
    if (inicio.todoElDia && fin.todoElDia) {
      // En RFC 5545 DTEND en eventos VALUE=DATE es exclusivo
      const inclusivo = restarUnDiaISO(fin.fecha);
      if (inclusivo > inicio.fecha) fechaFin = inclusivo;
    } else {
      if (fin.fecha > inicio.fecha) fechaFin = fin.fecha;
      if (fin.hora && fin.hora !== inicio.hora) horaFin = fin.hora;
    }
  }

  const titulo = desescaparTextoIcs(summaryProp.valor).replace(/\s{2,}/g, " ");
  if (!titulo) return null;

  const uidRaw = get("UID")?.valor.trim();
  const uid = uidRaw || `ics-${inicio.fecha}-${inicio.hora ?? "allday"}-${titulo.slice(0, 40)}`;

  const descRaw = get("DESCRIPTION")?.valor ?? "";
  const descripcionLimpia = descRaw ? desescaparTextoIcs(descRaw) : null;

  const categoriasRaw = getAll("CATEGORIES")
    .map((p) => desescaparTextoIcs(p.valor))
    .filter(Boolean)
    .join(" · ");
  const cursoOrigen = categoriasRaw || null;

  const ubicacionRaw = get("LOCATION")?.valor;
  const ubicacion = ubicacionRaw ? desescaparTextoIcs(ubicacionRaw) : null;

  const propUrls = [
    ...getAll("URL").map((p) => desescaparTextoIcs(p.valor)),
    ...getAll("ATTACH").map((p) => desescaparTextoIcs(p.valor)),
  ].filter(Boolean);

  const enlaces = extraerEnlacesDeEvento(descripcionLimpia, propUrls);
  const infoMoodle = construirEnlaceMoodle(uid, inicio.unixSeconds);
  const ultimaModificacion = parsearLastModifiedLegible(get("LAST-MODIFIED")?.valor ?? null);

  const { tipo, esFestivo } = detectarFestivoOTipo(titulo, descripcionLimpia, cursoOrigen, inicio.todoElDia);
  const nombreAsignaturaSugerida = esFestivo ? null : extraerNombreCortoCurso(cursoOrigen);

  return {
    uid,
    titulo,
    descripcion: descripcionLimpia || null,
    fecha: inicio.fecha,
    hora: inicio.hora,
    tipoSugerido: tipo,
    esFestivo,
    nombreAsignaturaSugerida,
    externalData: {
      uid,
      fuente: infoMoodle.esSallenet ? "sallenet" : "ics",
      cursoOrigen,
      ubicacion: ubicacion || null,
      enlaceEvento: infoMoodle.enlace,
      enlaces,
      fechaOficial: inicio.fecha,
      horaOficial: inicio.hora,
      fechaFin,
      horaFin,
      todoElDia: inicio.todoElDia,
      ultimaModificacion,
    },
  };
}

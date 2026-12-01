// Parser RFC 5545 (.ics) y sincronizador directo con Supabase para el Service Worker MV3 de CalendarAppio.
// Permite actualizar las tareas del usuario cada 1–2 minutos incluso cuando CalendarAppio está cerrada.

const ZONA_CALENDARIO = "Europe/Madrid";

const PALETA_CURSOS_NUEVOS = [
  "#0ea5e9",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#14b8a6",
  "#6366f1",
];

const REGLAS_MODULOS_FP = [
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

export function huellaTexto(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function desplegarLineasIcs(raw) {
  return raw.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

function desescaparTextoIcs(valor) {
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

function parsearLineaPropiedad(linea) {
  const idx = linea.indexOf(":");
  if (idx <= 0) return null;
  const cabecera = linea.slice(0, idx);
  const valor = linea.slice(idx + 1);
  const partes = cabecera.split(";");
  const nombre = partes[0].trim().toUpperCase();
  const params = {};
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

function restarUnDiaISO(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return dt.toISOString().slice(0, 10);
}

function formatearFechaHoraZona(instante, tz) {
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

function parsearFechaIcs(valorRaw, params) {
  const v = valorRaw.trim();
  const mDate = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (mDate || params.VALUE?.toUpperCase() === "DATE") {
    const m = mDate ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const fecha = `${m[1]}-${m[2]}-${m[3]}`;
    const unixSeconds = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0) / 1000);
    return { fecha, hora: null, todoElDia: true, unixSeconds };
  }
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

function parsearLastModifiedLegible(valorRaw) {
  if (!valorRaw) return null;
  const p = parsearFechaIcs(valorRaw, {});
  if (!p) return null;
  return p.hora ? `${p.fecha} ${p.hora}` : p.fecha;
}

function etiquetaCortaUrl(urlStr) {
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

function extraerEnlacesDeEvento(descripcion, propUrls) {
  const resultado = [];
  const vistos = new Set();
  const registrar = (urlRaw, etiquetaPreferida) => {
    const limpia = urlRaw.trim().replace(/[.,;:!?)]+$/, "");
    if (!/^https?:\/\//i.test(limpia) || vistos.has(limpia)) return;
    vistos.add(limpia);
    resultado.push({
      url: limpia,
      etiqueta: etiquetaPreferida?.trim() || etiquetaCortaUrl(limpia),
    });
  };
  for (const u of propUrls) registrar(u);
  if (descripcion) {
    const refRegex = /\[(\d+)\]\s*(https?:\/\/[^\s]+)/gi;
    let m;
    while ((m = refRegex.exec(descripcion)) !== null) {
      registrar(m[2], `[${m[1]}] ${etiquetaCortaUrl(m[2])}`);
    }
    const anyUrlRegex = /https?:\/\/[^\s<>"]+/gi;
    while ((m = anyUrlRegex.exec(descripcion)) !== null) {
      registrar(m[0]);
    }
  }
  return resultado;
}

function construirEnlaceMoodle(uid, unixSeconds) {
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

function normalizarTextoComparacion(s) {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function detectarFestivoOTipo(titulo, descripcion, cursoOrigen, todoElDia) {
  const texto = normalizarTextoComparacion(`${titulo} ${cursoOrigen ?? ""} ${descripcion ?? ""}`);
  const tTitulo = normalizarTextoComparacion(titulo);
  const palabrasFestivo = /\b(festiu|festivo|festa|vacances|vacaciones|nadal|navidad|setmana santa|semana santa|pont|puente|no lectiu|no lectivo|lliure disposicio|libre disposicion|diada|carnaval|sant jordi|tots sants|inmaculada|constitucio)\b/;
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

function extraerNombreCortoCurso(categoriaRaw) {
  if (!categoriaRaw) return null;
  let limpio = categoriaRaw.trim();
  if (!limpio) return null;
  limpio = limpio.replace(/^\d{2}-\d{2}\)\s*/, "");
  limpio = limpio.replace(/^\d{3,5}(?:-[A-Za-zÀ-ÿ]+)?:\s*/i, "");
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
  if (limpio.length > 38) limpio = `${limpio.slice(0, 36).trim()}…`;
  return limpio || categoriaRaw.trim();
}

function buscarAsignaturaExistente(cursoOrigen, asignaturas) {
  if (!cursoOrigen || !asignaturas.length) return null;
  const normCurso = normalizarTextoComparacion(cursoOrigen);
  const corto = extraerNombreCortoCurso(cursoOrigen);
  const normCorto = corto ? normalizarTextoComparacion(corto) : "";

  for (const a of asignaturas) {
    const normAsig = normalizarTextoComparacion(a.nombre);
    if (normAsig === normCurso || (normCorto && normAsig === normCorto)) return a;
  }
  for (const regla of REGLAS_MODULOS_FP) {
    if (regla.codigos.test(normCurso)) {
      const encontrada = asignaturas.find((a) => regla.aliasAsignatura.test(normalizarTextoComparacion(a.nombre)));
      if (encontrada) return encontrada;
    }
  }
  for (const a of asignaturas) {
    const normAsig = normalizarTextoComparacion(a.nombre);
    if (normAsig.length >= 4 && (normCurso.includes(normAsig) || (normCorto && normCorto.includes(normAsig)))) {
      return a;
    }
  }
  return null;
}

function esEventoDeDamOAsix(titulo, cursoOrigen) {
  const normTitulo = normalizarTextoComparacion(titulo);
  const mencionaDawEnTitulo = /\bdaw\d*[a-z]*\b/.test(normTitulo);
  const mencionaDamOAsixEnTitulo = /\b(?:cfgs\s+)?(?:dam\d*[a-z]*|asix\d*[a-z]*)\b/.test(normTitulo);
  if (mencionaDamOAsixEnTitulo && !mencionaDawEnTitulo) return true;
  if (cursoOrigen) {
    const normCurso = normalizarTextoComparacion(cursoOrigen);
    if (/\basix\d*[a-z]*\b/.test(normCurso) && !/\bdaw\d*[a-z]*\b/.test(normCurso)) return true;
  }
  return false;
}

function construirEventoDesdeProps(props) {
  const get = (n) => props.find((p) => p.nombre === n);
  const getAll = (n) => props.filter((p) => p.nombre === n);

  const summaryProp = get("SUMMARY");
  const dtStartProp = get("DTSTART");
  if (!summaryProp || !dtStartProp) return null;

  const inicio = parsearFechaIcs(dtStartProp.valor, dtStartProp.params);
  if (!inicio) return null;

  const dtEndProp = get("DTEND");
  const fin = dtEndProp ? parsearFechaIcs(dtEndProp.valor, dtEndProp.params) : null;
  let fechaFin = null;
  let horaFin = null;
  if (fin) {
    if (inicio.todoElDia && fin.todoElDia) {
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

export function parsearCalendarioIcs(textosIcs, excluirDamAsix = true) {
  const entradas = Array.isArray(textosIcs) ? textosIcs : [textosIcs];
  const porUid = new Map();
  for (const raw of entradas) {
    if (!raw || !raw.includes("BEGIN:VEVENT")) continue;
    const lineas = desplegarLineasIcs(raw);
    let enEvento = false;
    let props = [];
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
          if (ev && (!excluirDamAsix || !esEventoDeDamOAsix(ev.titulo, ev.externalData.cursoOrigen))) {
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
  return [...porUid.values()].sort(
    (a, b) => a.fecha.localeCompare(b.fecha) || (a.hora ?? "").localeCompare(b.hora ?? ""),
  );
}

/** Renueva el access_token de Supabase si está próximo a caducar usando el refresh_token guardado. */
async function asegurarTokenSupabaseValido(authConfig) {
  if (!authConfig?.supabaseUrl || !authConfig?.anonKey || !authConfig?.accessToken) {
    return null;
  }
  const ahoraSeg = Math.floor(Date.now() / 1000);
  if (authConfig.expiresAt && authConfig.expiresAt - ahoraSeg > 90) {
    return authConfig;
  }
  if (!authConfig.refreshToken) {
    return authConfig;
  }

  const resp = await fetch(`${authConfig.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: {
      apikey: authConfig.anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ refresh_token: authConfig.refreshToken }),
  });

  if (!resp.ok) return authConfig;
  const nuevo = await resp.json();
  if (!nuevo?.access_token) return authConfig;

  const actualizado = {
    ...authConfig,
    accessToken: nuevo.access_token,
    refreshToken: nuevo.refresh_token || authConfig.refreshToken,
    expiresAt: nuevo.expires_at || ahoraSeg + (nuevo.expires_in || 3600),
    userId: nuevo.user?.id || authConfig.userId,
  };
  await chrome.storage.local.set({ supabaseAuth: actualizado });
  return actualizado;
}

/** Sincroniza directamente contra las tablas protegidas por RLS de Supabase del propio usuario. */
export async function sincronizarIcsDirectoEnSupabase(icsTexts, authRaw, excluirDamAsix = true) {
  const auth = await asegurarTokenSupabaseValido(authRaw);
  if (!auth?.accessToken) {
    return { ok: false, error: "Abre CalendarAppio una vez para conectar tu sesión." };
  }

  const eventos = parsearCalendarioIcs(icsTexts, excluirDamAsix);
  if (eventos.length === 0) {
    return { ok: false, error: "El calendario .ics no devolvió eventos." };
  }

  const headers = {
    apikey: auth.anonKey,
    Authorization: `Bearer ${auth.accessToken}`,
    "Content-Type": "application/json",
  };

  const [resTareas, resAsig] = await Promise.all([
    fetch(`${auth.supabaseUrl}/rest/v1/tareas?select=*`, { headers }),
    fetch(`${auth.supabaseUrl}/rest/v1/asignaturas?select=*`, { headers }),
  ]);

  if (!resTareas.ok || !resAsig.ok) {
    return { ok: false, error: `Sesión de Supabase caducada (HTTP ${resTareas.status}). Abre CalendarAppio.` };
  }

  const tareasActuales = await resTareas.json();
  let asignaturas = await resAsig.json();

  const porUid = new Map();
  const porClave = new Map();
  for (const t of tareasActuales) {
    const uid = t.external_uid || t.external_data?.uid;
    if (uid) porUid.set(uid, t);
    porClave.set(`${t.fecha}|${(t.titulo || "").trim().toLowerCase()}`, t);
  }

  let creados = 0;
  let actualizados = 0;

  for (const ev of eventos) {
    let asig = buscarAsignaturaExistente(ev.externalData.cursoOrigen, asignaturas);

    if (!asig && !ev.esFestivo && ev.nombreAsignaturaSugerida) {
      const usados = new Set(asignaturas.map((a) => (a.color || "").toLowerCase()));
      const color =
        PALETA_CURSOS_NUEVOS.find((c) => !usados.has(c.toLowerCase())) ??
        PALETA_CURSOS_NUEVOS[asignaturas.length % PALETA_CURSOS_NUEVOS.length];

      const respNuevaAsig = await fetch(`${auth.supabaseUrl}/rest/v1/asignaturas`, {
        method: "POST",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({
          nombre: ev.nombreAsignaturaSugerida,
          color,
          orden: asignaturas.length,
        }),
      });
      if (respNuevaAsig.ok) {
        const arr = await respNuevaAsig.json();
        if (arr?.[0]) {
          asig = arr[0];
          asignaturas = [...asignaturas, asig];
        }
      }
    }

    const existente = porUid.get(ev.uid) ?? porClave.get(`${ev.fecha}|${ev.titulo.trim().toLowerCase()}`);
    const tipoFinal = existente ? existente.tipo : ev.esFestivo ? "festivo" : ev.tipoSugerido;
    const asignaturaFinal = asig?.id ?? existente?.asignatura_id ?? null;

    if (!existente) {
      const rIns = await fetch(`${auth.supabaseUrl}/rest/v1/tareas`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          titulo: ev.titulo,
          descripcion: ev.descripcion,
          tipo: tipoFinal,
          fecha: ev.fecha,
          hora: ev.hora,
          asignatura_id: asignaturaFinal,
          external_uid: ev.uid,
          external_data: ev.externalData,
        }),
      });
      if (rIns.ok) creados++;
      continue;
    }

    const fechaOficialPrevia = existente.external_data?.fechaOficial ?? existente.fecha;
    const horaOficialPrevia =
      existente.external_data?.horaOficial !== undefined ? existente.external_data.horaOficial : existente.hora;
    const profesorCambioFecha = fechaOficialPrevia !== ev.fecha;
    const profesorCambioHora =
      (horaOficialPrevia ? horaOficialPrevia.slice(0, 5) : null) !== (ev.hora ? ev.hora.slice(0, 5) : null);

    const fechaDestino = profesorCambioFecha ? ev.fecha : existente.fecha;
    const horaDestino = profesorCambioHora ? ev.hora : existente.hora;

    const cambio =
      existente.titulo !== ev.titulo ||
      (existente.descripcion ?? null) !== (ev.descripcion ?? null) ||
      existente.fecha !== fechaDestino ||
      (existente.hora ? existente.hora.slice(0, 5) : null) !== (horaDestino ? horaDestino.slice(0, 5) : null) ||
      existente.asignatura_id !== asignaturaFinal ||
      existente.external_uid !== ev.uid ||
      JSON.stringify(existente.external_data ?? null) !== JSON.stringify(ev.externalData);

    if (cambio) {
      const rUpd = await fetch(
        `${auth.supabaseUrl}/rest/v1/tareas?id=eq.${encodeURIComponent(existente.id)}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            titulo: ev.titulo,
            descripcion: ev.descripcion,
            tipo: tipoFinal,
            fecha: fechaDestino,
            hora: horaDestino,
            asignatura_id: asignaturaFinal,
            external_uid: ev.uid,
            external_data: ev.externalData,
          }),
        },
      );
      if (rUpd.ok) actualizados++;
    }
  }

  return {
    ok: true,
    totalEventos: eventos.length,
    creados,
    actualizados,
  };
}

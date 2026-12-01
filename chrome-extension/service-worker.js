// Service Worker (Manifest V3) de CalendarAppio Auto-Sync.
// Reglas MV3 cumplidas estrictamente:
// - Sin estado en variables globales (todo en chrome.storage.local / chrome.storage.session)
// - Sincronización periódica con chrome.alarms cada 1 o 2 minutos
// - Nunca intenta resolver ni evadir controles o retos: usa únicamente la exportación .ics con las cookies de la sesión normal del navegador.

import { huellaTexto, sincronizarIcsDirectoEnSupabase } from "./ics-supabase-sync.js";

const ALARM_NAME = "calendarappio-auto-sync";

function construirUrlsMoodle(rawUrl) {
  try {
    const parsed = new URL((rawUrl || "").trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
    if (!parsed.pathname.includes("export_execute.php")) return [parsed.toString()];

    const custom = new URL(parsed.toString());
    custom.searchParams.set("preset_what", "all");
    custom.searchParams.set("preset_time", "custom");

    const recent = new URL(parsed.toString());
    recent.searchParams.set("preset_what", "all");
    recent.searchParams.set("preset_time", "recentupcoming");

    return custom.toString() === recent.toString()
      ? [custom.toString()]
      : [custom.toString(), recent.toString()];
  } catch {
    return [];
  }
}

async function configurarAlarma(minutos) {
  const periodo = Math.max(1, Number(minutos) || 2);
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: 0.2,
    periodInMinutes: periodo,
  });
}

async function notificarPestanasCalendarAppio(payload) {
  try {
    const tabs = await chrome.tabs.query({
      url: [
        "https://calendarappio.vercel.app/*",
        "http://localhost/*",
        "http://127.0.0.1/*",
      ],
    });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.tabs.sendMessage(tab.id, payload);
      } catch {
        // La pestaña aún no tenía el content script listo
      }
    }
  } catch {
    // Ignorar si no hay pestañas abiertas
  }
}

async function ejecutarSincronizacion(forzar = false) {
  const { syncEnCurso = false } = await chrome.storage.session.get("syncEnCurso");
  if (syncEnCurso) {
    return { ok: false, motivo: "Sincronización ya en curso" };
  }

  await chrome.storage.session.set({ syncEnCurso: true });
  try {
    const store = await chrome.storage.local.get({
      icsUrl: "",
      intervalMinutes: 2,
      excluirDamAsix: true,
      enabled: true,
      lastFingerprint: "",
      supabaseAuth: null,
    });

    if (!store.enabled) {
      await chrome.action.setBadgeText({ text: "" });
      return { ok: false, motivo: "Auto-sincronización pausada" };
    }

    const urls = construirUrlsMoodle(store.icsUrl);
    if (urls.length === 0) {
      await chrome.action.setBadgeText({ text: "" });
      return {
        ok: false,
        motivo: "Abre CalendarAppio para recibir automáticamente tu enlace .ics",
      };
    }

    const feeds = [];
    let requiereSesionNavegador = false;
    let ultimoHttpStatus = 0;

    for (const u of urls) {
      const resp = await fetch(u, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
        },
      });
      ultimoHttpStatus = resp.status;
      const texto = await resp.text();
      const cfMitigated = resp.headers.get("cf-mitigated") || "";
      if (
        cfMitigated.includes("challenge") ||
        (resp.status === 403 &&
          (texto.includes("challenges.cloudflare.com") || texto.includes("Just a moment")))
      ) {
        requiereSesionNavegador = true;
        break;
      }
      if (resp.ok && texto.includes("BEGIN:VCALENDAR")) {
        feeds.push(texto);
      }
    }

    // Si el fetch del Service Worker fue bloqueado, probamos a pedirlo desde una pestaña abierta de Sallenet (mismo origen)
    if (feeds.length === 0) {
      try {
        const tabsSallenet = await chrome.tabs.query({ url: ["https://*.sallenet.org/*"] });
        for (const t of tabsSallenet) {
          if (!t.id) continue;
          try {
            const resTab = await chrome.tabs.sendMessage(t.id, {
              type: "SALLENET_FETCH_ICS",
              urls,
            });
            if (resTab?.ok && Array.isArray(resTab.feeds) && resTab.feeds.length > 0) {
              feeds.push(...resTab.feeds);
              requiereSesionNavegador = false;
              break;
            }
          } catch {
            // Content script aún no inyectado en esa pestaña
          }
        }
      } catch {
        // Sin pestañas de Sallenet abiertas
      }
    }

    const ahoraIso = new Date().toISOString();

    if (feeds.length === 0) {
      const estadoError = requiereSesionNavegador
        ? "Abre gracia.sallenet.org una vez en este Chrome para validar tu sesión y seguirá sincronizando sola."
        : `No se pudo leer el .ics desde Sallenet${ultimoHttpStatus ? ` (HTTP ${ultimoHttpStatus})` : ""}.`;

      await chrome.storage.local.set({
        lastAttemptAt: ahoraIso,
        lastStatus: "attention",
        lastMessage: estadoError,
      });
      await chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
      await chrome.action.setBadgeText({ text: "!" });

      await notificarPestanasCalendarAppio({
        type: "CALENDARAPPIO_EXT_STATUS",
        status: "attention",
        lastSyncAt: null,
        message: estadoError,
      });
      return { ok: false, error: estadoError };
    }

    const nuevaHuella = `${store.excluirDamAsix ? "daw" : "all"}:${huellaTexto(feeds.join("\n---\n"))}`;
    const cambioDetectado = forzar || nuevaHuella !== store.lastFingerprint;

    let resumen = { ok: true, creados: 0, actualizados: 0, totalEventos: 0 };
    if (cambioDetectado && store.supabaseAuth?.accessToken) {
      resumen = await sincronizarIcsDirectoEnSupabase(
        feeds,
        store.supabaseAuth,
        store.excluirDamAsix,
      );
    }

    const mensajeExito =
      resumen.creados > 0 || resumen.actualizados > 0
        ? `Actualizado automáticamente: ${resumen.creados} nuevas y ${resumen.actualizados} modificadas.`
        : "Calendario escolar sincronizado al día.";

    await chrome.storage.local.set({
      lastSyncAt: ahoraIso,
      lastAttemptAt: ahoraIso,
      lastStatus: "ok",
      lastMessage: mensajeExito,
      lastFingerprint: resumen.ok ? nuevaHuella : store.lastFingerprint,
      latestFeeds: feeds,
    });

    await chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
    await chrome.action.setBadgeText({
      text: resumen.creados > 0 ? `+${resumen.creados}` : "",
    });

    // Enviar también el .ics fresco a cualquier pestaña abierta de CalendarAppio para refresco instantáneo en pantalla
    await notificarPestanasCalendarAppio({
      type: "CALENDARAPPIO_EXT_ICS_UPDATE",
      feeds,
      changed: cambioDetectado,
      creados: resumen.creados || 0,
      actualizados: resumen.actualizados || 0,
      lastSyncAt: ahoraIso,
      intervalMinutes: store.intervalMinutes,
      message: mensajeExito,
    });

    return {
      ok: true,
      lastSyncAt: ahoraIso,
      changed: cambioDetectado,
      creados: resumen.creados || 0,
      actualizados: resumen.actualizados || 0,
      message: mensajeExito,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : "Error de red al sincronizar";
    await chrome.storage.local.set({
      lastAttemptAt: new Date().toISOString(),
      lastStatus: "error",
      lastMessage: detalle,
    });
    return { ok: false, error: detalle };
  } finally {
    await chrome.storage.session.set({ syncEnCurso: false });
  }
}

// --- Registro síncrono de todos los listeners en el nivel superior del Service Worker ---

chrome.runtime.onInstalled.addListener(async () => {
  const actual = await chrome.storage.local.get({
    intervalMinutes: 2,
    enabled: true,
    excluirDamAsix: true,
  });
  await chrome.storage.local.set(actual);
  await configurarAlarma(actual.intervalMinutes);
  await ejecutarSincronizacion(true);
});

chrome.runtime.onStartup.addListener(async () => {
  const { intervalMinutes = 2 } = await chrome.storage.local.get("intervalMinutes");
  await configurarAlarma(intervalMinutes);
  await ejecutarSincronizacion(false);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await ejecutarSincronizacion(false);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message || typeof message.type !== "string") {
      sendResponse({ ok: false });
      return;
    }

    if (message.type === "SALLENET_PAGE_OPENED") {
      const res = await ejecutarSincronizacion(true);
      sendResponse({ ok: Boolean(res?.ok) });
      return;
    }

    if (message.type === "CALENDARAPPIO_SYNC_CONFIG") {
      const prev = await chrome.storage.local.get({
        icsUrl: "",
        intervalMinutes: 2,
        excluirDamAsix: true,
        supabaseAuth: null,
      });

      const nuevaUrl = typeof message.icsUrl === "string" ? message.icsUrl.trim() : prev.icsUrl;
      const nuevoIntervalo = Math.max(1, Number(message.intervalMinutes) || prev.intervalMinutes || 2);
      const nuevoExcluir =
        typeof message.excluirDamAsix === "boolean" ? message.excluirDamAsix : prev.excluirDamAsix;
      const nuevaAuth = message.supabaseAuth || prev.supabaseAuth;

      await chrome.storage.local.set({
        icsUrl: nuevaUrl,
        intervalMinutes: nuevoIntervalo,
        excluirDamAsix: nuevoExcluir,
        supabaseAuth: nuevaAuth,
        enabled: true,
      });

      if (nuevoIntervalo !== prev.intervalMinutes) {
        await configurarAlarma(nuevoIntervalo);
      } else {
        const existing = await chrome.alarms.get(ALARM_NAME);
        if (!existing) await configurarAlarma(nuevoIntervalo);
      }

      const debeForzar = Boolean(message.forceNow || (nuevaUrl && nuevaUrl !== prev.icsUrl));
      const res = nuevaUrl ? await ejecutarSincronizacion(debeForzar) : { ok: true };
      const estado = await chrome.storage.local.get({
        lastSyncAt: null,
        lastStatus: "idle",
        lastMessage: "",
        intervalMinutes: nuevoIntervalo,
        icsUrl: nuevaUrl,
      });
      sendResponse({ ok: true, ...estado, syncResult: res });
      return;
    }

    if (message.type === "CALENDARAPPIO_FORCE_SYNC") {
      const res = await ejecutarSincronizacion(true);
      const estado = await chrome.storage.local.get({
        lastSyncAt: null,
        lastStatus: "idle",
        lastMessage: "",
        intervalMinutes: 2,
        icsUrl: "",
        enabled: true,
      });
      sendResponse({ ...estado, syncResult: res });
      return;
    }

    if (message.type === "CALENDARAPPIO_GET_STATE") {
      const estado = await chrome.storage.local.get({
        icsUrl: "",
        intervalMinutes: 2,
        excluirDamAsix: true,
        enabled: true,
        lastSyncAt: null,
        lastAttemptAt: null,
        lastStatus: "idle",
        lastMessage: "Listo para sincronizar automáticamente.",
        supabaseAuth: null,
      });
      sendResponse({
        ok: true,
        ...estado,
        hasSupabaseSession: Boolean(estado.supabaseAuth?.accessToken),
      });
      return;
    }

    if (message.type === "CALENDARAPPIO_SET_OPTIONS") {
      const updates = {};
      if (typeof message.icsUrl === "string") updates.icsUrl = message.icsUrl.trim();
      if (typeof message.enabled === "boolean") updates.enabled = message.enabled;
      if (typeof message.excluirDamAsix === "boolean") updates.excluirDamAsix = message.excluirDamAsix;
      if (message.intervalMinutes !== undefined) {
        updates.intervalMinutes = Math.max(1, Number(message.intervalMinutes) || 2);
      }
      await chrome.storage.local.set(updates);
      if (updates.intervalMinutes) {
        await configurarAlarma(updates.intervalMinutes);
      }
      const res = updates.enabled === false ? { ok: true } : await ejecutarSincronizacion(true);
      const estado = await chrome.storage.local.get({
        icsUrl: "",
        intervalMinutes: 2,
        excluirDamAsix: true,
        enabled: true,
        lastSyncAt: null,
        lastStatus: "idle",
        lastMessage: "",
      });
      sendResponse({ ok: true, ...estado, syncResult: res });
      return;
    }

    sendResponse({ ok: false });
  })();
  return true;
});

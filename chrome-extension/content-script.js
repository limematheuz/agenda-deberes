// Content script de CalendarAppio Auto-Sync.
// Conecta de forma transparente la web de CalendarAppio con la extensión de Chrome:
// 1) Anuncia a la web que la extensión está activa.
// 2) Recibe automáticamente la URL .ics y la sesión de Supabase desde la web (cero configuración manual).
// 3) Entrega al instante a la pestaña abierta cualquier actualización del .ics detectada cada 1–2 min.

const EXT_VERSION = "1.0.0";

function anunciarPresencia(extra = {}) {
  document.documentElement.dataset.calendarappioExt = EXT_VERSION;
  window.postMessage(
    {
      source: "calendarappio-extension",
      type: "EXT_READY",
      version: EXT_VERSION,
      ...extra,
    },
    window.location.origin,
  );
}

// Escuchar mensajes desde la aplicación web (misma ventana)
window.addEventListener("message", async (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || data.source !== "calendarappio-web") return;

  if (data.type === "WEB_PING") {
    try {
      const estado = await chrome.runtime.sendMessage({ type: "CALENDARAPPIO_GET_STATE" });
      anunciarPresencia({ state: estado });
    } catch {
      anunciarPresencia();
    }
    return;
  }

  if (data.type === "WEB_SYNC_CONFIG") {
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "CALENDARAPPIO_SYNC_CONFIG",
        icsUrl: data.icsUrl,
        intervalMinutes: data.intervalMinutes,
        excluirDamAsix: data.excluirDamAsix,
        supabaseAuth: data.supabaseAuth,
        forceNow: Boolean(data.forceNow),
      });
      window.postMessage(
        {
          source: "calendarappio-extension",
          type: "EXT_STATUS",
          state: resp,
        },
        window.location.origin,
      );
    } catch {
      // Ignorar si el SW se está reiniciando
    }
    return;
  }

  if (data.type === "WEB_FORCE_SYNC") {
    try {
      const resp = await chrome.runtime.sendMessage({ type: "CALENDARAPPIO_FORCE_SYNC" });
      window.postMessage(
        {
          source: "calendarappio-extension",
          type: "EXT_STATUS",
          state: resp,
        },
        window.location.origin,
      );
    } catch {
      // Ignorar
    }
  }
});

// Escuchar actualizaciones automáticas enviadas por el Service Worker cada 1–2 min
chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "CALENDARAPPIO_EXT_ICS_UPDATE") {
    window.postMessage(
      {
        source: "calendarappio-extension",
        type: "EXT_ICS_PAYLOAD",
        feeds: message.feeds,
        changed: message.changed,
        creados: message.creados,
        actualizados: message.actualizados,
        lastSyncAt: message.lastSyncAt,
        intervalMinutes: message.intervalMinutes,
        message: message.message,
      },
      window.location.origin,
    );
  } else if (message.type === "CALENDARAPPIO_EXT_STATUS") {
    window.postMessage(
      {
        source: "calendarappio-extension",
        type: "EXT_STATUS",
        state: message,
      },
      window.location.origin,
    );
  }
});

// Anunciar en cuanto carga la página
(async () => {
  try {
    const estado = await chrome.runtime.sendMessage({ type: "CALENDARAPPIO_GET_STATE" });
    anunciarPresencia({ state: estado });
  } catch {
    anunciarPresencia();
  }
})();

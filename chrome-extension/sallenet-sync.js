// Content script ejecutado en sallenet.org cuando el usuario tiene una pestaña abierta.
// Al ejecutarse dentro del propio dominio de Sallenet, hereda la sesión humana real del navegador
// y puede leer el calendario .ics en el mismo origen sin cabeceras de extensión externas.

async function descargarFeedsDesdeMismoOrigen(urls) {
  const feeds = [];
  for (const u of urls) {
    try {
      const resp = await fetch(u, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
        },
      });
      const texto = await resp.text();
      if (resp.ok && texto.includes("BEGIN:VCALENDAR")) {
        feeds.push(texto);
      }
    } catch {
      // Ignorar error puntual
    }
  }
  return feeds;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "SALLENET_FETCH_ICS" && Array.isArray(message.urls)) {
    (async () => {
      const feeds = await descargarFeedsDesdeMismoOrigen(message.urls);
      sendResponse({ ok: feeds.length > 0, feeds });
    })();
    return true;
  }
});

// Si el usuario acaba de entrar en Sallenet, avisamos al Service Worker para sincronizar al instante
(async () => {
  try {
    await chrome.runtime.sendMessage({ type: "SALLENET_PAGE_OPENED" });
  } catch {
    // Ignorar si el SW no está activo aún
  }
})();

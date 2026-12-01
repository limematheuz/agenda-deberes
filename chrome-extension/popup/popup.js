const enabledToggle = document.getElementById("enabledToggle");
const statusCard = document.getElementById("statusCard");
const statusTitle = document.getElementById("statusTitle");
const statusDetail = document.getElementById("statusDetail");
const intervalSelect = document.getElementById("intervalSelect");
const icsInput = document.getElementById("icsInput");
const dawOnlyCheck = document.getElementById("dawOnlyCheck");
const syncNowBtn = document.getElementById("syncNowBtn");

function renderizarEstado(est) {
  enabledToggle.checked = est.enabled !== false;
  intervalSelect.value = String(est.intervalMinutes || 2);
  icsInput.value = est.icsUrl || "";
  dawOnlyCheck.checked = est.excluirDamAsix !== false;

  const tieneProblema = !est.icsUrl || est.lastStatus === "attention" || est.lastStatus === "error";
  statusCard.classList.toggle("is-warn", tieneProblema || est.enabled === false);

  if (est.enabled === false) {
    statusTitle.textContent = "Sincronización automática en pausa";
    statusDetail.textContent = "Activa el interruptor «Auto» arriba para actualizar sola cada pocos minutos.";
    return;
  }

  if (!est.icsUrl) {
    statusTitle.textContent = "Falta vincular el enlace .ics";
    statusDetail.textContent = "Abre CalendarAppio (se copiará solo) o pega abajo tu enlace .ics.";
    return;
  }

  if (est.lastStatus === "attention" || est.lastStatus === "error") {
    statusTitle.textContent = "Requiere atención";
    statusDetail.textContent = est.lastMessage || "Comprueba tu conexión o abre Sallenet una vez.";
    return;
  }

  const horaStr = est.lastSyncAt
    ? new Date(est.lastSyncAt).toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "pendiente";

  statusTitle.textContent = `Activa · revisando cada ${est.intervalMinutes || 2} min`;
  statusDetail.textContent = `${est.lastMessage || "Todo al día"} · Última revisión: ${horaStr}${
    est.hasSupabaseSession ? " · Conectada a tu nube" : ""
  }`;
}

async function cargarInicial() {
  const est = await chrome.runtime.sendMessage({ type: "CALENDARAPPIO_GET_STATE" });
  if (est) renderizarEstado(est);
}

enabledToggle.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: "CALENDARAPPIO_SET_OPTIONS",
    enabled: enabledToggle.checked,
  });
  if (resp) renderizarEstado(resp);
});

intervalSelect.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: "CALENDARAPPIO_SET_OPTIONS",
    intervalMinutes: Number(intervalSelect.value),
  });
  if (resp) renderizarEstado(resp);
});

dawOnlyCheck.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: "CALENDARAPPIO_SET_OPTIONS",
    excluirDamAsix: dawOnlyCheck.checked,
  });
  if (resp) renderizarEstado(resp);
});

icsInput.addEventListener("change", async () => {
  const resp = await chrome.runtime.sendMessage({
    type: "CALENDARAPPIO_SET_OPTIONS",
    icsUrl: icsInput.value.trim(),
  });
  if (resp) renderizarEstado(resp);
});

syncNowBtn.addEventListener("click", async () => {
  syncNowBtn.disabled = true;
  syncNowBtn.textContent = "Sincronizando…";
  try {
    if (icsInput.value.trim()) {
      const resp = await chrome.runtime.sendMessage({
        type: "CALENDARAPPIO_SET_OPTIONS",
        icsUrl: icsInput.value.trim(),
      });
      if (resp) renderizarEstado(resp);
    } else {
      const resp = await chrome.runtime.sendMessage({ type: "CALENDARAPPIO_FORCE_SYNC" });
      if (resp) renderizarEstado(resp);
    }
  } finally {
    syncNowBtn.disabled = false;
    syncNowBtn.textContent = "Sincronizar ahora";
  }
});

void cargarInicial();

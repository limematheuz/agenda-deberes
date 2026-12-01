// Edge Function (Deno) para descargar feeds iCalendar (.ics) evitando restricciones CORS del navegador.
// Para URLs de Moodle (export_execute.php), descarga tanto preset_time=custom (todo el curso)
// como preset_time=recentupcoming (ventana móvil perpetua) cuando están accesibles.
// Si el dominio de origen impone un reto interactivo de Cloudflare (HTTP 403 cf-mitigated: challenge),
// informa limpiamente al cliente para usar la descarga/carpeta local del navegador.
import { createClient } from "jsr:@supabase/supabase-js@2.118.0";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });

function construirUrlsMoodle(rawUrl: string): string[] {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
    if (!parsed.pathname.includes("export_execute.php")) return [parsed.toString()];

    const custom = new URL(parsed.toString());
    custom.searchParams.set("preset_time", "custom");

    const recent = new URL(parsed.toString());
    recent.searchParams.set("preset_time", "recentupcoming");

    return custom.toString() === recent.toString()
      ? [custom.toString()]
      : [custom.toString(), recent.toString()];
  } catch {
    return [];
  }
}

async function descargarTextoIcs(targetUrl: string): Promise<{
  ok: boolean;
  ics?: string;
  bloqueadoCloudflare?: boolean;
  status?: number;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
      },
      signal: controller.signal,
    });
    const texto = await res.text();
    const cfMitigated = res.headers.get("cf-mitigated") ?? "";
    const pareceReto =
      cfMitigated.includes("challenge") ||
      (res.status === 403 && (texto.includes("challenges.cloudflare.com") || texto.includes("Just a moment")));

    if (pareceReto) {
      return { ok: false, bloqueadoCloudflare: true, status: res.status };
    }
    if (!res.ok || !texto.includes("BEGIN:VCALENDAR")) {
      return { ok: false, status: res.status };
    }
    return { ok: true, ics: texto, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: CORS_HEADERS });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ ok: false, error: "Configuración del servidor incompleta." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ ok: false, error: "No autorizado" }, 401);

  const { data: authData, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !authData.user?.id) {
    return json({ ok: false, error: "Sesión no válida" }, 401);
  }

  let rawUrl = "";
  try {
    const body = await req.json();
    if (body && typeof body.url === "string") rawUrl = body.url.trim();
  } catch {
    return json({ ok: false, error: "Cuerpo JSON inválido" }, 400);
  }

  const urls = construirUrlsMoodle(rawUrl);
  if (!urls.length) {
    return json({ ok: false, error: "Introduce una URL http/https válida de calendario .ics." }, 400);
  }

  const bloquesIcs: string[] = [];
  let huboBloqueoCloudflare = false;
  let ultimoStatus = 0;

  for (const u of urls) {
    try {
      const r = await descargarTextoIcs(u);
      ultimoStatus = r.status ?? ultimoStatus;
      if (r.ok && r.ics) {
        bloquesIcs.push(r.ics);
      } else if (r.bloqueadoCloudflare) {
        huboBloqueoCloudflare = true;
        break;
      }
    } catch {
      // Ignorar fallo individual si la otra variante respondió
    }
  }

  if (bloquesIcs.length > 0) {
    return json({ ok: true, feeds: bloquesIcs });
  }

  if (huboBloqueoCloudflare) {
    return json({
      ok: false,
      bloqueadoCloudflare: true,
      error:
        "El firewall Cloudflare de tu escuela bloquea lecturas automáticas desde servidores en la nube (HTTP 403). Usa el botón «Descargar de Sallenet» y vincula tu carpeta de descargas para auto-importarlo al instante.",
    });
  }

  return json({
    ok: false,
    error: `No se pudo leer un calendario .ics válido desde esa URL${ultimoStatus ? ` (HTTP ${ultimoStatus})` : ""}.`,
  });
});

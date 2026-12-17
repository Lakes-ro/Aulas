// Envia Web Push (app fechado). Chamada só pelo banco (gatilho em notificacoes), com o cabeçalho x-segredo.
// As chaves VAPID e o segredo ficam na tabela segredos_push, que só o service_role lê: nada disso vai para o repositório.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const emBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const deBase64Url = (s: string) => {
  const p = s.replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(atob(p + "=".repeat((4 - (p.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

async function ler() {
  const { data, error } = await sb.from("segredos_push").select("chave, valor");
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r.chave, r.valor])) as Record<string, string>;
}

// Na primeira chamada gera o par VAPID dentro do próprio banco; depois só reutiliza
async function segredos() {
  let s = await ler();
  if (!s.vapid_public || !s.vapid_private) {
    const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", par.privateKey);
    const publica = new Uint8Array([4, ...deBase64Url(jwk.x!), ...deBase64Url(jwk.y!)]);
    const { error } = await sb.from("segredos_push").upsert(
      [{ chave: "vapid_public", valor: emBase64Url(publica) }, { chave: "vapid_private", valor: jwk.d! }],
      { onConflict: "chave", ignoreDuplicates: true },
    );
    if (error) throw error;
    s = await ler();
  }
  return s;
}

let pronto: Promise<Record<string, string>> | null = null;

Deno.serve(async (req) => {
  try {
    pronto ??= segredos().then((s) => {
      webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? Deno.env.get("SUPABASE_URL")!, s.vapid_public, s.vapid_private);
      return s;
    });
    const s = await pronto;
    if (!s.webhook || req.headers.get("x-segredo") !== s.webhook) return new Response("não autorizado", { status: 401 });

    const n = await req.json();
    const { data: inscricoes, error } = await sb.from("push_inscricoes").select("id, endpoint, p256dh, auth").eq("usuario_id", n.usuario_id);
    if (error) throw error;
    const carga = JSON.stringify({ id: n.id, titulo: n.titulo, corpo: n.corpo, destino: n.destino });
    let enviados = 0, falhas = 0, removidas = 0;
    await Promise.all((inscricoes ?? []).map(async (i) => {
      try {
        await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, carga, { TTL: 86400, urgency: "high" });
        enviados++;
      } catch (e) {
        // 404/410: o aparelho cancelou a inscrição
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await sb.from("push_inscricoes").delete().eq("id", i.id);
          removidas++;
        } else {
          falhas++;
          console.error("falha no push", e?.statusCode, e?.message);
        }
      }
    }));
    return Response.json({ enviados, falhas, removidas });
  } catch (e) {
    console.error(e);
    pronto = null;
    return new Response("erro interno", { status: 500 });
  }
});

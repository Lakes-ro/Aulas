import { sb, ok } from './supabaseClient.js';
import { esc, modal, comTrava, dataHora } from './ui.js';

// Avisos do sistema para professor e aluno:
// 1) app aberto: Realtime do Supabase, com som, vibração e aviso na tela;
// 2) app fechado: Web Push (Edge Function "enviar-push"), com o som e a vibração do próprio aparelho.
const $ = (s) => document.querySelector(s);
const sino = $('#btn-notif');
let usuario = null;
let canal = null;
let naoLidas = 0;
let ocultoDesde = 0;
let pendente = null;

const lerPref = (k) => { try { return localStorage.getItem(`notif-${k}`) !== '0'; } catch { return true; } };
const gravarPref = (k, v) => { try { localStorage.setItem(`notif-${k}`, v ? '1' : '0'); } catch { /* sem storage */ } };

// ---------- Som (Web Audio: sem arquivo, e o navegador só libera depois de um toque na tela)
let audio = null;
const destravar = () => {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume();
  } catch { /* sem áudio */ }
};
for (const evento of ['pointerdown', 'touchend', 'keydown']) addEventListener(evento, destravar, { passive: true });

function tocar() {
  if (!lerPref('som') || !audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  [[784, 0], [1047, 0.18], [1319, 0.36]].forEach(([freq, atraso]) => {
    const osc = audio.createOscillator();
    const ganho = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    ganho.gain.setValueAtTime(0.0001, t + atraso);
    ganho.gain.exponentialRampToValueAtTime(0.28, t + atraso + 0.02);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t + atraso + 0.45);
    osc.connect(ganho).connect(audio.destination);
    osc.start(t + atraso);
    osc.stop(t + atraso + 0.5);
  });
}

const vibrar = (padrao = [200, 100, 200, 100, 350]) => {
  if (lerPref('vibra') && navigator.vibrate) navigator.vibrate(padrao); // Android; o iPhone não oferece esta API
};

// ---------- Aviso na tela
const pilha = document.createElement('div');
pilha.id = 'avisos';
pilha.setAttribute('role', 'status');
pilha.setAttribute('aria-live', 'polite');
document.body.append(pilha);

export function ir(destino) {
  const [area, aba] = String(destino ?? '').split(':');
  if (area === 'p' || area === 'a') document.dispatchEvent(new CustomEvent('gc:ir', { detail: { area, aba } }));
}

function toast(n) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'aviso';
  b.innerHTML = `<strong>${esc(n.titulo)}</strong><span>${esc(n.corpo)}</span>`;
  b.onclick = () => {
    b.remove();
    ir(n.destino);
    sb.from('notificacoes').update({ lida: true }).eq('id', n.id).then(() => recontar()).catch(() => {});
  };
  pilha.append(b);
  while (pilha.children.length > 3) pilha.firstChild.remove();
  setTimeout(() => b.remove(), 8000);
}

// Com o app em segundo plano mas ainda vivo (e sem push), mostra o aviso do sistema
async function sistema(n) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  reg?.showNotification(n.titulo, {
    body: n.corpo, icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: n.id,
    data: { destino: n.destino ?? '' }, vibrate: [200, 100, 200, 100, 350],
  });
}

function mostrarContagem(n) {
  naoLidas = n;
  const c = sino.querySelector('.cont');
  c.textContent = n > 99 ? '99+' : n;
  c.hidden = !n;
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch { /* sem selo no ícone */ }
}

async function recontar() {
  const { count } = await sb.from('notificacoes').select('id', { count: 'exact', head: true }).eq('lida', false);
  mostrarContagem(count ?? 0);
}

function avisar(n, { somar = true } = {}) {
  if (somar) mostrarContagem(naoLidas + 1);
  tocar();
  vibrar();
  toast(n);
  sistema(n);
}

// ---------- Push com o app fechado
const suportaPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iosSemInstalar = () => (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
const paraBytes = (b64) => {
  const p = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};

async function inscrever() {
  const reg = await navigator.serviceWorker.ready;
  const chave = ok(await sb.rpc('chave_push_publica'));
  if (!chave) throw new Error('Os avisos ainda não foram configurados no servidor.');
  const opcoes = { userVisibleOnly: true, applicationServerKey: paraBytes(chave) };
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe(opcoes);
  const j = sub.toJSON();
  ok(await sb.rpc('registrar_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth }));
}

export async function ativarAvisos() {
  if (iosSemInstalar()) throw new Error('No iPhone/iPad, instale o app: toque em Compartilhar > Adicionar à Tela de Início e abra por lá para ativar os avisos.');
  if (!suportaPush()) throw new Error('Este navegador só avisa com o app aberto.');
  destravar();
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission !== 'granted') throw new Error('Permissão negada. Libere as notificações deste site nas configurações do navegador.');
  await inscrever();
}

// Ao sair da conta, o aparelho deixa de receber os avisos de quem estava logado
export async function desligarAvisos() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await sb.rpc('remover_push', { p_endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
  } catch { /* sair da conta nunca pode falhar por causa disso */ }
}

async function estadoPush() {
  if (iosSemInstalar()) return 'No iPhone/iPad, instale o app na Tela de Início para receber avisos com o app fechado.';
  if (!suportaPush()) return 'Este navegador só avisa com o app aberto.';
  if (Notification.permission === 'denied') return 'Bloqueado nas configurações do navegador. Libere as notificações deste site para receber avisos com o app fechado.';
  if (Notification.permission === 'granted') {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) return 'Avisos com o app fechado: ativados neste aparelho.';
  }
  return 'Avisos com o app fechado: desativados neste aparelho.';
}

// ---------- Painel do sino
async function abrirPainel() {
  let lista = [];
  let falha = '';
  try { lista = ok(await sb.from('notificacoes').select('*').order('criado_em', { ascending: false }).limit(30)); } catch (e) { falha = e.message; }
  const d = modal(`<h2>Notificações</h2>
    <div class="card">
      <label class="check"><input type="checkbox" id="n-som" ${lerPref('som') ? 'checked' : ''}>Som</label>
      <label class="check"><input type="checkbox" id="n-vibra" ${lerPref('vibra') ? 'checked' : ''}>Vibração</label>
      <p id="n-estado" class="suave" role="status"></p>
      <p class="suave">${navigator.vibrate ? '' : 'Este aparelho não vibra pelo navegador (iPhone): a vibração vem do sistema quando o aviso chega, conforme os Ajustes do aparelho. '}O som do aviso na tela toca depois que você tocar na tela uma vez.</p>
      <button type="button" id="n-ativar">Ativar avisos neste aparelho</button>
      <button type="button" id="n-testar" class="discreto">Enviar aviso de teste</button>
    </div>
    <h3>Recentes</h3>${falha ? `<p class="erro">${esc(falha)}</p>` : ''}
    ${lista.map((n) => `<button type="button" class="item-notif ${n.lida ? '' : 'nova'}" data-destino="${esc(n.destino ?? '')}">
      <strong>${esc(n.titulo)}</strong><span>${esc(n.corpo)}</span><small>${dataHora(n.criado_em)}</small></button>`).join('')
    || (falha ? '' : '<p class="suave">Nenhum aviso ainda.</p>')}`);
  d.dataset.menu = '1'; // fechar este painel não recarrega as telas
  const saida = d.querySelector('p[role="alert"]'); // o parágrafo de erro que o modal() sempre cria
  const estado = async () => { d.querySelector('#n-estado').textContent = await estadoPush(); };
  estado();
  d.querySelector('#n-som').onchange = (e) => { gravarPref('som', e.target.checked); destravar(); if (e.target.checked) tocar(); };
  d.querySelector('#n-vibra').onchange = (e) => { gravarPref('vibra', e.target.checked); if (e.target.checked) vibrar([120]); };
  const ativar = d.querySelector('#n-ativar');
  ativar.onclick = () => comTrava(ativar, saida, async () => { await ativarAvisos(); await estado(); });
  const testar = d.querySelector('#n-testar');
  testar.onclick = () => comTrava(testar, saida, async () => { destravar(); ok(await sb.rpc('testar_notificacao')); });
  d.addEventListener('click', (e) => {
    const item = e.target.closest('.item-notif');
    if (item) { d.close(); ir(item.dataset.destino); }
  });
  // Abrir o painel marca tudo como lido (as novas ficam destacadas só nesta abertura)
  if (lista.some((n) => !n.lida)) sb.from('notificacoes').update({ lida: true }).eq('lida', false).then(() => recontar()).catch(() => {});
}

sino.onclick = () => abrirPainel().catch((e) => console.warn(e));

// ---------- Ligação com o login
async function iniciar(user) {
  if (usuario?.id === user.id && canal) return;
  parar();
  usuario = user;
  sino.hidden = false;
  canal = sb.channel(`notif-${user.id}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `usuario_id=eq.${user.id}` },
      ({ new: n }) => avisar(n))
    .subscribe();
  await recontar().catch(() => {});
  if (suportaPush() && Notification.permission === 'granted') inscrever().catch(() => {});
  if (pendente) {
    const destino = pendente;
    pendente = null;
    setTimeout(() => ir(destino), 500);
  }
}

function parar() {
  if (canal) sb.removeChannel(canal);
  canal = null;
  usuario = null;
  sino.hidden = true;
  mostrarContagem(0);
}

// Toque na notificação com o app fechado: o service worker abre o app em "#ir=<destino>"
const abertura = location.hash.match(/^#ir=(.+)$/);
if (abertura) {
  pendente = decodeURIComponent(abertura[1]);
  history.replaceState(null, '', location.pathname + location.search);
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.tipo === 'ir') ir(e.data.destino); });

// Ao voltar para o app: atualiza o contador e, sem push ativo, avisa o que chegou enquanto ele estava suspenso
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { ocultoDesde = Date.now(); return; }
  if (!usuario) return;
  try {
    await recontar();
    if (ocultoDesde && !(suportaPush() && Notification.permission === 'granted')) {
      const novas = ok(await sb.from('notificacoes').select('*').eq('lida', false)
        .gt('criado_em', new Date(ocultoDesde).toISOString()).order('criado_em').limit(3));
      novas.forEach((n) => avisar(n, { somar: false }));
    }
  } catch { /* sem rede: tenta no próximo retorno */ }
});

sb.auth.onAuthStateChange((_evento, sessao) => {
  // fora do callback: o cliente do Supabase trava se aguardar chamadas aqui dentro
  setTimeout(() => (sessao ? iniciar(sessao.user) : parar()), 0);
});

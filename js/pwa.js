const $ = (s) => document.querySelector(s);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn);

const offline = () => { $('#offline').hidden = navigator.onLine; };
addEventListener('online', offline);
addEventListener('offline', offline);
offline();

const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let dispensado = false;
try { dispensado = localStorage.getItem('instalar-dispensado') === '1'; } catch { /* sem storage */ }
let convite = null;

function mostrar(texto, comBotao) {
  if (instalado || dispensado) return;
  $('#instalar-texto').textContent = texto;
  $('#btn-instalar').hidden = !comBotao;
  $('#instalar').hidden = false;
}

// Android / Chrome
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  convite = e;
  mostrar('Instale o app para abrir direto da tela inicial.', true);
});
addEventListener('appinstalled', () => { $('#instalar').hidden = true; });

$('#btn-instalar').onclick = async () => {
  if (!convite) return;
  const evento = convite;
  convite = null;
  $('#instalar').hidden = true;
  await evento.prompt();
};

$('#btn-dispensar').onclick = () => {
  dispensado = true;
  $('#instalar').hidden = true;
  try { localStorage.setItem('instalar-dispensado', '1'); } catch { /* sem storage */ }
};

// iPhone / iPad no Safari não têm prompt nativo
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (ios && !/crios|fxios|edgios/i.test(navigator.userAgent)) {
  mostrar('Para instalar: toque em Compartilhar > Adicionar à Tela de Início.', false);
}

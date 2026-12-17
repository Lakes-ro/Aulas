import { FUSO, OFFSET } from './config.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: FUSO });
// Valor de <input type="datetime-local"> sempre lido como horário da escola
export const paraISO = (local) => `${local}:00${OFFSET}`;

export function modal(html) {
  const d = document.createElement('dialog');
  d.innerHTML = `<button type="button" class="fechar" aria-label="Fechar">✕</button>${html}<p class="erro" role="alert"></p>`;
  d.querySelector('.fechar').onclick = () => d.close();
  d.addEventListener('close', () => setTimeout(() => d.remove(), 250)); // espera a animação de saída
  document.body.append(d);
  d.showModal();
  return d;
}

const ICONES = {
  resumo: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  agenda: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  pagamentos: 'M3 6h18v13H3zM3 10h18M7 15h4',
  duvidas: 'M4 5h16v11H10l-6 4z',
  tarefas: 'M6 4h12v17H6zM9 2h6v4H9zM9 13l2 2 4-4',
  alunos: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  escola: 'M3 10l9-6 9 6M5 10v10h14V10M10 20v-5h4v5',
  horarios: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  bloqueios: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
  instrumentos: 'M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  planos: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  ementas: 'M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z',
  exportar: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  mais: 'M5 12h.01M12 12h.01M19 12h.01',
};
const icone = (nome) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="${nome === 'mais' ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONES[nome]}"/></svg>`;

// Menu único: barra lateral no desktop, barra inferior no celular.
// Itens sem "principal" vão para o botão "Mais" (folha inferior) no celular.
// grupos: [{ titulo, itens: [{ id, rotulo, icone, principal }] }]
export function montarMenu(nav, grupos, inicial, aoEscolher) {
  const itens = grupos.flatMap((g) => g.itens);
  const extras = grupos.map((g) => ({ ...g, itens: g.itens.filter((i) => !i.principal) })).filter((g) => g.itens.length);
  const botao = (i, classe = '') => `<button type="button" data-item="${i.id}" class="${classe}">${icone(i.icone)}<span>${esc(i.rotulo)}</span><i class="cont" hidden></i></button>`;
  nav.innerHTML = grupos.map((g) => `<div class="grupo"><small>${esc(g.titulo)}</small>${g.itens.map((i) => botao(i, i.principal ? '' : 'extra')).join('')}</div>`).join('')
    + (extras.length ? `<button type="button" class="mais" aria-haspopup="dialog">${icone('mais')}<span>Mais</span></button>` : '');
  let atual = inicial;
  const marcar = (id) => {
    atual = id;
    nav.querySelectorAll('[data-item]').forEach((b) => (b.dataset.item === id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    const mais = nav.querySelector('.mais');
    if (mais) mais.classList.toggle('ativo', !itens.find((i) => i.id === id)?.principal);
  };
  const escolher = (id) => { marcar(id); aoEscolher(id); };
  nav.addEventListener('click', (e) => {
    if (e.target.closest('.mais')) {
      const d = modal(`<h2>Mais opções</h2>${extras.map((g) => `<h3 class="suave">${esc(g.titulo)}</h3><div class="lista-menu">${g.itens.map((i) => botao(i)).join('')}</div>`).join('')}`);
      d.dataset.menu = '1';
      d.querySelectorAll('[data-item]').forEach((b) => { if (b.dataset.item === atual) b.setAttribute('aria-current', 'page'); });
      d.addEventListener('click', (ev) => {
        const alvo = ev.target.closest('[data-item]');
        if (alvo) { d.close(); escolher(alvo.dataset.item); }
      });
      return;
    }
    const alvo = e.target.closest('[data-item]');
    if (alvo) escolher(alvo.dataset.item);
  });
  marcar(inicial);
  return {
    marcar,
    // Contador no item (ex.: pagamentos pendentes)
    contar(id, n) {
      nav.querySelectorAll(`[data-item="${id}"] .cont`).forEach((c) => { c.textContent = n; c.hidden = !n; });
      const mais = nav.querySelector('.mais');
      if (mais) {
        const fora = extras.flatMap((g) => g.itens).some((i) => nav.querySelector(`[data-item="${i.id}"] .cont`)?.hidden === false);
        mais.classList.toggle('com-aviso', fora);
      }
    },
  };
}

// Trava contra duplo clique e exibe o erro no próprio modal
export async function comTrava(botao, saida, acao) {
  if (botao.disabled) return;
  const texto = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Aguarde…';
  saida.textContent = '';
  try {
    await acao();
  } catch (e) {
    saida.textContent = e.message;
  } finally {
    botao.disabled = false;
    botao.textContent = texto;
  }
}

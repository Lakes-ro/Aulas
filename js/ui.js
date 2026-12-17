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

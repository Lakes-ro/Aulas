import { sb, ok } from './supabaseClient.js';
import { modal, comTrava } from './ui.js';

// Resolve true quando há sessão; false se a pessoa fechar o login
export async function exigirLogin() {
  const { session } = ok(await sb.auth.getSession());
  if (session) return true;
  return new Promise((resolve) => {
    const d = modal(`<h2>Entrar ou criar conta</h2>
      <form>
        <label>E-mail<input name="email" type="email" required autocomplete="email"></label>
        <label>Senha<span class="campo-senha"><input name="senha" type="password" minlength="6" required autocomplete="current-password">
          <button type="button" class="olho" aria-label="Mostrar senha" aria-pressed="false"></button></span></label>
        <label>Nome (só para criar conta)<input name="nome" autocomplete="name"></label>
        <label>WhatsApp<input name="whatsapp" inputmode="tel"></label>
        <button value="entrar">Entrar</button>
        <button value="criar">Criar conta</button>
      </form>`);
    const olho = d.querySelector('.olho');
    const campoSenha = d.querySelector('[name="senha"]');
    const ABERTO = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const FECHADO = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-7 0-11-7-11-7a19.8 19.8 0 0 1 5.06-5.94M9.9 4.24A10.7 10.7 0 0 1 12 5c7 0 11 7 11 7a19.7 19.7 0 0 1-3.17 4.19M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/></svg>';
    olho.innerHTML = ABERTO;
    olho.onclick = () => {
      const mostrar = campoSenha.type === 'password';
      campoSenha.type = mostrar ? 'text' : 'password';
      olho.innerHTML = mostrar ? FECHADO : ABERTO;
      olho.setAttribute('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha');
      olho.setAttribute('aria-pressed', String(mostrar));
    };
    let entrou = false;
    d.addEventListener('close', () => resolve(entrou));
    d.querySelector('form').onsubmit = (ev) => {
      ev.preventDefault();
      const botao = ev.submitter;
      const { email, senha, nome, whatsapp } = Object.fromEntries(new FormData(ev.target));
      comTrava(botao, d.querySelector('.erro'), async () => {
        const res = botao.value === 'criar'
          ? await sb.auth.signUp({ email, password: senha, options: { data: { nome, whatsapp } } })
          : await sb.auth.signInWithPassword({ email, password: senha });
        if (!ok(res).session) throw new Error('Confirme o e-mail que enviamos e depois clique em Entrar.');
        entrou = true;
        d.close();
      });
    };
  });
}

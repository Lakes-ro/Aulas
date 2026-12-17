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
        <label>Senha<input name="senha" type="password" minlength="6" required></label>
        <label>Nome (só para criar conta)<input name="nome" autocomplete="name"></label>
        <label>WhatsApp<input name="whatsapp" inputmode="tel"></label>
        <button value="entrar">Entrar</button>
        <button value="criar">Criar conta</button>
      </form>`);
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

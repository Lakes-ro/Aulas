import { sb, ok } from './supabaseClient.js';
import { modal, esc, moeda, comTrava } from './ui.js';
import { exigirLogin } from './auth.js';
import { abrirCheckout } from './checkout.js';

const aviso = document.querySelector('#aviso');

// slug: [tag, subtag, texto alternativo da foto em assets/]
const VITRINE = {
  teclado: ['Infantil &amp; Adulto', 'Iniciação rápida, todos os níveis', 'Teclado musical de cinco oitavas com painel iluminado em tom lilás'],
  violao: ['Mais Procurado', 'Infantil &amp; Adulto', 'Violão acústico de madeira clara cercado por notas musicais douradas'],
  ukulele: ['Ideal para Começar', 'Infantil e iniciante', 'Ukulele de madeira avermelhada sobre fundo azul-esverdeado'],
  violino: ['Técnica &amp; Expressividade', 'Do básico ao avançado', 'Violino e arco sobre fundo vinho com notas musicais'],
};

const NIVEIS = [['basico', 'Básico'], ['intermediario', 'Intermediário'], ['avancado', 'Avançado']];

async function detalhar(inst) {
  const [planos, ementas] = await Promise.all([
    sb.from('planos_ofertas').select('*').eq('ativo', true).or(`instrumento_id.is.null,instrumento_id.eq.${inst.id}`).order('preco').then(ok),
    sb.from('ementas_pedagogicas').select('nivel,faixa_etaria,titulo_modulo').eq('instrumento_id', inst.id).order('ordem').then(ok),
  ]);
  const trilha = (infantil) => NIVEIS.map(([nivel, rotulo]) => {
    const itens = ementas.filter((e) => e.nivel === nivel && (e.faixa_etaria === 'infantil') === infantil);
    return itens.length ? `<li><strong>${rotulo}:</strong> ${itens.map((e) => esc(e.titulo_modulo)).join(', ')}</li>` : '';
  }).join('') || '<li class="suave">Em preparação.</li>';
  const d = modal(`<h2>${esc(inst.nome)}</h2><p>${esc(inst.descricao_curta)}</p>
    <p><span class="selo">Infantil</span> <span class="selo">Infanto-juvenil</span> <span class="selo">Adulto</span></p>
    <div class="duas"><div>
      <h3>Trilha do básico ao avançado</h3><ul class="trilha">${trilha(false)}</ul>
      <h3>Plano infantil</h3><ul class="trilha">${trilha(true)}</ul>
    </div><div><h3>Planos</h3><form>
      ${planos.map((p, i) => `<label class="opcao"><input type="radio" name="plano" value="${i}" ${i === 0 ? 'checked' : ''}>
        <span><strong>${esc(p.nome)}</strong><small>${p.total_aulas} aula(s), ${esc(p.frequencia_texto)}</small></span><b>${moeda(p.preco)}</b></label>`).join('')
        || '<p class="suave">Nenhum plano disponível no momento.</p>'}
      <button ${planos.length ? '' : 'disabled'}>Escolher Horário &amp; Agendar</button></form></div></div>`);
  d.querySelector('form').onsubmit = (ev) => {
    ev.preventDefault();
    const plano = planos[new FormData(ev.target).get('plano')];
    comTrava(ev.submitter, d.querySelector('.erro'), async () => {
      if (await exigirLogin()) {
        d.close();
        abrirCheckout(inst, plano);
      }
    });
  };
}

try {
  const config = ok(await sb.from('configuracoes_sistema').select('nome_escola').single());
  document.title = config.nome_escola;
  document.querySelector('#nome-escola').textContent = config.nome_escola;
  const instrumentos = ok(await sb.from('instrumentos').select('*').eq('ativo', true));
  const posicao = (i) => Object.keys(VITRINE).indexOf(i.slug) >>> 0; // slugs sem identidade vão para o fim
  for (const inst of instrumentos.sort((x, y) => posicao(x) - posicao(y))) {
    const [tag, sub, alt] = VITRINE[inst.slug] ?? ['', '', ''];
    const card = document.createElement('article');
    card.className = 'instrumento';
    card.dataset.slug = inst.slug;
    card.innerHTML = `${alt ? `<img src="assets/${inst.slug}.jpg" alt="${alt}" width="800" height="600" loading="lazy" decoding="async">` : ''}
      ${tag ? `<span class="tag">${tag}</span>` : ''}<h3>${esc(inst.nome)}</h3><small>${sub}</small>
      <p>${esc(inst.descricao_curta)}</p><button type="button">Ver Trilha &amp; Planos →</button>`;
    card.onclick = () => detalhar(inst).catch((e) => { aviso.textContent = e.message; });
    document.querySelector('#vitrine').append(card);
  }
  const planos = ok(await sb.from('planos_ofertas').select('*').eq('ativo', true).order('preco'));
  document.querySelector('#lista-planos').innerHTML = planos.map((p) => `<div class="card"><h3>${esc(p.nome)}</h3>
    <b>${moeda(p.preco)}</b><p class="suave">${p.total_aulas} aula(s), ${esc(p.frequencia_texto)}</p>
    <a href="#instrumentos">Escolher instrumento</a></div>`).join('');
  aviso.textContent = '';
} catch (e) {
  aviso.textContent = `Não foi possível carregar. Verifique sua conexão. (${e.message})`;
}

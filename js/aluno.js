import { sb, ok } from './supabaseClient.js';
import { esc, moeda, dataHora, comTrava, modal, paraISO, montarMenu } from './ui.js';
import { FUSO } from './config.js';
import { exigirLogin } from './auth.js';
import { abrirPagamento, montarHorarios } from './checkout.js';
import { desligarAvisos } from './notificacoes.js';

const $ = (s) => document.querySelector(s);
const area = $('#area');
const conteudo = $('#conteudo');
const erro = $('#area-erro');
const STATUS = {
  confirmada: 'Confirmada', reservada_aguardando_pgto: 'Aguardando pagamento',
  pendente: 'Pendente', comprovante_enviado: 'Comprovante em análise', pago: 'Pago', cancelado: 'Cancelado',
};
let aba = 'aulas';
let contexto = '';
let dados = null;
let usuario = null;

const menu = montarMenu($('#menu-aluno'), [{ titulo: 'Minha área', itens: [
  { id: 'aulas', rotulo: 'Resumo', icone: 'resumo', principal: true },
  { id: 'financeiro', rotulo: 'Financeiro', icone: 'pagamentos', principal: true },
  { id: 'tarefas', rotulo: 'Tarefas', icone: 'tarefas', principal: true },
  { id: 'duvidas', rotulo: 'Dúvidas', icone: 'duvidas', principal: true },
] }], aba, (id) => {
  if (!dados) return;
  aba = id;
  desenhar();
  window.scrollTo({ top: 0 });
});

// Formatos: checklist_itens [{texto, feito}] · materiais_anexos [{nome, path}] ou [{nome, url}]
async function prepararAnexo(a) {
  if (!a.path) return { ...a, ver: /^https:\/\//.test(a.url ?? '') ? a.url : null };
  const bucket = sb.storage.from('materiais-pdf');
  const [ver, baixar] = await Promise.all([
    bucket.createSignedUrl(a.path, 3600),
    bucket.createSignedUrl(a.path, 3600, { download: true }),
  ]);
  return { ...a, ver: ver.data?.signedUrl, baixar: baixar.data?.signedUrl };
}

async function carregar() {
  // Filtro explícito: o professor enxerga todos os registros pela RLS
  const meus = (tabela, campos = '*') => sb.from(tabela).select(campos).eq('aluno_id', usuario.id);
  const [matriculas, sessoes, pagamentos, tarefas, duvidas] = await Promise.all([
    meus('matriculas_aluno', '*, instrumentos(nome, duracao_padrao_min)').then(ok),
    meus('sessoes_aula', '*, instrumentos(nome)').order('data_hora_inicio').then(ok),
    meus('pagamentos', '*, matriculas_aluno(instrumentos(nome), planos_ofertas(nome))')
      .order('criado_em', { ascending: false }).then(ok),
    meus('tarefas_casa').order('criado_em', { ascending: false }).then(ok),
    meus('duvidas_aluno').order('criado_em', { ascending: false }).then(ok),
  ]);
  await Promise.all(tarefas.map(async (t) => { t.anexos = await Promise.all(t.materiais_anexos.map(prepararAnexo)); }));
  return { matriculas, sessoes, pagamentos, tarefas, duvidas };
}

// Sem sessão: nova aula pela matrícula. Com sessão: reagendamento.
function abrirAgendamento(matriculaId, sessaoId, duracao) {
  const d = modal(`<h2>${sessaoId ? 'Reagendar aula' : 'Agendar aula'}</h2><form>
    <div id="horarios"></div>
    ${sessaoId ? '' : '<label>Modalidade<select name="modalidade"><option value="presencial">Presencial</option><option value="online">Online</option></select></label>'}
    <button>Confirmar</button></form>`);
  montarHorarios(d.querySelector('#horarios'), duracao);
  d.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    comTrava(e.submitter, d.querySelector('.erro'), async () => {
      if (!f.inicio) throw new Error('Escolha uma data e um horário livre.');
      ok(sessaoId
        ? await sb.rpc('reagendar_aula', { p_sessao: sessaoId, p_novo_inicio: paraISO(f.inicio) })
        : await sb.rpc('reservar_aula', { p_matricula: matriculaId, p_inicio: paraISO(f.inicio), p_modalidade: f.modalidade }));
      d.close();
    });
  };
}

function agendamentos(hoje) {
  const futuras = dados.sessoes.filter((s) => s.status_aula === 'confirmada' && new Date(s.data_hora_inicio) > new Date());
  const cards = dados.matriculas.filter((m) => m.status === 'ativa' && !(m.data_expiracao < hoje && m.data_expiracao)).map((m) => {
    const livres = m.aulas_restantes - dados.sessoes.filter((s) => s.matricula_id === m.id && s.status_aula === 'confirmada').length;
    if (livres < 1) return '';
    const repor = dados.sessoes.some((s) => s.matricula_id === m.id && s.status_aula === 'cancelada_professor');
    return `<div class="card">${esc(m.instrumentos?.nome)}: ${livres} aula(s) a agendar
      ${repor ? '<p>Houve cancelamento pelo professor. O crédito foi mantido para reposição.</p>' : ''}
      <button data-agendar="${m.id}" data-dur="${m.instrumentos?.duracao_padrao_min ?? 50}">Agendar aula</button></div>`;
  }).join('');
  return `${cards}${futuras.length ? '<h2>Aulas marcadas</h2>' : ''}${futuras.map((s) => `<div class="card">
    ${esc(s.instrumentos?.nome)} · ${dataHora(s.data_hora_inicio)}<button data-reagendar="${s.id}" data-dur="${(new Date(s.data_hora_fim) - new Date(s.data_hora_inicio)) / 6e4}">Reagendar</button></div>`).join('')}`;
}

function telaAulas() {
  const proxima = dados.sessoes.find((s) => ['confirmada', 'reservada_aguardando_pgto'].includes(s.status_aula)
    && new Date(s.data_hora_fim) > new Date());
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: FUSO });
  const saldos = {};
  for (const m of dados.matriculas) {
    if (m.status !== 'ativa' || (m.data_expiracao && m.data_expiracao < hoje)) continue;
    const nome = m.instrumentos?.nome ?? 'Instrumento';
    saldos[nome] = (saldos[nome] ?? 0) + m.aulas_restantes;
  }
  return `<div class="card"><h2>Próxima aula</h2>${proxima
    ? `<p>${esc(proxima.instrumentos?.nome)} · ${dataHora(proxima.data_hora_inicio)} · ${esc(proxima.modalidade)}</p>
       <span class="selo s-${proxima.status_aula}">${STATUS[proxima.status_aula]}</span>`
    : '<p class="suave">Nenhuma aula agendada.</p>'}</div>
    ${agendamentos(hoje)}
    <h2>Saldo por instrumento</h2>${Object.entries(saldos).map(([nome, n]) => `<div class="card ${n === 1 ? 'destaque' : ''}">
      <strong>${esc(nome)}</strong>: ${n} aula(s)
      ${n === 1 ? '<p class="erro">Resta apenas 1 aula. Renove seu plano na tela Início.</p>' : ''}</div>`).join('')
      || '<p class="suave">Sem plano ativo.</p>'}`;
}

function telaFinanceiro() {
  const aberto = (p) => ['pendente', 'comprovante_enviado'].includes(p.status);
  const card = (p) => `<div class="card ${aberto(p) ? 'destaque' : ''}">
    <strong>${esc(p.matriculas_aluno?.planos_ofertas?.nome ?? 'Plano')}</strong> · ${esc(p.matriculas_aluno?.instrumentos?.nome)}<br>
    ${moeda(p.valor)} · ${p.metodo === 'pix' ? 'Pix' : 'Dinheiro'} · ${dataHora(p.criado_em)}<br>
    <span class="selo s-${p.status}">${STATUS[p.status]}</span>
    ${aberto(p) && p.metodo === 'pix' ? `<button data-pagar="${p.id}">Pagar ou enviar comprovante</button>` : ''}</div>`;
  const pendentes = dados.pagamentos.filter(aberto);
  const historico = dados.pagamentos.filter((p) => !aberto(p));
  return `<h2>Pendências</h2>${pendentes.map(card).join('') || '<p class="suave">Nada pendente.</p>'}
    <h2>Histórico</h2>${historico.map(card).join('') || '<p class="suave">Sem histórico.</p>'}`;
}

function cardTarefa(t) {
  return `<div class="card"><h3>${esc(t.titulo)}</h3>
    ${t.checklist_itens.map((item, i) => `<label class="check">
      <input type="checkbox" data-tarefa="${t.id}" data-i="${i}" ${item.feito ? 'checked' : ''}>${esc(item.texto)}</label>`).join('')}
    ${t.anexos.map((a) => `<p>${esc(a.nome)}: ${a.ver
      ? `<a href="${esc(a.ver)}" target="_blank" rel="noopener">Abrir</a>${a.baixar ? ` · <a href="${esc(a.baixar)}">Baixar</a>` : ''}`
      : 'indisponível'}</p>`).join('')}
    <button data-dificuldade="${t.id}">${t.dificuldade_sinalizada ? 'Perguntar sobre esta tarefa' : 'Tive dificuldade'}</button></div>`;
}

function telaTarefas() {
  const [atual, ...antigas] = dados.tarefas;
  if (!atual) return '<p class="suave">Nenhuma tarefa por enquanto.</p>';
  return `<h2>Tarefa da semana</h2>${cardTarefa(atual)}
    ${antigas.length ? `<details><summary>Tarefas anteriores</summary>${antigas.map(cardTarefa).join('')}</details>` : ''}`;
}

function telaDuvidas() {
  const opcao = (valor, texto) => `<option value="${valor}" ${valor === contexto ? 'selected' : ''}>${esc(texto)}</option>`;
  const opcoes = dados.tarefas.map((t) => opcao(`t:${t.id}`, `Tarefa: ${t.titulo}`)).join('')
    + dados.sessoes.map((s) => opcao(`s:${s.id}`, `Aula: ${s.instrumentos?.nome ?? ''} ${dataHora(s.data_hora_inicio)}`)).join('');
  const sobre = (d) => dados.tarefas.find((t) => t.id === d.tarefa_id)?.titulo
    ?? dados.sessoes.filter((s) => s.id === d.sessao_aula_id).map((s) => `Aula de ${dataHora(s.data_hora_inicio)}`)[0] ?? '';
  return `${opcoes ? `<form class="card">
      <label>Sobre<select name="contexto" required>${opcoes}</select></label>
      <label>Sua dúvida<textarea name="pergunta" rows="3" maxlength="1000" required></textarea></label>
      <button>Enviar dúvida</button></form>` : '<p class="suave">Agende uma aula para enviar dúvidas.</p>'}
    ${dados.duvidas.map((d) => `<div class="card"><small>${esc(sobre(d))}</small><p>${esc(d.pergunta)}</p>
      ${d.resposta_professor ? `<p><strong>Professor:</strong> ${esc(d.resposta_professor)}</p>`
        : '<span class="selo">Aguardando resposta</span>'}</div>`).join('')}`;
}

function desenhar() {
  const resumo = () => `<div class="duas"><div>${telaAulas()}</div><div>${telaTarefas()}</div></div>`;
  const telas = { aulas: resumo, financeiro: telaFinanceiro, tarefas: telaTarefas, duvidas: telaDuvidas };
  conteudo.innerHTML = telas[aba]();
  menu.marcar(aba);
}

async function atualizar() {
  erro.textContent = '';
  try {
    dados = await carregar();
    const n = dados.pagamentos.filter((p) => ['pendente', 'comprovante_enviado'].includes(p.status)).length;
    $('#conta-badge').textContent = n;
    $('#conta-badge').hidden = !n;
    menu.contar('financeiro', n);
    desenhar();
  } catch (e) {
    erro.textContent = `Não foi possível carregar sua área. (${e.message})`;
  }
}

$('#nav-area').onclick = async () => {
  try {
    if (!(await exigirLogin())) return;
    usuario = ok(await sb.auth.getUser()).user;
    $('#inicio').hidden = true;
    area.hidden = false;
    if (!dados) conteudo.textContent = 'Carregando…';
    await atualizar();
  } catch (e) {
    erro.textContent = e.message;
  }
};
$('#nav-inicio').onclick = () => { area.hidden = true; $('#inicio').hidden = false; };
// Toque num aviso (sino, aviso na tela ou notificação do sistema) leva à tela certa
document.addEventListener('gc:ir', (e) => {
  if (e.detail.area !== 'a') return;
  if (['aulas', 'financeiro', 'tarefas', 'duvidas'].includes(e.detail.aba)) aba = e.detail.aba;
  $('#nav-area').click();
});
$('#sair').onclick = () => comTrava($('#sair'), erro, async () => {
  await desligarAvisos();
  const { error } = await sb.auth.signOut();
  if (error) throw error;
  location.reload();
});
// Recarrega após fechar o modal de pagamento (o menu "Mais" não recarrega nada)
document.addEventListener('close', (e) => { if (!area.hidden && !e.target.dataset?.menu) atualizar(); }, true);

conteudo.addEventListener('click', (e) => {
  const { pagar, dificuldade, agendar, reagendar, dur } = e.target.dataset;
  if (agendar) abrirAgendamento(agendar, null, Number(dur));
  if (reagendar) abrirAgendamento(null, reagendar, Number(dur));
  if (pagar) comTrava(e.target, erro, () => abrirPagamento(pagar));
  if (dificuldade) comTrava(e.target, erro, async () => {
    const t = dados.tarefas.find((x) => x.id === dificuldade);
    ok(await sb.rpc('sinalizar_tarefa', { p_tarefa: t.id, p_checklist: t.checklist_itens, p_dificuldade: true }));
    t.dificuldade_sinalizada = true;
    contexto = `t:${t.id}`;
    aba = 'duvidas';
    desenhar();
  });
});

conteudo.addEventListener('change', async (e) => {
  const caixa = e.target;
  if (!caixa.dataset.tarefa) return;
  const t = dados.tarefas.find((x) => x.id === caixa.dataset.tarefa);
  const itens = t.checklist_itens.map((item, i) => (i === Number(caixa.dataset.i) ? { ...item, feito: caixa.checked } : item));
  const caixas = conteudo.querySelectorAll('input[type="checkbox"]');
  caixas.forEach((c) => { c.disabled = true; });
  erro.textContent = '';
  try {
    ok(await sb.rpc('sinalizar_tarefa', { p_tarefa: t.id, p_checklist: itens, p_dificuldade: t.dificuldade_sinalizada }));
    t.checklist_itens = itens;
  } catch (falha) {
    caixa.checked = !caixa.checked;
    erro.textContent = falha.message;
  } finally {
    caixas.forEach((c) => { c.disabled = false; });
  }
});

conteudo.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  comTrava(e.submitter, erro, async () => {
    const [tipo, id] = form.elements.contexto.value.split(':');
    ok(await sb.from('duvidas_aluno').insert({
      aluno_id: usuario.id,
      pergunta: form.elements.pergunta.value.trim(),
      tarefa_id: tipo === 't' ? id : null,
      sessao_aula_id: tipo === 's' ? id : null,
    }));
    contexto = '';
    await atualizar();
  });
});

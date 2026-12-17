import { sb, ok } from './supabaseClient.js';
import { esc, moeda, dataHora, comTrava, modal, montarMenu } from './ui.js';
import { FUSO, OFFSET } from './config.js';
import { telaCadastros, telaExportar, telaAlunos, CONFIG } from './admin.js';

const $ = (s) => document.querySelector(s);
const painel = $('#painel');
const conteudo = $('#painel-conteudo');
const erro = $('#painel-erro');
let aba = 'resumo';
let semana = 0;
let sessoes = [];

const GRUPOS = [
  { titulo: 'Visão geral', itens: [{ id: 'resumo', rotulo: 'Resumo', icone: 'resumo', principal: true }] },
  { titulo: 'Operação', itens: [
    { id: 'agenda', rotulo: 'Agenda', icone: 'agenda', principal: true },
    { id: 'financeiro', rotulo: 'Pagamentos', icone: 'pagamentos', principal: true },
    { id: 'duvidas', rotulo: 'Dúvidas', icone: 'duvidas', principal: true },
    { id: 'alunos', rotulo: 'Alunos', icone: 'alunos' },
  ] },
  { titulo: 'Configuração', itens: [
    { id: 'escola', rotulo: 'Escola e Pix', icone: 'escola' },
    { id: 'horarios', rotulo: 'Horários', icone: 'horarios' },
    { id: 'bloqueios', rotulo: 'Bloqueios', icone: 'bloqueios' },
    { id: 'instrumentos', rotulo: 'Instrumentos', icone: 'instrumentos' },
    { id: 'planos', rotulo: 'Planos e preços', icone: 'planos' },
    { id: 'ementas', rotulo: 'Ementas', icone: 'ementas' },
  ] },
  { titulo: 'Relatórios', itens: [{ id: 'exportar', rotulo: 'Exportar dados', icone: 'exportar' }] },
];
const ir = (id) => { aba = id; conteudo.textContent = 'Carregando…'; window.scrollTo({ top: 0 }); desenhar(); };
const menu = montarMenu($('#menu-prof'), GRUPOS, aba, ir);

const diaDe = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: FUSO });

function limites() {
  const d = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: FUSO })}T12:00:00${OFFSET}`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + semana * 7);
  const inicio = new Date(`${d.toISOString().slice(0, 10)}T00:00:00${OFFSET}`);
  return [inicio, new Date(inicio.getTime() + 7 * 864e5)];
}

const pendentes = async () => ok(await sb.from('pagamentos').select('*, perfis(nome)')
  .in('status', ['pendente', 'comprovante_enviado']).order('criado_em'));

const botoesPagamento = (p) => `<button data-acao="pagar" data-id="${p.id}">Confirmar ${p.metodo === 'pix' ? 'Pix' : 'Dinheiro'} (${moeda(p.valor)})</button>
  <button data-acao="recusar" data-id="${p.id}">Recusar pagamento</button>`;

// Visão geral: o que falta configurar e o que pede atenção agora
async function resumo() {
  const agora = new Date();
  const [cfg, horarios, instrumentos, planos, pagamentos, abertas, proximas, alunos] = await Promise.all([
    sb.from('configuracoes_sistema').select('*').eq('id', 1).maybeSingle().then(ok),
    sb.from('disponibilidade_professor').select('id').eq('ativo', true).limit(1).then(ok),
    sb.from('instrumentos').select('id').eq('ativo', true).limit(1).then(ok),
    sb.from('planos_ofertas').select('id').eq('ativo', true).limit(1).then(ok),
    pendentes(),
    sb.from('duvidas_aluno').select('id').eq('status', 'aberta').then(ok),
    sb.from('sessoes_aula').select('*, perfis(nome), instrumentos(nome)').in('status_aula', ['confirmada', 'reservada_aguardando_pgto'])
      .gte('data_hora_fim', agora.toISOString()).lt('data_hora_inicio', new Date(agora.getTime() + 7 * 864e5).toISOString())
      .order('data_hora_inicio').then(ok),
    sb.from('perfis').select('id').eq('papel', 'aluno').then(ok),
  ]);
  const passos = [
    [Boolean(cfg?.chave_pix && cfg?.nome_beneficiario_pix && cfg?.cidade_pix), 'Pix configurado (chave, beneficiário e cidade)', 'escola'],
    [horarios.length > 0, 'Horários de atendimento cadastrados', 'horarios'],
    [instrumentos.length > 0, 'Pelo menos um instrumento ativo', 'instrumentos'],
    [planos.length > 0, 'Pelo menos um plano ativo', 'planos'],
  ];
  const feitos = passos.filter(([feito]) => feito).length;
  const checklist = feitos === passos.length
    ? '<div class="card"><strong class="feito-ok">✓ Tudo configurado.</strong> <span class="suave">A escola está pronta para receber alunos.</span></div>'
    : `<div class="card destaque"><h3>Antes de abrir para alunos (${feitos} de ${passos.length})</h3><ul class="tarefas-config">${passos.map(([feito, texto, destino]) => `
      <li><span class="${feito ? 'feito-ok' : 'falta'}" aria-hidden="true">${feito ? '✓' : '○'}</span><span>${esc(texto)}<span class="sr"> ${feito ? 'feito' : 'pendente'}</span></span>
      ${feito ? '' : `<button type="button" data-ir="${destino}">Configurar</button>`}</li>`).join('')}</ul></div>`;
  const numero = (n, texto, destino, alerta) => `<button type="button" data-ir="${destino}" class="${alerta && n ? 'alerta' : ''}"><b>${n}</b>${texto}</button>`;
  return `<h2>Resumo</h2>${checklist}
    <div class="resumo">${numero(pagamentos.length, 'Pagamentos a confirmar', 'financeiro', true)}${numero(abertas.length, 'Dúvidas abertas', 'duvidas', true)}
    ${numero(proximas.length, 'Aulas nos próximos 7 dias', 'agenda')}${numero(alunos.length, 'Alunos cadastrados', 'alunos')}</div>
    <h2>Próximas aulas</h2>${proximas.slice(0, 5).map((s) => `<div class="card"><strong>${dataHora(s.data_hora_inicio)}</strong><br>
      ${esc(s.perfis?.nome)} · ${esc(s.instrumentos?.nome)} · <span class="selo s-${s.status_aula}">${esc(s.status_aula.replaceAll('_', ' '))}</span></div>`).join('')
    || '<p class="suave">Nenhuma aula marcada para os próximos 7 dias.</p>'}`;
}

// Contadores do menu (pagamentos e dúvidas pendentes)
async function contagens() {
  try {
    const [pagamentos, duvidas] = await Promise.all([
      sb.from('pagamentos').select('id').in('status', ['pendente', 'comprovante_enviado']).then(ok),
      sb.from('duvidas_aluno').select('id').eq('status', 'aberta').then(ok),
    ]);
    menu.contar('financeiro', pagamentos.length);
    menu.contar('duvidas', duvidas.length);
  } catch { /* contadores são opcionais */ }
}

async function agenda() {
  const [de, ate] = limites();
  const [lista, pagamentos] = await Promise.all([
    sb.from('sessoes_aula').select('*, perfis(nome), instrumentos(nome)')
      .gte('data_hora_inicio', de.toISOString()).lt('data_hora_inicio', ate.toISOString()).order('data_hora_inicio').then(ok),
    pendentes(),
  ]);
  sessoes = lista;
  const encerrar = (s, status, texto) => `<button data-acao="encerrar" data-id="${s.id}" data-status="${status}">${texto}</button>`;
  const dias = Array.from({ length: 7 }, (_, i) => new Date(de.getTime() + i * 864e5));
  const doDia = (dia) => lista.filter((s) => diaDe(s.data_hora_inicio) === diaDe(dia));
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: FUSO });
  let sel = dias.findIndex((d) => diaDe(d) === hoje);
  if (sel < 0) sel = Math.max(0, dias.findIndex((d) => doDia(d).length));
  const curto = (d, o) => d.toLocaleDateString('pt-BR', { timeZone: FUSO, ...o });
  const fim = new Date(ate.getTime() - 864e5);
  const intervalo = `${curto(de, { day: 'numeric' })}${curto(de, { month: 'short' }) === curto(fim, { month: 'short' }) ? '' : ' ' + curto(de, { month: 'short' }).replace('.', '')} – ${curto(fim, { day: 'numeric', month: 'short' }).replace('.', '')}`;
  const cartao = (s) => {
    const pg = pagamentos.find((p) => p.matricula_id === s.matricula_id);
    const ativa = ['confirmada', 'reservada_aguardando_pgto'].includes(s.status_aula);
    return `<div class="card aula"><div class="aula-topo"><strong class="hora">${curto(new Date(s.data_hora_inicio), { hour: '2-digit', minute: '2-digit' })}</strong>
      <span class="selo s-${s.status_aula}">${esc(s.status_aula.replaceAll('_', ' '))}</span></div>
      <div>${esc(s.perfis?.nome)}</div><div class="suave">${esc(s.instrumentos?.nome)} · ${esc(s.modalidade)}</div>
      ${s.status_aula === 'cancelada_professor' ? '<p class="suave">Crédito mantido: aguardando reposição.</p>' : ''}
      <div class="acoes">${pg ? botoesPagamento(pg) : ''}
      ${s.status_aula === 'confirmada' ? encerrar(s, 'concluida', 'Concluir') + encerrar(s, 'falta_sem_reposicao', 'Falta') : ''}
      ${ativa ? encerrar(s, 'cancelada_professor', 'Cancelar aula') : ''}
      <button data-acao="registrar" data-id="${s.id}">Registro e tarefa</button></div></div>`;
  };
  return `<div class="semana-nav"><button data-acao="semana" data-id="-1" aria-label="Semana anterior">‹</button>
    <div class="semana-titulo"><strong>${intervalo}</strong><span class="suave">${curto(de, { year: 'numeric' })}</span></div>
    <button data-acao="semana" data-id="1" aria-label="Próxima semana">›</button>
    ${semana === 0 ? '' : '<button data-acao="hoje" class="discreto">Hoje</button>'}</div>
    <div class="faixa-dias" role="tablist">${dias.map((d, i) => `<button type="button" role="tab" data-dia="${i}" class="${i === sel ? 'ativo' : ''}${diaDe(d) === hoje ? ' hoje' : ''}" aria-selected="${i === sel}">
      <small>${curto(d, { weekday: 'short' }).replace('.', '')}</small><b>${curto(d, { day: '2-digit' })}</b><i class="${doDia(d).length ? 'tem' : ''}">${doDia(d).length || ''}</i></button>`).join('')}</div>
    <div class="semana">${dias.map((d, i) => `<section class="${i === sel ? 'ativo' : ''}" data-secao="${i}"><h3>${curto(d, { weekday: 'long', day: '2-digit', month: '2-digit' })}</h3>
      ${doDia(d).map(cartao).join('') || '<p class="suave vazio">Sem aulas neste dia.</p>'}</section>`).join('')}</div>`;
}

async function financeiro() {
  const lista = await pendentes();
  await Promise.all(lista.filter((p) => p.comprovante_url).map(async (p) => {
    p.link = (await sb.storage.from('comprovantes-pix').createSignedUrl(p.comprovante_url, 3600)).data?.signedUrl;
  }));
  return `<h2>Pagamentos pendentes</h2>` + lista.map((p) => `<div class="card destaque">${esc(p.perfis?.nome)} · ${dataHora(p.criado_em)}
    ${p.link ? `<br><a href="${esc(p.link)}" target="_blank" rel="noopener">Ver comprovante</a>` : ''}
    ${botoesPagamento(p)}</div>`).join('') || '<p class="suave">Nada pendente.</p>';
}

async function duvidas() {
  const [abertas, dificeis] = await Promise.all([
    sb.from('duvidas_aluno').select('*, perfis(nome), tarefas_casa(titulo)').eq('status', 'aberta').order('criado_em').then(ok),
    sb.from('tarefas_casa').select('titulo, perfis(nome)').eq('dificuldade_sinalizada', true)
      .order('criado_em', { ascending: false }).limit(20).then(ok),
  ]);
  return `<h2>Dúvidas abertas</h2>${abertas.map((d) => `<form class="card" data-id="${d.id}">
      <strong>${esc(d.perfis?.nome)}</strong> <small>${esc(d.tarefas_casa?.titulo ?? 'Sobre uma aula')}</small><p>${esc(d.pergunta)}</p>
      <label>Resposta<textarea name="resposta" rows="3" required></textarea></label><button>Responder</button></form>`).join('')
    || '<p class="suave">Nenhuma dúvida aberta.</p>'}
    <h2>Tarefas com dificuldade</h2>${dificeis.map((t) => `<p>${esc(t.perfis?.nome)}: ${esc(t.titulo)}</p>`).join('')
    || '<p class="suave">Nenhuma.</p>'}`;
}

async function registrar(s) {
  const nota = ok(await sb.from('anotacoes_aula').select('*').eq('sessao_aula_id', s.id).maybeSingle());
  const d = modal(`<h2>${esc(s.perfis?.nome)}</h2>
    <ol>${s.roteiro_aula.map((b) => `<li><strong>${esc(b.titulo)}</strong> (${esc(b.minutos)} min): ${esc(b.atividades)}</li>`).join('')}</ol>
    <label>Anotações privadas<textarea id="nota" rows="4">${esc(nota?.anotacoes_professor)}</textarea></label>
    <button id="salvar">Salvar anotações</button>
    <h3>Nova tarefa</h3>
    <label>Título<input id="titulo"></label>
    <label>Checklist (um item por linha)<textarea id="itens" rows="3"></textarea></label>
    <label>PDF (até 10 MB)<input id="pdf" type="file" accept="application/pdf"></label>
    <button id="enviar">Enviar tarefa</button><p id="retorno" role="status"></p>`);
  const q = (seletor) => d.querySelector(seletor);
  const acao = (botao, fn) => { botao.onclick = () => comTrava(botao, q('.erro'), fn); };
  acao(q('#salvar'), async () => {
    ok(await sb.from('anotacoes_aula').upsert({ sessao_aula_id: s.id, anotacoes_professor: q('#nota').value, atualizado_em: new Date().toISOString() }));
    q('#retorno').textContent = 'Anotações salvas.';
  });
  acao(q('#enviar'), async () => {
    const titulo = q('#titulo').value.trim();
    const arquivo = q('#pdf').files[0];
    if (!titulo) throw new Error('Informe o título.');
    if (arquivo && (arquivo.type !== 'application/pdf' || arquivo.size > 10485760)) throw new Error('Envie um PDF de até 10 MB.');
    const anexos = [];
    if (arquivo) {
      const path = `${s.aluno_id}/${Date.now()}.pdf`;
      ok(await sb.storage.from('materiais-pdf').upload(path, arquivo));
      anexos.push({ nome: arquivo.name, path });
    }
    ok(await sb.from('tarefas_casa').insert({
      sessao_aula_id: s.id, aluno_id: s.aluno_id, titulo, materiais_anexos: anexos,
      checklist_itens: q('#itens').value.split('\n').map((t) => t.trim()).filter(Boolean).map((texto) => ({ texto, feito: false })),
    }));
    q('#titulo').value = q('#itens').value = q('#pdf').value = '';
    q('#retorno').textContent = 'Tarefa enviada.';
  });
}

async function desenhar() {
  erro.textContent = '';
  menu.marcar(aba);
  const atual = aba;
  try {
    if (CONFIG[atual]) await telaCadastros(conteudo, erro, CONFIG[atual]);
    else if (atual === 'alunos') await telaAlunos(conteudo, erro);
    else if (atual === 'exportar') telaExportar(conteudo, erro);
    else {
      const html = await { resumo, agenda, financeiro, duvidas }[atual]();
      if (atual === aba) conteudo.innerHTML = html;
    }
  } catch (e) {
    erro.textContent = e.message;
  }
  contagens();
}

conteudo.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-dia]');
  if (chip) {
    conteudo.querySelectorAll('[data-dia]').forEach((c) => { const on = c === chip; c.classList.toggle('ativo', on); c.setAttribute('aria-selected', on); });
    conteudo.querySelectorAll('[data-secao]').forEach((x) => x.classList.toggle('ativo', x.dataset.secao === chip.dataset.dia));
    return;
  }
  const destino = e.target.closest('[data-ir]');
  if (destino) { ir(destino.dataset.ir); return; }
  const { acao, id, status } = e.target.dataset;
  if (!acao) return;
  if (acao === 'semana') { semana += Number(id); desenhar(); return; }
  if (acao === 'hoje') { semana = 0; desenhar(); return; }
  comTrava(e.target, erro, async () => {
    if (acao === 'registrar') return registrar(sessoes.find((s) => s.id === id));
    if (!confirm(`Confirmar a ação "${e.target.closest('button').dataset.status ?? acao}"?`)) return;
    ok(acao === 'encerrar'
      ? await sb.rpc('encerrar_aula', { p_sessao: id, p_status: status })
      : await sb.rpc('decidir_pagamento', { p_pagamento: id, p_aprovar: acao === 'pagar' }));
    await desenhar();
  });
});

conteudo.addEventListener('submit', (e) => {
  if (aba !== 'duvidas') return;
  e.preventDefault();
  comTrava(e.submitter, erro, async () => {
    ok(await sb.from('duvidas_aluno').update({
      resposta_professor: e.target.elements.resposta.value.trim(), status: 'respondida', respondido_em: new Date().toISOString(),
    }).eq('id', e.target.dataset.id));
    await desenhar();
  });
});

$('#nav-prof').onclick = () => { $('#inicio').hidden = true; $('#area').hidden = true; painel.hidden = false; desenhar(); };
for (const s of ['#nav-inicio', '#nav-area']) $(s).addEventListener('click', () => { painel.hidden = true; });
// Toque num aviso (sino, aviso na tela ou notificação do sistema) abre a seção certa do painel
document.addEventListener('gc:ir', (e) => {
  if (e.detail.area !== 'p') return;
  $('#inicio').hidden = true;
  $('#area').hidden = true;
  painel.hidden = false;
  ir(GRUPOS.some((g) => g.itens.some((i) => i.id === e.detail.aba)) ? e.detail.aba : 'resumo');
});
// Atualiza a agenda depois de fechar o registro da aula (menu "Mais" e formulários de cadastro não contam)
document.addEventListener('close', (e) => { if (!e.target.dataset?.menu && !painel.hidden && aba === 'agenda') desenhar(); }, true);

$('#ir-painel').onclick = () => $('#nav-prof').click();
$('#ir-aluno').onclick = () => $('#nav-area').click();

// O botão só aparece para o admin_professor (a proteção real é a RLS).
// Ao entrar pela Área do Aluno, o professor é levado ao painel uma única vez por visita.
let levadoAoPainel = false;
sb.auth.onAuthStateChange((_evento, sessao) => {
  setTimeout(async () => {
    const { data } = sessao ? await sb.rpc('eh_admin') : { data: false };
    const professor = data === true;
    $('#nav-prof').hidden = !professor;
    $('#aviso-prof').hidden = !professor;
    if (professor && !levadoAoPainel && !$('#area').hidden) {
      levadoAoPainel = true;
      $('#nav-prof').click();
    }
  }, 0);
});

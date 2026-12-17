import { sb, ok } from './supabaseClient.js';
import { esc, modal, comTrava, paraISO } from './ui.js';
import { FUSO } from './config.js';

const SIM = ['true', 'false'];
const NIVEL = ['basico', 'intermediario', 'avancado'];
// Campo: [coluna, tipo ou lista de opções]
const CADASTROS = {
  configuracoes_sistema: ['Escola e Pix', [['nome_escola'], ['chave_pix'], ['tipo_chave_pix', ['cpf', 'cnpj', 'telefone', 'email', 'aleatoria']],
    ['nome_beneficiario_pix'], ['cidade_pix'], ['antecedencia_minima_horas', 'number'], ['aceita_pix', SIM], ['aceita_dinheiro', SIM], ['roteiro_aula_inicial', 'json']]],
  instrumentos: ['Instrumentos', [['nome'], ['slug'], ['descricao_curta'], ['duracao_padrao_min', 'number'], ['ativo', SIM]]],
  planos_ofertas: ['Planos e preços', [['nome'], ['instrumento_id', 'instrumento'], ['tipo', ['avulso', 'pacote_credito', 'recorrente']], ['frequencia_texto'],
    ['total_aulas', 'number'], ['validade_dias', 'number'], ['preco', 'number'], ['antecedencia_reagendar_horas', 'number'], ['ativo', SIM]]],
  disponibilidade_professor: ['Horários (dia 0 = domingo)', [['dia_semana', 'number'], ['hora_inicio', 'time'], ['hora_fim', 'time'], ['intervalo_min', 'number'], ['ativo', SIM]], true],
  bloqueios_agenda: ['Bloqueios', [['inicio', 'datetime-local'], ['fim', 'datetime-local'], ['motivo']], true],
  ementas_pedagogicas: ['Ementas', [['instrumento_id', 'instrumento'], ['nivel', NIVEL], ['faixa_etaria', ['geral', 'infantil', 'infanto_juvenil', 'adulto']],
    ['ordem', 'number'], ['titulo_modulo'], ['conteudo_teorico'], ['conteudo_pratico'], ['repertorio_sugerido'], ['pdf_material_url']], true],
};

function paraCampo(valor, tipo) {
  if (valor == null) return '';
  if (tipo === 'json') return JSON.stringify(valor, null, 1);
  if (tipo === 'datetime-local') return new Date(valor).toLocaleString('sv-SE', { timeZone: FUSO }).replace(' ', 'T').slice(0, 16);
  return String(valor);
}

function editar(tabela, linha, instrumentos, recarregar) {
  const [titulo, campos, apagavel] = CADASTROS[tabela];
  const controle = ([nome, tipo = 'text']) => {
    const v = paraCampo(linha?.[nome], tipo);
    if (tipo === 'json') return `<textarea name="${nome}" rows="8">${esc(v)}</textarea>`;
    if (Array.isArray(tipo) || tipo === 'instrumento') {
      const opcoes = tipo === 'instrumento' ? instrumentos.map((i) => [i.id, i.nome])
        : tipo.map((o) => [o, o === 'true' ? 'Sim' : o === 'false' ? 'Não' : o]);
      return `<select name="${nome}"><option value="">—</option>${opcoes.map(([o, t]) => `<option value="${o}" ${o === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    }
    return `<input name="${nome}" type="${tipo}" ${tipo === 'number' ? 'step="any"' : ''} value="${esc(v)}">`;
  };
  const d = modal(`<h2>${titulo}</h2><form>${campos.map((c) => `<label>${c[0].replaceAll('_', ' ')}${controle(c)}</label>`).join('')}
    <button>Salvar</button>${linha && apagavel ? '<button type="button" id="apagar">Excluir</button>' : ''}</form>`);
  const saida = d.querySelector('.erro');
  const concluir = async () => { d.close(); await recarregar(); };
  d.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    comTrava(e.submitter, saida, async () => {
      const dados = {};
      for (const [nome, tipo] of campos) {
        const v = e.target.elements[nome].value.trim();
        if (v === '') { if (linha) dados[nome] = null; continue; } // vazio em registro novo usa o padrão do banco
        dados[nome] = tipo === 'json' ? JSON.parse(v) : tipo === 'datetime-local' ? paraISO(v) : v;
      }
      ok(linha ? await sb.from(tabela).update(dados).eq('id', linha.id) : await sb.from(tabela).insert(dados));
      await concluir();
    });
  };
  const apagar = d.querySelector('#apagar');
  if (apagar) apagar.onclick = () => comTrava(apagar, saida, async () => {
    if (!confirm('Excluir este registro?')) return;
    ok(await sb.from(tabela).delete().eq('id', linha.id));
    await concluir();
  });
}

export async function telaCadastros(el, erro, tabela = 'configuracoes_sistema') {
  const [linhas, instrumentos] = await Promise.all([
    sb.from(tabela).select('*').then(ok), sb.from('instrumentos').select('id,nome').order('nome').then(ok),
  ]);
  const rotulo = (l) => l.nome_escola ?? l.titulo_modulo ?? l.nome ?? l.motivo
    ?? (l.hora_inicio ? `Dia ${l.dia_semana}: ${l.hora_inicio} às ${l.hora_fim}` : paraCampo(l.inicio, 'datetime-local'));
  const extra = (l) => (l.nivel ? ` (${instrumentos.find((i) => i.id === l.instrumento_id)?.nome}, ${l.nivel}, ${l.faixa_etaria})` : '');
  el.innerHTML = `<label>Cadastro<select id="qual">${Object.entries(CADASTROS).map(([t, [nome]]) => `<option value="${t}" ${t === tabela ? 'selected' : ''}>${nome}</option>`).join('')}</select></label>
    ${tabela === 'configuracoes_sistema' ? '' : '<button id="novo">Novo</button>'}
    ${linhas.map((l, i) => `<div class="card">${esc(rotulo(l) + extra(l))}<button data-linha="${i}">Editar</button></div>`).join('')}`;
  const recarregar = () => telaCadastros(el, erro, tabela).catch((e) => { erro.textContent = e.message; });
  el.querySelector('#qual').onchange = (e) => telaCadastros(el, erro, e.target.value).catch((f) => { erro.textContent = f.message; });
  const novo = el.querySelector('#novo');
  if (novo) novo.onclick = () => editar(tabela, null, instrumentos, recarregar);
  el.querySelectorAll('[data-linha]').forEach((b) => { b.onclick = () => editar(tabela, linhas[b.dataset.linha], instrumentos, recarregar); });
}

const EXPORTAR = {
  alunos: () => sb.from('perfis_com_faixa').select('*').eq('papel', 'aluno'),
  aulas: () => sb.from('sessoes_aula').select('*, perfis(nome), instrumentos(nome)'),
  pagamentos: () => sb.from('pagamentos').select('*, perfis(nome)'),
};

async function todas(consulta) {
  const linhas = [];
  for (let i = 0; ; i += 1000) {
    const parte = ok(await consulta().order('id').range(i, i + 999));
    linhas.push(...parte);
    if (parte.length < 1000) return linhas;
  }
}

function paraCSV(linhas) {
  if (!linhas.length) return '';
  const celula = (v) => {
    let t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@]/.test(t)) t = `'${t}`; // evita fórmula ao abrir no Excel
    return `"${t.replaceAll('"', '""')}"`;
  };
  const colunas = Object.keys(linhas[0]);
  return '\ufeff' + [colunas, ...linhas.map((l) => colunas.map((c) => l[c]))].map((l) => l.map(celula).join(';')).join('\r\n');
}

export function telaExportar(el, erro) {
  el.innerHTML = Object.keys(EXPORTAR).map((nome) => `<div class="card"><strong>${nome}</strong>
    <button data-nome="${nome}" data-tipo="csv">Baixar CSV</button><button data-nome="${nome}" data-tipo="json">Baixar JSON</button></div>`).join('');
  el.querySelectorAll('[data-nome]').forEach((b) => {
    b.onclick = () => comTrava(b, erro, async () => {
      const { nome, tipo } = b.dataset;
      const linhas = await todas(EXPORTAR[nome]);
      const url = URL.createObjectURL(new Blob([tipo === 'csv' ? paraCSV(linhas) : JSON.stringify(linhas, null, 2)]));
      const link = Object.assign(document.createElement('a'), { href: url, download: `${nome}.${tipo}` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  });
}

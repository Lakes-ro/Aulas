import { sb, ok } from './supabaseClient.js';
import { esc, moeda, modal, comTrava, paraISO } from './ui.js';
import { FUSO } from './config.js';

const SIM = [['true', 'Sim'], ['false', 'Não']];
const NIVEL = [['basico', 'Básico'], ['intermediario', 'Intermediário'], ['avancado', 'Avançado']];
const FAIXA = [['geral', 'Geral'], ['infantil', 'Infantil (até 9 anos)'], ['infanto_juvenil', 'Infanto-juvenil (10 a 14)'], ['adulto', 'Adulto (15 anos ou mais)']];
const TIPO_CHAVE = [['cpf', 'CPF'], ['cnpj', 'CNPJ'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['aleatoria', 'Chave aleatória']];
const TIPO_PLANO = [['avulso', 'Aula avulsa'], ['pacote_credito', 'Pacote de aulas'], ['recorrente', 'Recorrente']];
// Nomes que aparecem para o professor (a coluna do banco continua sendo a chave)
const ROTULOS = {
  nome_escola: 'Nome da escola', chave_pix: 'Chave Pix', tipo_chave_pix: 'Tipo da chave', nome_beneficiario_pix: 'Nome do beneficiário',
  cidade_pix: 'Cidade do beneficiário', antecedencia_minima_horas: 'Antecedência mínima para agendar (horas)', aceita_pix: 'Aceita Pix',
  aceita_dinheiro: 'Aceita dinheiro na aula', roteiro_aula_inicial: 'Roteiro da primeira aula',
  nome: 'Nome', slug: 'Identificador (sem espaços ou acentos)', descricao_curta: 'Descrição curta', duracao_padrao_min: 'Duração da aula (minutos)',
  ativo: 'Ativo', instrumento_id: 'Instrumento', tipo: 'Tipo de plano', frequencia_texto: 'Frequência (texto exibido ao aluno)',
  total_aulas: 'Total de aulas', validade_dias: 'Validade (dias)', preco: 'Preço (R$)', antecedencia_reagendar_horas: 'Antecedência para reagendar (horas)',
  dia_semana: 'Dia da semana', hora_inicio: 'Início', hora_fim: 'Fim', intervalo_min: 'Intervalo entre aulas (minutos)',
  inicio: 'Começa em', fim: 'Termina em', motivo: 'Motivo', nivel: 'Nível', faixa_etaria: 'Faixa etária', ordem: 'Ordem',
  titulo_modulo: 'Título do módulo', conteudo_teorico: 'Conteúdo teórico', conteudo_pratico: 'Conteúdo prático',
  repertorio_sugerido: 'Repertório sugerido', pdf_material_url: 'Link do PDF de apoio',
};
const DICAS = {
  chave_pix: 'Exatamente como está cadastrada no seu banco.',
  nome_beneficiario_pix: 'Seu nome ou o da escola, como aparece no app do banco. O app tira os acentos e usa até 25 letras.',
  cidade_pix: 'Sua cidade. O app tira os acentos e usa até 15 letras.',
  antecedencia_minima_horas: 'O aluno só consegue marcar aula com pelo menos essa antecedência.',
  roteiro_aula_inicial: 'Os blocos que você segue na primeira aula de cada aluno. Aparecem no registro da aula.',
  slug: 'Letras minúsculas e sem acento. Exemplo: violao',
  intervalo_min: 'Tempo livre entre uma aula e outra. Se deixar em branco, usa 10 minutos.',
  hora_inicio: 'Relógio de 24 horas. Exemplo: 19:30 é 7:30 da noite.',
  hora_fim: 'Precisa ser depois do início. Exemplo: início 14:00, fim 18:00.',
};
// Horários de 15 em 15 minutos, no relógio de 24 horas (o seletor do celular mostra AM/PM e confunde)
const HORAS = Array.from({ length: 76 }, (_, i) => {
  const m = 5 * 60 + i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});

// Mensagens do banco em português simples
function traduzirErro(mensagem, tabela) {
  if (/disponibilidade_professor_check/.test(mensagem)) return 'O fim precisa ser depois do início. Os horários usam o relógio de 24 horas (19:30 vem depois de 08:30).';
  if (/exclusion constraint/.test(mensagem)) return tabela === 'disponibilidade_professor'
    ? 'Este horário se sobrepõe a outro já cadastrado no mesmo dia. Ajuste o início ou o fim.' : 'Este registro entra em conflito com outro já cadastrado.';
  if (/duplicate key/.test(mensagem)) return 'Já existe um registro com esse nome ou identificador.';
  if (/not-null constraint/.test(mensagem)) return 'Preencha todos os campos obrigatórios.';
  if (/foreign key constraint/.test(mensagem)) return 'Não dá para excluir: há aulas, planos ou alunos ligados a este registro. Desative em vez de excluir.';
  if (/row-level security/.test(mensagem)) return 'Sem permissão para esta ação. Entre com a conta de professor.';
  if (/check constraint/.test(mensagem)) return 'Algum valor está fora do permitido. Confira os números e as datas.';
  return mensagem;
}
const DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DIAS = DIA.map((nome, i) => [String(i), nome]);
// Campo: [coluna, tipo ou lista de opções]. Opção pode ser texto ou [valor, rótulo].
const CADASTROS = {
  configuracoes_sistema: ['Escola e Pix', [['nome_escola'], ['tipo_chave_pix', TIPO_CHAVE], ['chave_pix'],
    ['nome_beneficiario_pix'], ['cidade_pix'], ['antecedencia_minima_horas', 'number'], ['aceita_pix', SIM], ['aceita_dinheiro', SIM], ['roteiro_aula_inicial', 'roteiro']]],
  instrumentos: ['Instrumentos', [['nome'], ['slug'], ['descricao_curta'], ['duracao_padrao_min', 'number'], ['ativo', SIM]]],
  planos_ofertas: ['Planos e preços', [['nome'], ['instrumento_id', 'instrumento'], ['tipo', TIPO_PLANO], ['frequencia_texto'],
    ['total_aulas', 'number'], ['validade_dias', 'number'], ['preco', 'number'], ['antecedencia_reagendar_horas', 'number'], ['ativo', SIM]]],
  disponibilidade_professor: ['Horários de atendimento', [['dia_semana', DIAS], ['hora_inicio', 'hora'], ['hora_fim', 'hora'], ['intervalo_min', 'number'], ['ativo', SIM]], true],
  bloqueios_agenda: ['Bloqueios na agenda', [['inicio', 'datahora'], ['fim', 'datahora'], ['motivo']], true],
  ementas_pedagogicas: ['Ementas', [['instrumento_id', 'instrumento'], ['nivel', NIVEL], ['faixa_etaria', FAIXA],
    ['ordem', 'number'], ['titulo_modulo'], ['conteudo_teorico'], ['conteudo_pratico'], ['repertorio_sugerido'], ['pdf_material_url']], true],
};

// Cada seção do menu de configuração aponta para uma tabela
export const CONFIG = {
  escola: 'configuracoes_sistema', horarios: 'disponibilidade_professor', bloqueios: 'bloqueios_agenda',
  instrumentos: 'instrumentos', planos: 'planos_ofertas', ementas: 'ementas_pedagogicas',
};

const AJUDA = {
  configuracoes_sistema: 'Chave, beneficiário e cidade geram o QR Code e o Pix copia e cola no pagamento. Sem esses três dados, o aluno não consegue pagar por Pix.',
  disponibilidade_professor: 'Janelas semanais em que você atende. O aluno só enxerga horários livres dentro delas. Sem nenhum horário ativo, ninguém consegue agendar.',
  bloqueios_agenda: 'Férias, feriados ou compromissos. Nenhuma aula pode ser marcada dentro desses períodos.',
  instrumentos: 'Instrumentos ativos aparecem na vitrine do site. Desativar oculta o instrumento sem apagar o histórico.',
  planos_ofertas: 'Preços e pacotes exibidos na vitrine e no checkout. Planos inativos deixam de ser oferecidos.',
  ementas_pedagogicas: 'Conteúdo programático por instrumento, nível e faixa etária.',
};
const VAZIO = {
  disponibilidade_professor: 'Nenhum horário cadastrado. Enquanto estiver vazio, os alunos não conseguem agendar.',
  bloqueios_agenda: 'Nenhum bloqueio cadastrado.',
};

const hm = (t) => String(t).slice(0, 5);
const dataCurta = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: FUSO, dateStyle: 'short', timeStyle: 'short' });
const nomeInstr = (i, id) => i.find((x) => x.id === id)?.nome;
// Texto de cada linha da lista: [título, detalhes]
const LINHA = {
  configuracoes_sistema: (l) => [l.nome_escola, [
    l.chave_pix ? `Chave Pix (${l.tipo_chave_pix ?? 'tipo não definido'}): ${l.chave_pix}` : '⚠ Chave Pix não definida',
    l.nome_beneficiario_pix ? `Beneficiário: ${l.nome_beneficiario_pix}` : '⚠ Beneficiário não definido',
    l.cidade_pix ? `Cidade: ${l.cidade_pix}` : '⚠ Cidade não definida',
    `Aceita ${[l.aceita_pix && 'Pix', l.aceita_dinheiro && 'dinheiro'].filter(Boolean).join(' e ') || 'nenhuma forma de pagamento'}`,
    `Antecedência mínima: ${l.antecedencia_minima_horas} h`]],
  instrumentos: (l) => [l.nome, [`${l.duracao_padrao_min} min por aula`, l.ativo ? 'ativo' : 'inativo (oculto na vitrine)']],
  planos_ofertas: (l, i) => [l.nome, [moeda(l.preco), `${l.total_aulas} aula(s)`, nomeInstr(i, l.instrumento_id) ?? 'qualquer instrumento', l.ativo ? 'ativo' : 'inativo']],
  disponibilidade_professor: (l) => [`${DIA[l.dia_semana]}: ${hm(l.hora_inicio)} às ${hm(l.hora_fim)}`, [`intervalo de ${l.intervalo_min} min entre aulas`, l.ativo ? 'ativo' : 'inativo']],
  bloqueios_agenda: (l) => [l.motivo || 'Bloqueio', [`${dataCurta(l.inicio)} até ${dataCurta(l.fim)}`]],
  ementas_pedagogicas: (l, i) => [l.titulo_modulo, [nomeInstr(i, l.instrumento_id), l.nivel, l.faixa_etaria]],
};
// Ordem da listagem: [coluna, crescente]
const ORDEM = {
  disponibilidade_professor: [['dia_semana'], ['hora_inicio']], bloqueios_agenda: [['inicio', false]],
  instrumentos: [['nome']], planos_ofertas: [['preco']], ementas_pedagogicas: [['instrumento_id'], ['nivel'], ['ordem']],
};

function paraCampo(valor, tipo) {
  if (valor == null) return '';
  if (tipo === 'datetime-local' || tipo === 'datahora') return new Date(valor).toLocaleString('sv-SE', { timeZone: FUSO }).replace(' ', 'T').slice(0, 16);
  if (tipo === 'time' || tipo === 'hora') return hm(valor);
  return String(valor);
}

function editar(tabela, linha, instrumentos, recarregar) {
  const [titulo, campos, apagavel] = CADASTROS[tabela];
  const controle = ([nome, tipo = 'text']) => {
    const v = paraCampo(linha?.[nome], tipo);
    if (tipo === 'hora') {
      const lista = v && !HORAS.includes(v) ? [...HORAS, v].sort() : HORAS;
      return `<select name="${nome}"><option value="">—</option>${lista.map((h) => `<option ${h === v ? 'selected' : ''}>${h}</option>`).join('')}</select>`;
    }
    if (tipo === 'datahora') {
      const [dia = '', hora = ''] = v.split('T');
      const lista = hora && !HORAS.includes(hora) ? [...HORAS, hora].sort() : HORAS;
      return `<span class="linha" data-datahora><input type="hidden" name="${nome}" value="${esc(v)}"><input type="date" data-dia value="${esc(dia)}" aria-label="Dia"><select data-hora aria-label="Hora (24 horas)"><option value="">Hora</option>${lista.map((h) => `<option ${h === hora ? 'selected' : ''}>${h}</option>`).join('')}</select></span>`;
    }
    if (Array.isArray(tipo) || tipo === 'instrumento') {
      const opcoes = tipo === 'instrumento' ? instrumentos.map((i) => [i.id, i.nome]) : tipo;
      return `<select name="${nome}"><option value="">—</option>${opcoes.map(([o, t]) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    }
    return `<input name="${nome}" type="${tipo}" ${tipo === 'number' ? 'step="any"' : ''} value="${esc(v)}">`;
  };
  const dica = (nome) => (DICAS[nome] ? `<small class="suave">${esc(DICAS[nome])}</small>` : '');
  const campo = (c) => (c[1] === 'roteiro'
    ? `<div class="campo-roteiro"><strong>${esc(ROTULOS[c[0]])}</strong>${dica(c[0])}<div id="blocos"></div><button type="button" id="add-bloco" class="discreto">+ Adicionar bloco</button></div>`
    : `<label>${esc(ROTULOS[c[0]] ?? c[0].replaceAll('_', ' '))}${controle(c)}${dica(c[0])}</label>`);
  const d = modal(`<h2>${esc(titulo)}</h2><form>${campos.map(campo).join('')}
    <button>Salvar</button>${linha && apagavel ? '<button type="button" id="apagar">Excluir</button>' : ''}</form>`);
  d.querySelectorAll('[data-datahora]').forEach((g) => {
    const junta = () => {
      const dia = g.querySelector('[data-dia]').value, hora = g.querySelector('[data-hora]').value;
      g.querySelector('input[type="hidden"]').value = dia && hora ? `${dia}T${hora}` : '';
    };
    g.addEventListener('change', junta);
  });
  d.dataset.menu = '1'; // não dispara a atualização da agenda ao fechar

  // Roteiro da primeira aula: uma lista de blocos (título, minutos e atividades), sem código
  const blocos = d.querySelector('#blocos');
  const novoBloco = (b = {}) => {
    const el = document.createElement('div');
    el.className = 'card bloco';
    el.innerHTML = `<label>Título do bloco<input name="t" value="${esc(b.titulo)}"></label>
      <label>Minutos<input name="m" type="number" min="1" step="1" value="${esc(b.minutos)}"></label>
      <label>Atividades<textarea name="a" rows="2">${esc(b.atividades)}</textarea></label>
      <button type="button" class="discreto" data-remover>Remover bloco</button>`;
    el.querySelector('[data-remover]').onclick = () => el.remove();
    blocos.append(el);
  };
  const roteiroAtual = linha?.roteiro_aula_inicial;
  if (blocos) {
    (Array.isArray(roteiroAtual) ? roteiroAtual : []).forEach(novoBloco);
    d.querySelector('#add-bloco').onclick = () => novoBloco();
  }
  const lerRoteiro = () => [...blocos.querySelectorAll('.bloco')].map((el) => ({
    titulo: el.querySelector('[name="t"]').value.trim(),
    minutos: Number(el.querySelector('[name="m"]').value) || 0,
    atividades: el.querySelector('[name="a"]').value.trim(),
  })).filter((b) => b.titulo).map((b, i) => ({ bloco: i + 1, ...b }));
  const saida = d.querySelector('.erro');
  const concluir = async () => { d.close(); await recarregar(); };
  d.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    comTrava(e.submitter, saida, async () => {
      const f = e.target.elements;
      if (tabela === 'disponibilidade_professor') {
        if (!f.dia_semana.value || !f.hora_inicio.value || !f.hora_fim.value) throw new Error('Escolha o dia, o início e o fim.');
        if (f.hora_fim.value <= f.hora_inicio.value) throw new Error('O fim precisa ser depois do início. Os horários usam o relógio de 24 horas (19:30 vem depois de 08:30).');
      }
      if (tabela === 'bloqueios_agenda') {
        if (!f.inicio.value || !f.fim.value) throw new Error('Escolha o dia e a hora de início e de término.');
        if (f.fim.value <= f.inicio.value) throw new Error('O término precisa ser depois do início.');
      }
      const dados = {};
      for (const [nome, tipo] of campos) {
        if (tipo === 'roteiro') { dados[nome] = lerRoteiro(); continue; }
        const v = e.target.elements[nome].value.trim();
        if (v === '') { if (linha) dados[nome] = null; continue; } // vazio em registro novo usa o padrão do banco
        dados[nome] = (tipo === 'datetime-local' || tipo === 'datahora') ? paraISO(v) : v;
      }
      try {
        ok(linha ? await sb.from(tabela).update(dados).eq('id', linha.id) : await sb.from(tabela).insert(dados));
      } catch (falha) {
        throw new Error(traduzirErro(falha.message, tabela));
      }
      await concluir();
    });
  };
  const apagar = d.querySelector('#apagar');
  if (apagar) apagar.onclick = () => comTrava(apagar, saida, async () => {
    if (!confirm('Excluir este registro?')) return;
    try {
      ok(await sb.from(tabela).delete().eq('id', linha.id));
    } catch (falha) {
      throw new Error(traduzirErro(falha.message, tabela));
    }
    await concluir();
  });
}

export async function telaCadastros(el, erro, tabela = 'configuracoes_sistema') {
  let consulta = sb.from(tabela).select('*');
  for (const [coluna, crescente = true] of ORDEM[tabela] ?? []) consulta = consulta.order(coluna, { ascending: crescente });
  const [linhas, instrumentos] = await Promise.all([
    consulta.then(ok), sb.from('instrumentos').select('id,nome').order('nome').then(ok),
  ]);
  const [titulo] = CADASTROS[tabela];
  el.innerHTML = `<div class="topo-tela"><h2>${esc(titulo)}</h2>${tabela === 'configuracoes_sistema' ? '' : '<button id="novo">Novo</button>'}</div>
    <p class="suave">${esc(AJUDA[tabela])}</p>
    ${linhas.map((l, i) => {
    const [nome, detalhes] = LINHA[tabela](l, instrumentos);
    return `<div class="card linha"><div><strong>${esc(nome)}</strong><br><small>${esc(detalhes.filter(Boolean).join(' · '))}</small></div>
      <button data-linha="${i}">Editar</button></div>`;
  }).join('') || `<p class="suave">${esc(VAZIO[tabela] ?? 'Nada cadastrado.')}</p>`}`;
  const recarregar = () => telaCadastros(el, erro, tabela).catch((e) => { erro.textContent = e.message; });
  const novo = el.querySelector('#novo');
  if (novo) novo.onclick = () => editar(tabela, null, instrumentos, recarregar);
  el.querySelectorAll('[data-linha]').forEach((b) => { b.onclick = () => editar(tabela, linhas[b.dataset.linha], instrumentos, recarregar); });
}

// Alunos e professores: contato, saldo, pendências, ativar/desativar e promover
export async function telaAlunos(el, erro) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: FUSO });
  const [eu, perfis, matriculas, pendentes] = await Promise.all([
    sb.auth.getUser().then(ok),
    sb.from('perfis_com_faixa').select('*').order('nome').then(ok),
    sb.from('matriculas_aluno').select('aluno_id, aulas_restantes, data_expiracao').eq('status', 'ativa').then(ok),
    sb.from('pagamentos').select('aluno_id').in('status', ['pendente', 'comprovante_enviado']).then(ok),
  ]);
  const saldo = (id) => matriculas.filter((m) => m.aluno_id === id && (!m.data_expiracao || m.data_expiracao >= hoje))
    .reduce((soma, m) => soma + m.aulas_restantes, 0);
  const faixa = { infantil: 'infantil', infanto_juvenil: 'infanto-juvenil', adulto: 'adulto' };
  el.innerHTML = `<div class="topo-tela"><h2>Alunos (${perfis.filter((p) => p.papel === 'aluno').length})</h2></div>
    <p class="suave">Desativar bloqueia novas compras e agendamentos da pessoa, sem apagar o histórico.</p>
    <label>Buscar<input id="busca" type="search" placeholder="Nome ou e-mail" autocomplete="off"></label>
    ${perfis.map((p, i) => {
    const eh = p.papel === 'admin_professor';
    const pend = pendentes.filter((x) => x.aluno_id === p.id).length;
    const menor = p.faixa_etaria === 'infantil' || p.faixa_etaria === 'infanto_juvenil';
    const sou = p.id === eu.user.id;
    return `<div class="card linha" style="margin-top:12px" data-texto="${esc(`${p.nome} ${p.email ?? ''}`.toLowerCase())}">
      <div><strong>${esc(p.nome || 'Sem nome')}</strong>
        ${eh ? '<span class="selo">Professor</span>' : ''} ${p.ativo ? '' : '<span class="selo s-cancelado">Inativo</span>'}<br>
        <small>${esc([p.email, p.whatsapp, faixa[p.faixa_etaria]].filter(Boolean).join(' · '))}</small>
        ${menor && p.responsavel_nome ? `<br><small>Responsável: ${esc(p.responsavel_nome)} ${esc(p.responsavel_whatsapp ?? '')}</small>` : ''}
        ${eh ? '' : `<br><small>Saldo: ${saldo(p.id)} aula(s)${pend ? ` · ${pend} pagamento(s) pendente(s)` : ''}</small>`}</div>
      ${sou ? '<small>Você</small>' : `<div><button data-i="${i}" data-op="ativo" class="discreto">${p.ativo ? 'Desativar' : 'Ativar'}</button>
        <button data-i="${i}" data-op="papel" class="discreto">${eh ? 'Tornar aluno' : 'Tornar professor'}</button></div>`}</div>`;
  }).join('') || '<p class="suave">Nenhum cadastro ainda.</p>'}`;
  el.querySelector('#busca').oninput = (e) => {
    const termo = e.target.value.trim().toLowerCase();
    el.querySelectorAll('[data-texto]').forEach((c) => { c.hidden = !c.dataset.texto.includes(termo); });
  };
  // data-op (e não data-acao): o painel do professor trata data-acao como ação de pagamento ou aula
  el.querySelectorAll('[data-op]').forEach((b) => {
    b.onclick = () => comTrava(b, erro, async () => {
      const p = perfis[b.dataset.i];
      const papel = b.dataset.op === 'papel' ? (p.papel === 'admin_professor' ? 'aluno' : 'admin_professor') : p.papel;
      const ativo = b.dataset.op === 'ativo' ? !p.ativo : p.ativo;
      const texto = b.dataset.op === 'papel'
        ? (papel === 'admin_professor' ? `Dar acesso total de professor a ${p.nome}?` : `Remover o acesso de professor de ${p.nome}?`)
        : `${ativo ? 'Ativar' : 'Desativar'} ${p.nome}?`;
      if (!confirm(texto)) return;
      ok(await sb.rpc('admin_definir_perfil', { p_id: p.id, p_papel: papel, p_ativo: ativo }));
      await telaAlunos(el, erro);
    });
  });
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
  el.innerHTML = `<h2>Exportar dados</h2><p class="suave">Baixe cópias de alunos, aulas e pagamentos. O CSV abre direto no Excel.</p>`
    + Object.keys(EXPORTAR).map((nome) => `<div class="card"><strong>${nome}</strong><br>
    <button data-nome="${nome}" data-tipo="csv">Baixar CSV</button><button data-nome="${nome}" data-tipo="json" class="discreto">Baixar JSON</button></div>`).join('');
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

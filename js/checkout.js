import QRCode from 'https://esm.sh/qrcode@1.5.4';
import { sb, ok } from './supabaseClient.js';
import { modal, comTrava, moeda, paraISO, esc } from './ui.js';
import { MAX_COMPROVANTE, OFFSET } from './config.js';

const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
const limpar = (t, max) => (t ?? '').normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, max);

function crc16(texto) {
  let crc = 0xffff;
  for (const ch of texto) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function normalizarChave(chave, tipo = '') {
  const t = tipo.toLowerCase();
  const digitos = chave.replace(/\D/g, '');
  if (t === 'cpf' || t === 'cnpj') return digitos;
  if (t === 'telefone') return chave.trim().startsWith('+') ? `+${digitos}` : `+55${digitos}`;
  return chave.trim();
}

export function gerarBRCode(config, valor, txid) {
  if (!config.chave_pix || !config.nome_beneficiario_pix || !config.cidade_pix) {
    throw new Error('O Pix ainda não foi configurado pela escola.');
  }
  const base = campo('00', '01')
    + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', normalizarChave(config.chave_pix, config.tipo_chave_pix ?? '')))
    + campo('52', '0000') + campo('53', '986') + campo('54', Number(valor).toFixed(2)) + campo('58', 'BR')
    + campo('59', limpar(config.nome_beneficiario_pix, 25)) + campo('60', limpar(config.cidade_pix, 15))
    + campo('62', campo('05', txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25))) + '6304';
  return base + crc16(base);
}

export function abrirCheckout(instrumento, plano) {
  const d = modal(`<h2>${esc(plano.nome)}</h2><p>${esc(instrumento.nome)} · ${moeda(plano.preco)}</p>
    <form class="duas"><div>
      <h3>Data e horário</h3>
      <div id="horarios"></div>
      <label>Modalidade<select name="modalidade"><option value="presencial">Presencial</option><option value="online">Online</option></select></label>
    </div><div>
      <h3>Pagamento</h3>
      <label class="opcao"><input type="radio" name="metodo" value="pix" checked><span><strong>Pix</strong><small>QR Code, copia e cola e comprovante na próxima etapa</small></span></label>
      <label class="opcao"><input type="radio" name="metodo" value="dinheiro_presencial"><span><strong>Dinheiro físico</strong><small>Pagamento na aula</small></span></label>
      <button class="primario">Reservar horário</button>
    </div>
    </form>`);
  montarHorarios(d.querySelector('#horarios'), instrumento.duracao_padrao_min);
  d.querySelector('form').onsubmit = (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    comTrava(ev.submitter, d.querySelector('.erro'), async () => {
      if (!f.inicio) throw new Error('Escolha uma data e um horário livre.');
      const id = ok(await sb.rpc('contratar_e_reservar', {
        p_plano: plano.id, p_instrumento: instrumento.id, p_metodo: f.metodo,
        p_inicio: paraISO(f.inicio), p_modalidade: f.modalidade,
      }));
      d.close();
      await abrirPagamento(id);
    });
  };
}

// Reutilizável pela futura aba Financeiro
export async function abrirPagamento(pagamentoId) {
  const pg = ok(await sb.from('pagamentos').select('*').eq('id', pagamentoId).single());
  if (pg.metodo === 'dinheiro_presencial') {
    modal(`<h2>Horário reservado</h2><p>Pague ${moeda(pg.valor)} em dinheiro. O professor dará a baixa.</p>`);
    return;
  }
  const d = modal(`<h2>Pague com Pix</h2><p>${moeda(pg.valor)}</p>
    <div class="duas"><div id="pix"></div><div>
    <label>Comprovante (PDF, JPG ou PNG, até 5 MB)<input type="file" accept="application/pdf,image/jpeg,image/png"></label>
    <button id="enviar">Enviar comprovante</button><p id="retorno" role="status"></p></div></div>`);
  const erro = d.querySelector('.erro');
  try {
    const config = ok(await sb.from('configuracoes_sistema').select('*').single());
    const codigo = gerarBRCode(config, pg.valor, pg.id);
    d.querySelector('#pix').innerHTML = `<img class="qr so-desktop" alt="QR Code Pix" src="${await QRCode.toDataURL(codigo)}">
      <label>Pix copia e cola<textarea readonly rows="3">${esc(codigo)}</textarea></label>
      <button type="button" class="primario">Copiar Código Pix</button>`;
    const copiar = d.querySelector('#pix button');
    copiar.onclick = async () => {
      let copiado = false;
      await comTrava(copiar, erro, async () => {
        await navigator.clipboard.writeText(codigo);
        copiado = true;
      });
      if (!copiado) return;
      d.querySelector('#retorno').textContent = 'Código Pix copiado. Cole no app do seu banco.';
      copiar.textContent = '✓ Copiado';
      copiar.classList.add('feito');
      setTimeout(() => {
        copiar.textContent = 'Copiar Código Pix';
        copiar.classList.remove('feito');
      }, 2000);
    };
  } catch (e) {
    erro.textContent = e.message;
  }
  const enviar = d.querySelector('#enviar');
  enviar.onclick = () => comTrava(enviar, erro, async () => {
    const arquivo = d.querySelector('input[type=file]').files[0];
    const extensoes = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
    if (!arquivo || !extensoes[arquivo.type] || arquivo.size > MAX_COMPROVANTE) {
      throw new Error('Escolha um PDF, JPG ou PNG de até 5 MB.');
    }
    const { user } = ok(await sb.auth.getUser());
    const caminho = `${user.id}/${pg.id}-${Date.now()}.${extensoes[arquivo.type]}`;
    ok(await sb.storage.from('comprovantes-pix').upload(caminho, arquivo));
    ok(await sb.rpc('enviar_comprovante', { p_pagamento: pg.id, p_path: caminho }));
    d.querySelector('#retorno').textContent = 'Comprovante enviado. Aguarde a confirmação.';
  });
}

let agenda = null;
function dadosAgenda() {
  agenda ??= Promise.all([
    sb.from('disponibilidade_professor').select('*').eq('ativo', true).then(ok),
    sb.from('configuracoes_sistema').select('antecedencia_minima_horas').single().then(ok),
  ]).catch((e) => { agenda = null; throw e; });
  return agenda;
}
const minutos = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// Mostra só horários livres. O banco confere tudo de novo ao reservar.
export function montarHorarios(div, duracao) {
  div.innerHTML = `<label>Data<input type="date" required></label>
    <div class="horarios" role="group" aria-label="Horários livres"></div><input type="hidden" name="inicio">`;
  const data = div.querySelector('input[type="date"]');
  const lista = div.querySelector('.horarios');
  const alvo = div.querySelector('[name="inicio"]');
  data.min = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  data.onchange = async () => {
    alvo.value = '';
    if (!data.value) { lista.textContent = ''; return; }
    lista.textContent = 'Buscando horários…';
    try {
      const dia = data.value;
      const [janelas, cfg] = await dadosAgenda();
      const de = new Date(`${dia}T00:00:00${OFFSET}`);
      const ocupados = ok(await sb.rpc('horarios_ocupados', { p_de: de.toISOString(), p_ate: new Date(de.getTime() + 864e5).toISOString() }));
      const dow = new Date(`${dia}T12:00:00${OFFSET}`).getUTCDay();
      const minimo = Date.now() + cfg.antecedencia_minima_horas * 36e5;
      const livres = [];
      for (const j of janelas.filter((x) => x.dia_semana === dow)) {
        const folga = j.intervalo_min * 6e4;
        for (let m = minutos(j.hora_inicio); m + duracao <= minutos(j.hora_fim); m += duracao + j.intervalo_min) {
          const ini = new Date(`${dia}T${hhmm(m)}:00${OFFSET}`).getTime();
          const fim = ini + duracao * 6e4;
          if (ini >= minimo && !ocupados.some((o) => new Date(o.inicio).getTime() < fim + folga && new Date(o.fim).getTime() > ini - folga)) livres.push(hhmm(m));
        }
      }
      lista.innerHTML = livres.map((h) => `<button type="button" class="horario" aria-pressed="false">${h}</button>`).join('')
        || '<p class="suave">Sem horários livres neste dia.</p>';
    } catch (e) {
      lista.textContent = e.message;
    }
  };
  lista.onclick = (e) => {
    if (!e.target.classList.contains('horario')) return;
    lista.querySelectorAll('.horario').forEach((b) => b.setAttribute('aria-pressed', String(b === e.target)));
    alvo.value = `${data.value}T${e.target.textContent}`;
  };
}

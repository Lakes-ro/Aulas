const botao = document.querySelector('#btn-tema');
const meta = document.querySelector('meta[name="theme-color"]');

function aplicar(tema) {
  document.documentElement.dataset.theme = tema;
  meta.content = tema === 'light' ? '#f5f5fb' : '#0f111a';
}

botao.hidden = false;
botao.onclick = () => {
  const tema = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  aplicar(tema);
  try { localStorage.setItem('tema', tema); } catch { /* armazenamento bloqueado */ }
};

// Marca no menu a seção visível
const secoes = { inicio: 'nav-inicio', area: 'nav-area', painel: 'nav-prof' };
const marcar = () => {
  for (const [secao, item] of Object.entries(secoes)) {
    document.getElementById(item).setAttribute('aria-current', String(!document.getElementById(secao).hidden));
  }
};
new MutationObserver(marcar).observe(document.querySelector('main'), { subtree: true, attributeFilter: ['hidden'] });
marcar();
// Links do topo e botões do hero também trocam de seção
document.querySelectorAll('.links a, .marca').forEach((a) => a.addEventListener('click', () => document.querySelector('#nav-inicio').click()));
document.querySelector('[data-ir="area"]').onclick = () => document.querySelector('#nav-area').click();

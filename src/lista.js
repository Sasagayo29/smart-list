import { db, generateUUID } from './db.js';
import { supabase } from './supabase.js';
import { mostrarToast, confirmarAcao } from './utils.js';
import {
  formatarPayloadLista,
  formatarPayloadItem,
  processarFilaOffline,
  sincronizarItemSilencioso,
  excluirItemComSync,
  iniciarListenerOnline,
  assinarRealtimeLista
} from './sync.js';
import * as XLSX from 'xlsx';

const urlParams = new URLSearchParams(window.location.search);
const listaId = urlParams.get('id');
if (!listaId) window.location.href = '/';

const SECOES_MERCADO = [
  { id: 'hortifruti', nome: '🥬 Hortifruti' },
  { id: 'acougue', nome: '🥩 Açougue / Peixaria' },
  { id: 'frios', nome: '🧀 Frios e Laticínios' },
  { id: 'padaria', nome: '🥖 Padaria' },
  { id: 'mercearia', nome: '🛒 Mercearia' },
  { id: 'bebidas', nome: '🥤 Bebidas' },
  { id: 'limpeza', nome: '🧼 Limpeza' },
  { id: 'higiene', nome: '🪥 Higiene' },
  { id: 'outros', nome: '📦 Outros' }
];

const nomeListaIlha = document.getElementById('nome-lista-ilha');
const totalListaIlha = document.getElementById('total-lista-ilha');
const resumoCarrinhoIlha = document.getElementById('resumo-carrinho-ilha');
const islandBudgetBar = document.getElementById('island-budget-bar');
const islandBudgetFill = document.getElementById('island-budget-fill');

const itensContainer = document.getElementById('itens-container');
const emptyState = document.getElementById('empty-state-itens');
const searchContainer = document.getElementById('search-container');
const inputBusca = document.getElementById('input-busca');
const modalItem = document.getElementById('modal-item');
const tituloModalItem = modalItem.querySelector('h3');
const autocompleteBox = document.getElementById('autocomplete-sugestoes');
const historicoBadge = document.getElementById('historico-preco-badge');

const inputs = {
  nome: document.getElementById('input-nome-item'),
  qtd: document.getElementById('input-qtd-item'),
  unidade: document.getElementById('input-unidade-item'),
  preco: document.getElementById('input-preco-item'),
  secao: document.getElementById('input-secao-item')
};

let itemEmEdicaoId = null;
let historicoProdutos = new Map(); // nomeNormalizado -> { nome, preco, unidade, secao }

function normalizarTexto(texto) {
  return (texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function escaparHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ==========================================
// 1. HISTÓRICO DE PREÇOS E AUTOCOMPLETE
// ==========================================
async function atualizarHistoricoProdutos() {
  const [todasListas, todosItens] = await Promise.all([
    db.listas.toArray(),
    db.itens.toArray()
  ]);

  const datasLista = new Map(todasListas.map(l => [l.id, new Date(l.created_at || 0).getTime()]));
  const mapa = new Map();

  // Ordena para que o registro mais recente prevaleça
  todosItens.sort((a, b) => (datasLista.get(a.lista_id) || 0) - (datasLista.get(b.lista_id) || 0));

  for (const item of todosItens) {
    // Prioriza preços de outras listas para a comparação fazer sentido
    if (item.lista_id === listaId && mapa.has(normalizarTexto(item.nome))) continue;
    const preco = parseFloat(item.preco_unitario) || 0;
    const chave = normalizarTexto(item.nome);
    if (!chave) continue;

    const existente = mapa.get(chave);
    if (!existente || preco > 0) {
      mapa.set(chave, {
        nome: item.nome,
        preco: preco > 0 ? preco : (existente?.preco || 0),
        unidade: item.unidade || existente?.unidade || 'un',
        secao: item.secao || existente?.secao || 'outros'
      });
    }
  }

  historicoProdutos = mapa;
}

function atualizarBadgeHistorico() {
  if (!historicoBadge) return;
  const chave = normalizarTexto(inputs.nome.value);
  const registro = historicoProdutos.get(chave);

  if (!registro || registro.preco <= 0) {
    historicoBadge.style.display = 'none';
    return;
  }

  const precoAtual = parseFloat(inputs.preco.value);
  historicoBadge.className = 'price-history-badge';
  historicoBadge.style.display = 'flex';

  if (!precoAtual || isNaN(precoAtual)) {
    historicoBadge.innerHTML = `<span class="material-symbols-rounded" style="font-size:1.1rem;">history</span> Último preço pago: R$ ${registro.preco.toFixed(2)} / ${registro.unidade}`;
    return;
  }

  const diff = precoAtual - registro.preco;
  if (Math.abs(diff) < 0.01) {
    historicoBadge.innerHTML = `<span class="material-symbols-rounded" style="font-size:1.1rem;">equal</span> Mesmo preço da última compra (R$ ${registro.preco.toFixed(2)})`;
  } else if (diff < 0) {
    historicoBadge.classList.add('cheaper');
    historicoBadge.innerHTML = `<span class="material-symbols-rounded" style="font-size:1.1rem;">trending_down</span> R$ ${Math.abs(diff).toFixed(2)} mais barato que antes (R$ ${registro.preco.toFixed(2)})`;
  } else {
    historicoBadge.classList.add('pricier');
    historicoBadge.innerHTML = `<span class="material-symbols-rounded" style="font-size:1.1rem;">trending_up</span> R$ ${diff.toFixed(2)} mais caro que antes (R$ ${registro.preco.toFixed(2)})`;
  }
}

function renderizarSugestoesAutocomplete(termo) {
  if (!autocompleteBox) return;
  const norm = normalizarTexto(termo);
  if (norm.length < 2) {
    autocompleteBox.style.display = 'none';
    return;
  }

  const sugestoes = Array.from(historicoProdutos.values())
    .filter(p => normalizarTexto(p.nome).includes(norm))
    .slice(0, 5);

  if (sugestoes.length === 0) {
    autocompleteBox.style.display = 'none';
    return;
  }

  autocompleteBox.innerHTML = '';
  sugestoes.forEach(s => {
    const div = document.createElement('div');
    div.className = 'autocomplete-item';
    div.innerHTML = `
      <span class="autocomplete-name">${escaparHtml(s.nome)}</span>
      <span class="autocomplete-meta">${s.preco > 0 ? `R$ ${s.preco.toFixed(2)}/${s.unidade}` : s.unidade}</span>
    `;
    div.addEventListener('click', () => {
      inputs.nome.value = s.nome;
      inputs.unidade.value = s.unidade;
      if (inputs.secao) inputs.secao.value = s.secao || 'outros';
      if (!inputs.preco.value && s.preco > 0) inputs.preco.value = s.preco.toFixed(2);
      autocompleteBox.style.display = 'none';
      atualizarBadgeHistorico();
      inputs.preco.focus();
    });
    autocompleteBox.appendChild(div);
  });

  autocompleteBox.style.display = 'block';
}

inputs.nome.addEventListener('input', (e) => {
  renderizarSugestoesAutocomplete(e.target.value);
  atualizarBadgeHistorico();
});

inputs.preco.addEventListener('input', atualizarBadgeHistorico);

document.addEventListener('click', (e) => {
  if (autocompleteBox && !autocompleteBox.contains(e.target) && e.target !== inputs.nome) {
    autocompleteBox.style.display = 'none';
  }
});

function abrirModalItem(titulo, focarEm = 'nome') {
  tituloModalItem.textContent = titulo;
  if (autocompleteBox) autocompleteBox.style.display = 'none';
  atualizarBadgeHistorico();
  modalItem.style.display = 'flex';
  setTimeout(() => {
    if (focarEm === 'preco') inputs.preco.focus();
    else inputs.nome.focus();
  }, 50);
}

// ==========================================
// 2. NAVEGAÇÃO, ILHA DINÂMICA E DADOS BASE
// ==========================================
document.getElementById('btn-voltar-nav').addEventListener('click', () => window.location.href = '/');
document.getElementById('btn-voltar-ilha').addEventListener('click', () => window.location.href = '/');

async function carregarDados() {
  const lista = await db.listas.get(listaId);
  if (lista) nomeListaIlha.textContent = lista.nome;

  const itens = await db.itens.where('lista_id').equals(listaId).toArray();
  const totalPrevisto = itens.reduce((acc, item) => acc + (item.quantidade * (parseFloat(item.preco_unitario) || 0)), 0);
  const itensComprados = itens.filter(item => item.comprado);
  const totalCarrinho = itensComprados.reduce((acc, item) => acc + (item.quantidade * (parseFloat(item.preco_unitario) || 0)), 0);
  const orcamento = parseFloat(lista?.orcamento) || 0;

  totalListaIlha.textContent = `R$ ${totalPrevisto.toFixed(2)}`;

  if (resumoCarrinhoIlha) {
    const textoBase = `🛒 R$ ${totalCarrinho.toFixed(2)} • ${itensComprados.length}/${itens.length}`;
    resumoCarrinhoIlha.textContent = orcamento > 0 && totalPrevisto > orcamento
      ? `${textoBase} • Acima!`
      : textoBase;
    resumoCarrinhoIlha.classList.toggle('over-budget', orcamento > 0 && totalPrevisto > orcamento);
  }

  if (islandBudgetBar && islandBudgetFill) {
    if (orcamento > 0) {
      const pct = Math.min((totalPrevisto / orcamento) * 100, 100);
      islandBudgetBar.style.display = 'block';
      islandBudgetFill.style.width = `${pct}%`;
      if (totalPrevisto > orcamento) islandBudgetFill.style.backgroundColor = 'var(--danger)';
      else if (pct >= 80) islandBudgetFill.style.backgroundColor = '#f59e0b';
      else islandBudgetFill.style.backgroundColor = 'var(--success)';
    } else {
      islandBudgetBar.style.display = 'none';
    }
  }

  itensContainer.innerHTML = '';
  if (itens.length === 0) {
    emptyState.style.display = 'block';
    searchContainer.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  searchContainer.style.display = 'flex';

  const termoBusca = normalizarTexto(inputBusca.value);
  const filtrados = termoBusca
    ? itens.filter(i => normalizarTexto(i.nome).includes(termoBusca))
    : itens;

  renderizarItens(filtrados);
}

// ==========================================
// 3. MANTER TELA ACESA (SCREEN WAKE LOCK)
// ==========================================
const btnWakeLock = document.getElementById('btn-wakelock');
let wakeLockSentinel = null;
let wakeLockAtivo = false;

async function ativarWakeLock(silencioso = false) {
  if (!('wakeLock' in navigator)) {
    if (!silencioso) mostrarToast('Seu navegador não suporta manter a tela acesa.', 'warning');
    return;
  }
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockAtivo = true;
    btnWakeLock?.classList.add('wakelock-active');
    if (!silencioso) mostrarToast('Tela mantida acesa para compras', 'info');
    wakeLockSentinel.addEventListener('release', () => {
      if (!wakeLockAtivo) btnWakeLock?.classList.remove('wakelock-active');
    });
  } catch {
    wakeLockAtivo = false;
    btnWakeLock?.classList.remove('wakelock-active');
    if (!silencioso) mostrarToast('Não foi possível manter a tela acesa.', 'error');
  }
}

async function desativarWakeLock() {
  wakeLockAtivo = false;
  if (wakeLockSentinel) {
    try { await wakeLockSentinel.release(); } catch {}
    wakeLockSentinel = null;
  }
  btnWakeLock?.classList.remove('wakelock-active');
  mostrarToast('Bloqueio automático da tela restaurado', 'info');
}

if (btnWakeLock) {
  btnWakeLock.addEventListener('click', () => {
    if (wakeLockAtivo) desativarWakeLock();
    else ativarWakeLock(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wakeLockAtivo) ativarWakeLock(true);
  });
}

// ==========================================
// 4. RENDERIZAÇÃO AGRUPADA POR CORREDOR
// ==========================================
function criarCardItem(item) {
  const preco = parseFloat(item.preco_unitario) || 0;
  const subtotal = item.quantidade * preco;
  const comprado = Boolean(item.comprado);
  const unidade = item.unidade || 'un';

  const card = document.createElement('div');
  card.className = 'item-card';
  card.style.display = 'flex';
  card.style.flexDirection = 'column';
  card.style.gap = '1rem';

  card.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: flex-start; width: 100%;">
      <div style="display: flex; gap: 0.75rem; align-items: flex-start; flex: 1;">
        <button class="btn-check" data-id="${item.id}" style="background:none; border:none; color: ${comprado ? 'var(--success)' : 'var(--text-muted)'}; cursor:pointer; padding: 0;">
          <span class="material-symbols-rounded" style="font-size: 1.8rem;">${comprado ? 'check_circle' : 'radio_button_unchecked'}</span>
        </button>
        <div>
          <h4 style="${comprado ? 'text-decoration: line-through; opacity: 0.75;' : ''} margin: 0 0 0.25rem 0;">${escaparHtml(item.nome)}</h4>
          <span style="font-size: 0.85rem; color: var(--text-muted);">R$ ${preco.toFixed(2)} / ${escaparHtml(unidade)}</span>
        </div>
      </div>
      <div class="item-subtotal" style="font-size: 1rem; ${comprado ? 'background-color: transparent; border-color: transparent;' : ''}">
        R$ ${subtotal.toFixed(2)}
      </div>
    </div>

    <div style="display: flex; align-items: center; justify-content: space-between; width: 100%;">
      <div class="qtd-control" style="${comprado ? 'opacity: 0.5; pointer-events: none;' : ''}">
        <button class="btn-qtd btn-minus" data-id="${item.id}"><span class="material-symbols-rounded" style="font-size: 1.2rem;">remove</span></button>
        <span class="qtd-value">${item.quantidade} <span style="font-size:0.7rem; color: var(--text-muted);">${escaparHtml(unidade)}</span></span>
        <button class="btn-qtd btn-plus" data-id="${item.id}"><span class="material-symbols-rounded" style="font-size: 1.2rem;">add</span></button>
      </div>

      <div class="item-actions-group">
        <button class="btn-action-pill edit btn-editar" data-id="${item.id}" title="Editar"><span class="material-symbols-rounded">edit</span></button>
        <button class="btn-action-pill delete btn-excluir" data-id="${item.id}" title="Excluir"><span class="material-symbols-rounded">delete</span></button>
      </div>
    </div>
  `;
  return card;
}

function renderizarItens(itensArray) {
  itensContainer.innerHTML = '';

  const pendentes = itensArray.filter(i => !i.comprado);
  const comprados = itensArray.filter(i => i.comprado);

  // Verifica se há mais de uma seção usada nos itens pendentes
  const secoesUsadas = new Set(pendentes.map(i => i.secao || 'outros'));
  const mostrarCabecalhosSecao = secoesUsadas.size > 1 || (secoesUsadas.size === 1 && !secoesUsadas.has('outros'));

  if (mostrarCabecalhosSecao) {
    for (const secao of SECOES_MERCADO) {
      const itensDaSecao = pendentes
        .filter(i => (i.secao || 'outros') === secao.id)
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

      if (itensDaSecao.length === 0) continue;

      const header = document.createElement('div');
      header.className = 'secao-header';
      header.innerHTML = `<span>${secao.nome}</span><span class="secao-count">${itensDaSecao.length}</span>`;
      itensContainer.appendChild(header);

      itensDaSecao.forEach(item => itensContainer.appendChild(criarCardItem(item)));
    }
  } else {
    pendentes
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .forEach(item => itensContainer.appendChild(criarCardItem(item)));
  }

  if (comprados.length > 0) {
    const headerComprados = document.createElement('div');
    headerComprados.className = 'secao-header comprados';
    headerComprados.innerHTML = `<span>✅ No Carrinho</span><span class="secao-count">${comprados.length}</span>`;
    itensContainer.appendChild(headerComprados);

    comprados
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .forEach(item => itensContainer.appendChild(criarCardItem(item)));
  }

  // Eventos: Check (com sync automática em segundo plano)
  document.querySelectorAll('.btn-check').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = e.currentTarget.getAttribute('data-id');
      const item = await db.itens.get(id);
      if (!item) return;

      const atualizado = { ...item, comprado: !item.comprado };
      await db.itens.update(id, { comprado: atualizado.comprado });
      carregarDados();
      sincronizarItemSilencioso(atualizado);
    });
  });

  // Eventos: + e - (com sync automática em segundo plano)
  document.querySelectorAll('.btn-plus').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.currentTarget.getAttribute('data-id');
      const item = await db.itens.get(id);
      if (!item) return;
      const passo = (item.unidade === 'kg' || item.unidade === 'L') ? 0.5 : 1;
      const novaQtd = parseFloat((item.quantidade + passo).toFixed(3));
      await db.itens.update(id, { quantidade: novaQtd });
      carregarDados();
      sincronizarItemSilencioso({ ...item, quantidade: novaQtd });
    });
  });

  document.querySelectorAll('.btn-minus').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.currentTarget.getAttribute('data-id');
      const item = await db.itens.get(id);
      if (!item) return;
      const passo = (item.unidade === 'kg' || item.unidade === 'L') ? 0.5 : 1;
      if (item.quantidade > passo) {
        const novaQtd = parseFloat((item.quantidade - passo).toFixed(3));
        await db.itens.update(id, { quantidade: novaQtd });
        carregarDados();
        sincronizarItemSilencioso({ ...item, quantidade: novaQtd });
      } else {
        mostrarToast('Use a lixeira para remover', 'info');
      }
    });
  });

  // Editar Item
  document.querySelectorAll('.btn-editar').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const item = await db.itens.get(e.currentTarget.getAttribute('data-id'));
      if (item) {
        itemEmEdicaoId = item.id;
        inputs.nome.value = item.nome;
        inputs.qtd.value = item.quantidade;
        inputs.unidade.value = item.unidade || 'un';
        inputs.preco.value = parseFloat(item.preco_unitario).toFixed(2);
        if (inputs.secao) inputs.secao.value = item.secao || 'outros';
        abrirModalItem('Editar Produto');
      }
    });
  });

  // Excluir Item (com Modal Glassmorphism + Fila Offline)
  document.querySelectorAll('.btn-excluir').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = e.currentTarget.getAttribute('data-id');
      const item = await db.itens.get(id);

      const confirmou = await confirmarAcao({
        titulo: 'Excluir produto?',
        mensagem: `Remover "${item?.nome || 'este item'}" da sua lista?`,
        textoConfirmar: 'Excluir',
        textoCancelar: 'Cancelar',
        tipo: 'danger'
      });

      if (!confirmou) return;

      await excluirItemComSync(id);
      mostrarToast(`"${item?.nome || 'Item'}" removido`, 'delete');
      carregarDados();
    });
  });
}

inputBusca.addEventListener('input', carregarDados);

// ==========================================
// 5. MODAL DE PRODUTO (SALVAR + ATALHOS)
// ==========================================
const btnSalvarItem = document.getElementById('btn-salvar-item');

document.getElementById('btn-add-item').addEventListener('click', () => {
  itemEmEdicaoId = null;
  inputs.nome.value = '';
  inputs.qtd.value = 1;
  inputs.unidade.value = 'un';
  inputs.preco.value = '';
  if (inputs.secao) inputs.secao.value = 'outros';
  abrirModalItem('Adicionar Produto');
});

document.getElementById('btn-fechar-modal-item').addEventListener('click', () => {
  modalItem.style.display = 'none';
});

modalItem.addEventListener('click', (e) => {
  if (e.target === modalItem) modalItem.style.display = 'none';
});

[inputs.nome, inputs.qtd, inputs.preco].forEach(input => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnSalvarItem.click();
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (modalItem.style.display === 'flex') modalItem.style.display = 'none';
    if (modalCalculadora.style.display === 'flex') modalCalculadora.style.display = 'none';
  }
});

btnSalvarItem.addEventListener('click', async () => {
  const nome = inputs.nome.value.trim();
  if (!nome) return mostrarToast('Insira o nome do produto!', 'error');

  const payload = {
    nome,
    quantidade: parseFloat(inputs.qtd.value) || 1,
    unidade: inputs.unidade.value,
    preco_unitario: parseFloat(inputs.preco.value) || 0,
    secao: inputs.secao ? inputs.secao.value : 'outros'
  };

  let itemSalvo;
  if (itemEmEdicaoId) {
    await db.itens.update(itemEmEdicaoId, payload);
    itemSalvo = await db.itens.get(itemEmEdicaoId);
    mostrarToast(`"${nome}" atualizado!`, 'success');
  } else {
    itemSalvo = { ...payload, id: generateUUID(), lista_id: listaId, comprado: false, user_id: 'local' };
    await db.itens.add(itemSalvo);
    mostrarToast(`"${nome}" adicionado à lista!`, 'success');
  }

  modalItem.style.display = 'none';
  itemEmEdicaoId = null;
  await carregarDados();
  atualizarHistoricoProdutos();
  sincronizarItemSilencioso(itemSalvo);
});

// ==========================================
// 6. MENU FAB, VOZ E CÂMERA OCR
// ==========================================
const fabContainer = document.getElementById('fab-container');
const btnFabToggle = document.getElementById('btn-fab-toggle');
if (btnFabToggle) {
  btnFabToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    fabContainer.classList.toggle('active');
  });
}
document.addEventListener('click', (e) => {
  if (fabContainer && fabContainer.classList.contains('active') && !fabContainer.contains(e.target)) {
    fabContainer.classList.remove('active');
  }
});
document.querySelectorAll('.fab-menu .fab-action').forEach(btn => {
  btn.addEventListener('click', () => fabContainer.classList.remove('active'));
});

const btnMic = document.getElementById('btn-mic');
if ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recognition = new SpeechRecognition();
  recognition.lang = 'pt-BR';
  recognition.continuous = false;

  btnMic.addEventListener('click', () => {
    mostrarToast('Ouvindo...', 'info');
    btnMic.style.animation = 'spin 1s linear infinite';
    recognition.start();
  });

  recognition.onresult = (event) => {
    const transcricao = event.results[0][0].transcript;
    const nomeReconhecido = transcricao.charAt(0).toUpperCase() + transcricao.slice(1);
    const historico = historicoProdutos.get(normalizarTexto(nomeReconhecido));

    itemEmEdicaoId = null;
    inputs.nome.value = nomeReconhecido;
    inputs.qtd.value = 1;
    inputs.unidade.value = historico?.unidade || 'un';
    inputs.preco.value = historico?.preco > 0 ? historico.preco.toFixed(2) : '';
    if (inputs.secao) inputs.secao.value = historico?.secao || 'outros';

    abrirModalItem('Adicionar (Por Voz)', 'preco');
    mostrarToast('Produto reconhecido!', 'success');
  };
  recognition.onerror = () => mostrarToast('Não entendi.', 'error');
  recognition.onend = () => btnMic.style.animation = '';
} else {
  btnMic.style.display = 'none';
}

const inputCamera = document.getElementById('input-camera');
if (inputCamera) {
  inputCamera.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    mostrarToast('Lendo etiqueta com IA...', 'info', 4000);

    try {
      if (!window.Tesseract) throw new Error('Tesseract não carregado.');
      const { data: { text } } = await Tesseract.recognize(file, 'por');

      const priceMatch = text.match(/(?:R\$\s*)?(\d+[\.,]\d{2})/);
      const precoIdentificado = priceMatch ? parseFloat(priceMatch[1].replace(',', '.')) : 0;

      const linhas = text.split('\n').map(l => l.trim()).filter(l => l.length > 3);
      let nomeIdentificado = '';
      for (const linha of linhas) {
        if (/[a-zA-ZÀ-ÿ]{3,}/.test(linha) && !linha.toLowerCase().includes('r$')) {
          nomeIdentificado = linha.substring(0, 40);
          break;
        }
      }

      let unidadeDetectada = 'un';
      if (/\bkg\b|quilo/i.test(text)) unidadeDetectada = 'kg';
      else if (/\b\d+\s*l\b|litro/i.test(text)) unidadeDetectada = 'L';
      else if (/\b\d+\s*g\b/i.test(text)) unidadeDetectada = 'g';

      const historico = historicoProdutos.get(normalizarTexto(nomeIdentificado));

      itemEmEdicaoId = null;
      inputs.nome.value = nomeIdentificado;
      inputs.qtd.value = 1;
      inputs.unidade.value = unidadeDetectada;
      inputs.preco.value = precoIdentificado > 0 ? precoIdentificado.toFixed(2) : '';
      if (inputs.secao) inputs.secao.value = historico?.secao || 'outros';

      abrirModalItem('Confirmar Etiqueta (OCR)', nomeIdentificado ? 'preco' : 'nome');
      mostrarToast('Etiqueta lida! Revise e salve.', 'success');
    } catch (error) {
      console.error(error);
      mostrarToast('Não foi possível ler a etiqueta. Tente mais de perto.', 'error');
    } finally {
      inputCamera.value = '';
    }
  });
}

// ==========================================
// 7. CALCULADORA + COMPARADOR
// ==========================================
const modalCalculadora = document.getElementById('modal-calculadora');
const calcDisplay = document.getElementById('calc-display');
let expressaoCalc = '';

document.getElementById('btn-open-calc').addEventListener('click', () => modalCalculadora.style.display = 'flex');
document.getElementById('btn-close-calc').addEventListener('click', () => modalCalculadora.style.display = 'none');
modalCalculadora.addEventListener('click', (e) => { if (e.target === modalCalculadora) modalCalculadora.style.display = 'none'; });

document.querySelectorAll('.calc-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.calc-tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.getAttribute('data-tab');
    document.getElementById('tab-calc').style.display = tab === 'calc' ? 'block' : 'none';
    document.getElementById('tab-compare').style.display = tab === 'compare' ? 'block' : 'none';
  });
});

document.querySelectorAll('.calc-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    const val = e.target.getAttribute('data-val');
    const action = e.target.getAttribute('data-action');
    if (action === 'number' || action === 'operator') {
      if (calcDisplay.textContent === '0' && action !== 'operator' && val !== '.') expressaoCalc = val;
      else expressaoCalc += val;
      calcDisplay.textContent = expressaoCalc;
    } else if (action === 'clear') {
      expressaoCalc = '';
      calcDisplay.textContent = '0';
    } else if (action === 'delete') {
      expressaoCalc = expressaoCalc.toString().slice(0, -1);
      calcDisplay.textContent = expressaoCalc || '0';
    } else if (action === 'calculate') {
      try {
        const res = new Function('return ' + expressaoCalc)();
        expressaoCalc = Number.isInteger(res) ? res.toString() : res.toFixed(2);
        calcDisplay.textContent = expressaoCalc;
      } catch {
        calcDisplay.textContent = 'Erro';
        expressaoCalc = '';
      }
    }
  });
});

document.getElementById('btn-usar-valor').addEventListener('click', () => {
  const valorCalculado = parseFloat(calcDisplay.textContent);
  if (!isNaN(valorCalculado) && valorCalculado > 0) {
    modalCalculadora.style.display = 'none';
    if (!itemEmEdicaoId) { inputs.nome.value = ''; inputs.qtd.value = 1; inputs.unidade.value = 'un'; }
    inputs.preco.value = valorCalculado.toFixed(2);
    abrirModalItem(itemEmEdicaoId ? 'Editar Produto' : 'Adicionar Produto');
  } else {
    mostrarToast('Valor inválido!', 'error');
  }
});

const compInputs = {
  precoA: document.getElementById('comp-preco-a'),
  qtdA: document.getElementById('comp-qtd-a'),
  unA: document.getElementById('comp-un-a'),
  precoB: document.getElementById('comp-preco-b'),
  qtdB: document.getElementById('comp-qtd-b'),
  unB: document.getElementById('comp-un-b'),
  boxA: document.getElementById('compare-box-a'),
  boxB: document.getElementById('compare-box-b'),
  resultado: document.getElementById('comp-resultado'),
  btnUsar: document.getElementById('btn-usar-vencedor')
};

let precoVencedorComparador = 0;

function normalizarUnidade(qtd, un) {
  if (un === 'g') return { valor: qtd / 1000, grupo: 'massa', base: 'kg' };
  if (un === 'kg') return { valor: qtd, grupo: 'massa', base: 'kg' };
  if (un === 'ml') return { valor: qtd / 1000, grupo: 'volume', base: 'L' };
  if (un === 'L') return { valor: qtd, grupo: 'volume', base: 'L' };
  return { valor: qtd, grupo: 'unidade', base: 'un' };
}

function atualizarComparador() {
  const pA = parseFloat(compInputs.precoA?.value);
  const qA = parseFloat(compInputs.qtdA?.value);
  const pB = parseFloat(compInputs.precoB?.value);
  const qB = parseFloat(compInputs.qtdB?.value);

  compInputs.boxA?.classList.remove('winner');
  compInputs.boxB?.classList.remove('winner');
  compInputs.resultado?.classList.remove('warn');
  if (compInputs.btnUsar) compInputs.btnUsar.style.display = 'none';
  precoVencedorComparador = 0;

  if (!pA || !qA || !pB || !qB) {
    if (compInputs.resultado) compInputs.resultado.textContent = 'Preencha os dois produtos para descobrir qual compensa mais.';
    return;
  }

  const normA = normalizarUnidade(qA, compInputs.unA.value);
  const normB = normalizarUnidade(qB, compInputs.unB.value);

  if (normA.grupo !== normB.grupo) {
    compInputs.resultado.classList.add('warn');
    compInputs.resultado.textContent = 'Use unidades compatíveis (ex: g com kg, ou ml com L).';
    return;
  }

  const unitA = pA / normA.valor;
  const unitB = pB / normB.valor;

  if (Math.abs(unitA - unitB) < 0.001) {
    compInputs.resultado.innerHTML = `Empate! Ambos saem a <strong>R$ ${unitA.toFixed(2)} / ${normA.base}</strong>.`;
    precoVencedorComparador = Math.min(pA, pB);
  } else if (unitA < unitB) {
    const economiaPct = ((unitB - unitA) / unitB) * 100;
    compInputs.boxA.classList.add('winner');
    compInputs.resultado.innerHTML = `<strong>Opção A compensa ${economiaPct.toFixed(1)}% mais!</strong><br>A: R$ ${unitA.toFixed(2)}/${normA.base} vs B: R$ ${unitB.toFixed(2)}/${normB.base}`;
    precoVencedorComparador = pA;
  } else {
    const economiaPct = ((unitA - unitB) / unitA) * 100;
    compInputs.boxB.classList.add('winner');
    compInputs.resultado.innerHTML = `<strong>Opção B compensa ${economiaPct.toFixed(1)}% mais!</strong><br>B: R$ ${unitB.toFixed(2)}/${normB.base} vs A: R$ ${unitA.toFixed(2)}/${normA.base}`;
    precoVencedorComparador = pB;
  }

  compInputs.btnUsar.style.display = 'flex';
  compInputs.btnUsar.textContent = `Usar Preço Vencedor (R$ ${precoVencedorComparador.toFixed(2)})`;
}

['precoA', 'qtdA', 'unA', 'precoB', 'qtdB', 'unB'].forEach(k => {
  compInputs[k]?.addEventListener('input', atualizarComparador);
  compInputs[k]?.addEventListener('change', atualizarComparador);
});

compInputs.btnUsar?.addEventListener('click', () => {
  if (precoVencedorComparador > 0) {
    modalCalculadora.style.display = 'none';
    if (!itemEmEdicaoId) { inputs.nome.value = ''; inputs.qtd.value = 1; inputs.unidade.value = 'un'; }
    inputs.preco.value = precoVencedorComparador.toFixed(2);
    abrirModalItem(itemEmEdicaoId ? 'Editar Produto' : 'Adicionar Produto');
  }
});

// ==========================================
// 8. NUVEM BLINDADA (COM OUTBOX), IMPORT E SHARE
// ==========================================
document.getElementById('btn-sincronizar').addEventListener('click', async () => {
  const iconeSync = document.getElementById('btn-sincronizar').querySelector('span');
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return mostrarToast('Faça login para sincronizar!', 'error');

    iconeSync.style.animation = 'spin 1s linear infinite';
    const userId = session.user.id;

    // 1. Processa exclusões offline pendentes ANTES de puxar da nuvem
    await processarFilaOffline();

    // 2. Envia lista e itens locais
    const listaLocal = await db.listas.get(listaId);
    if (listaLocal) {
      const { error: errLista } = await supabase.from('listas').upsert(formatarPayloadLista(listaLocal, userId));
      if (errLista) throw new Error(errLista.message);
    }

    const itensLocais = await db.itens.where('lista_id').equals(listaId).toArray();
    if (itensLocais.length > 0) {
      const payloadItens = itensLocais.map(i => formatarPayloadItem(i, userId));
      const { error: errItens } = await supabase.from('itens').upsert(payloadItens);
      if (errItens) throw new Error(errItens.message);
    }

    // 3. Baixa estado consolidado da nuvem
    const { data: itensNuvem, error: errSelect } = await supabase.from('itens').select('*').eq('lista_id', listaId);
    if (errSelect) throw new Error(errSelect.message);

    if (itensNuvem) {
      await db.itens.where('lista_id').equals(listaId).delete();
      if (itensNuvem.length > 0) {
        await db.itens.bulkAdd(itensNuvem.map(i => ({ ...i, unidade: i.unidade || 'un', secao: i.secao || 'outros' })));
      }
    }

    mostrarToast('Sincronizado!', 'success');
    await carregarDados();
    atualizarHistoricoProdutos();
  } catch (error) {
    console.error(error);
    mostrarToast('Falha na Sync. Dados locais seguros.', 'error');
  } finally {
    iconeSync.style.animation = '';
  }
});

const inputImportar = document.getElementById('input-importar');
if (inputImportar) {
  inputImportar.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const extensao = file.name.split('.').pop().toLowerCase();
    try {
      const novosItens = [];
      if (extensao === 'txt' || extensao === 'csv') {
        const texto = await file.text();
        for (const linha of texto.split('\n')) {
          if (linha.trim() === '') continue;
          const partes = linha.split(',');
          novosItens.push({
            id: generateUUID(),
            lista_id: listaId,
            nome: partes[0].trim(),
            quantidade: parseFloat(partes[1]) || 1,
            preco_unitario: parseFloat(partes[2]) || 0,
            comprado: false,
            unidade: 'un',
            secao: 'outros',
            user_id: 'local'
          });
        }
      } else {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer);
        const dados = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
        for (const linha of dados) {
          const nome = linha.Nome || linha.nome || linha.Produto || linha.produto;
          if (!nome) continue;
          novosItens.push({
            id: generateUUID(),
            lista_id: listaId,
            nome: String(nome),
            quantidade: parseFloat(linha.Qtd || linha.Quantidade || 1),
            preco_unitario: parseFloat(linha.Preco || linha.Valor || 0),
            comprado: false,
            unidade: linha.Unidade || 'un',
            secao: linha.Secao || linha.secao || 'outros',
            user_id: 'local'
          });
        }
      }
      if (novosItens.length > 0) {
        await db.itens.bulkAdd(novosItens);
        for (const item of novosItens) sincronizarItemSilencioso(item);
      }
      mostrarToast('Mesclado com sucesso!', 'success');
      carregarDados();
    } catch {
      mostrarToast('Erro ao importar', 'error');
    }
    e.target.value = '';
  });
}

const btnShare = document.getElementById('btn-share');
if (btnShare) {
  btnShare.addEventListener('click', async () => {
    const lista = await db.listas.get(listaId);
    const itens = await db.itens.where('lista_id').equals(listaId).toArray();
    if (itens.length === 0) return mostrarToast('Lista vazia!', 'error');

    let texto = `🛒 *${lista.nome}*\n_Orçamento: R$ ${parseFloat(lista.orcamento).toFixed(2)}_\n\n`;
    let total = 0;
    itens.forEach(item => {
      const sub = item.quantidade * (parseFloat(item.preco_unitario) || 0);
      total += sub;
      texto += `${item.comprado ? '✅' : '➖'} ${item.quantidade}${item.unidade || 'un'} ${item.nome} - R$ ${sub.toFixed(2)}\n`;
    });
    texto += `\n💰 *Total Estimado: R$ ${total.toFixed(2)}*\n\n_Gerado via Smart List_`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Smart List', text: texto }); } catch {}
    } else {
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(texto)}`, '_blank');
    }
  });
}

// ==========================================
// 9. INICIALIZAÇÃO + REALTIME + ONLINE LISTENER
// ==========================================
carregarDados();
atualizarHistoricoProdutos();
iniciarListenerOnline(() => carregarDados());
assinarRealtimeLista(listaId, () => {
  carregarDados();
  atualizarHistoricoProdutos();
});
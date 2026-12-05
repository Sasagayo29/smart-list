import { db, generateUUID } from './db.js';
import { supabase } from './supabase.js';
import { mostrarToast, confirmarAcao } from './utils.js';
import {
  formatarPayloadLista,
  formatarPayloadItem,
  processarFilaOffline,
  sincronizarListaSilenciosa,
  sincronizarItemSilencioso,
  excluirListaComSync,
  iniciarListenerOnline,
  assinarRealtimeDashboard
} from './sync.js';
import * as XLSX from 'xlsx';

const btnNovaLista = document.getElementById('btn-nova-lista');
const modalLista = document.getElementById('modal-lista');
const tituloModalLista = modalLista.querySelector('h3');
const btnFecharModal = document.getElementById('btn-fechar-modal');
const btnSalvarLista = document.getElementById('btn-salvar-lista');
const emptyState = document.getElementById('empty-state');
const btnBaixarNuvem = document.getElementById('btn-baixar-nuvem');

const inputNomeLista = document.getElementById('input-nome-lista');
const inputOrcamentoLista = document.getElementById('input-orcamento-lista');

let listaEmEdicaoId = null;

const categoriasConfig = [
  { id: 'mercado', nome: 'Mercado', icone: 'shopping_cart', cor: '#3b82f6' },
  { id: 'farmacia', nome: 'Farmácia', icone: 'medical_services', cor: '#ef4444' },
  { id: 'construcao', nome: 'Construção', icone: 'handyman', cor: '#f59e0b' },
  { id: 'outros', nome: 'Outros', icone: 'category', cor: '#64748b' }
];

let categoriaSelecionada = 'mercado';

document.querySelectorAll('.cat-option').forEach(el => {
  el.addEventListener('click', (e) => {
    document.querySelectorAll('.cat-option').forEach(opt => opt.classList.remove('selected'));
    e.currentTarget.classList.add('selected');
    categoriaSelecionada = e.currentTarget.getAttribute('data-cat');
  });
});

// ==========================================
// 1. MODAL DE LISTA (FOCO + ATALHOS)
// ==========================================
function abrirModalLista(titulo) {
  tituloModalLista.textContent = titulo;
  modalLista.style.display = 'flex';
  setTimeout(() => inputNomeLista.focus(), 50);
}

btnNovaLista.addEventListener('click', () => {
  listaEmEdicaoId = null;
  inputNomeLista.value = '';
  inputOrcamentoLista.value = '';
  document.querySelectorAll('.cat-option').forEach(opt => opt.classList.remove('selected'));
  document.querySelector('.cat-option[data-cat="mercado"]').classList.add('selected');
  categoriaSelecionada = 'mercado';
  abrirModalLista('Criar Nova Lista');
});

btnFecharModal.addEventListener('click', () => {
  modalLista.style.display = 'none';
  listaEmEdicaoId = null;
});

modalLista.addEventListener('click', (e) => {
  if (e.target === modalLista) {
    modalLista.style.display = 'none';
    listaEmEdicaoId = null;
  }
});

[inputNomeLista, inputOrcamentoLista].forEach(input => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnSalvarLista.click();
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalLista.style.display === 'flex') {
    modalLista.style.display = 'none';
    listaEmEdicaoId = null;
  }
});

btnSalvarLista.addEventListener('click', async () => {
  const nome = inputNomeLista.value.trim();
  const orcamento = parseFloat(inputOrcamentoLista.value) || 0;
  if (!nome) return mostrarToast('Dê um nome para a sua lista!', 'error');

  let listaSalva;
  if (listaEmEdicaoId) {
    await db.listas.update(listaEmEdicaoId, { nome, orcamento, categoria: categoriaSelecionada });
    listaSalva = await db.listas.get(listaEmEdicaoId);
    mostrarToast('Lista atualizada com sucesso!', 'success');
  } else {
    listaSalva = {
      id: generateUUID(),
      nome,
      categoria: categoriaSelecionada,
      orcamento,
      arquivada: false,
      created_at: new Date().toISOString(),
      user_id: 'local'
    };
    await db.listas.add(listaSalva);
    mostrarToast('Lista criada com sucesso!', 'success');
  }

  modalLista.style.display = 'none';
  listaEmEdicaoId = null;
  await carregarListas();
  sincronizarListaSilenciosa(listaSalva);
});

// ==========================================
// 2. GRÁFICO DE DESEMPENHO
// ==========================================
let meuGrafico = null;
function renderizarGrafico(labels, orcamentos, gastos) {
  const ctx = document.getElementById('grafico-gastos');
  const section = document.getElementById('chart-section');
  if (!ctx || labels.length === 0) {
    if (section) section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  if (meuGrafico) meuGrafico.destroy();

  Chart.defaults.color = '#94a3b8';
  Chart.defaults.font.family = 'Inter';

  meuGrafico = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Orçamento (R$)', data: orcamentos, backgroundColor: '#334155', borderRadius: 4 },
        { label: 'Gasto Real (R$)', data: gastos, backgroundColor: '#0ea5e9', borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, grid: { color: '#1e293b' } },
        x: { grid: { display: false } }
      }
    }
  });
}

// ==========================================
// 3. RENDERIZAÇÃO: ATIVAS vs. ARQUIVADAS
// ==========================================
async function carregarListas() {
  const listas = await db.listas.toArray();
  const secaoDestaque = document.getElementById('secao-destaque');
  const listaDestaqueContainer = document.getElementById('lista-destaque-container');
  const secaoArquivadas = document.getElementById('secao-arquivadas');
  const listasArquivadasContainer = document.getElementById('listas-arquivadas-container');
  const qtdArquivadasSpan = document.getElementById('qtd-arquivadas');

  listaDestaqueContainer.innerHTML = '';
  listasArquivadasContainer.innerHTML = '';

  if (listas.length === 0) {
    emptyState.style.display = 'block';
    secaoDestaque.style.display = 'none';
    secaoArquivadas.style.display = 'none';
    renderizarGrafico([], [], []);
    return;
  }

  emptyState.style.display = 'none';
  const labels = [];
  const orcs = [];
  const gasts = [];

  listas.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

  const listasAtivas = listas.filter(l => !l.arquivada);
  const listasArquivadas = listas.filter(l => Boolean(l.arquivada));

  async function criarCardLista(lista, isDestaque = false) {
    const orcamento = parseFloat(lista.orcamento) || 0;
    const dataFormatada = new Date(lista.created_at || new Date()).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const catDetalhes = categoriasConfig.find(c => c.id === lista.categoria) || categoriasConfig[3];
    const itensDaLista = await db.itens.where('lista_id').equals(lista.id).toArray();
    const gastoTotal = itensDaLista.reduce((acc, item) => acc + (item.quantidade * (parseFloat(item.preco_unitario) || 0)), 0);
    const compradosCount = itensDaLista.filter(i => i.comprado).length;
    const todaConcluida = itensDaLista.length > 0 && compradosCount === itensDaLista.length;

    labels.push(lista.nome);
    orcs.push(orcamento);
    gasts.push(gastoTotal);

    let porcentagem = orcamento > 0 ? (gastoTotal / orcamento) * 100 : 0;
    if (porcentagem > 100) porcentagem = 100;
    const corBarra = porcentagem > 90 ? 'var(--danger)' : catDetalhes.cor;

    const card = document.createElement('div');
    card.className = `lista-card ${isDestaque ? 'card-destaque' : ''}`;

    const badgeStatus = lista.arquivada
      ? ''
      : todaConcluida
        ? '<span style="background: rgba(16, 185, 129, 0.2); color: var(--success); font-size: 0.7rem; padding: 2px 8px; border-radius: 99px; font-weight: 700;">100%</span>'
        : isDestaque
          ? '<span style="background: rgba(14, 165, 233, 0.2); color: var(--primary-color); font-size: 0.7rem; padding: 2px 8px; border-radius: 99px; font-weight: 700;">ATUAL</span>'
          : '';

    card.innerHTML = `
      <div style="display: flex; align-items: center; gap: 1rem; margin-bottom: 1.25rem;">
        <div class="cat-icon-card" style="background-color: ${catDetalhes.cor}; margin: 0; flex-shrink: 0; width: 48px; height: 48px; border-radius: 12px;">
          <span class="material-symbols-rounded" style="font-size: 1.8rem;">${catDetalhes.icone}</span>
        </div>
        <div style="overflow: hidden; flex: 1;">
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <h3 style="margin: 0 0 0.2rem 0; font-size: 1.15rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-main);">${lista.nome}</h3>
            ${badgeStatus}
          </div>
          <span style="color: var(--text-muted); font-size: 0.85rem; font-weight: 500;">${dataFormatada} • ${compradosCount}/${itensDaLista.length} itens</span>
        </div>
      </div>

      <div class="progress-container" style="margin-top: 0; margin-bottom: 1.25rem;">
        <div class="progress-labels">
          <span style="font-weight: 700; color: var(--text-main);">R$ ${gastoTotal.toFixed(2)}</span>
          <span>R$ ${orcamento.toFixed(2)}</span>
        </div>
        <div class="progress-bar-bg">
          <div class="progress-fill" style="width: ${porcentagem}%; background-color: ${corBarra};"></div>
        </div>
      </div>

      <div style="display: flex; justify-content: flex-end; align-items: center; gap: 0.5rem; border-top: 1px solid var(--border-color); padding-top: 1rem;">
        <button class="btn-icon btn-arquivar-lista" data-id="${lista.id}" style="color: ${lista.arquivada ? 'var(--success)' : '#f59e0b'}; width: 38px; height: 38px;" title="${lista.arquivada ? 'Reativar lista' : 'Arquivar lista'}">
          <span class="material-symbols-rounded" style="font-size: 1.3rem;">${lista.arquivada ? 'unarchive' : 'inventory_2'}</span>
        </button>
        <button class="btn-icon btn-editar-lista" data-id="${lista.id}" style="color: var(--primary-color); width: 38px; height: 38px;" title="Editar">
          <span class="material-symbols-rounded" style="font-size: 1.3rem;">edit</span>
        </button>
        <button class="btn-icon btn-clonar" data-id="${lista.id}" style="color: var(--text-muted); width: 38px; height: 38px;" title="Duplicar">
          <span class="material-symbols-rounded" style="font-size: 1.3rem;">content_copy</span>
        </button>
        <button class="btn-icon btn-excluir-lista" data-id="${lista.id}" style="color: var(--danger); width: 38px; height: 38px;" title="Excluir">
          <span class="material-symbols-rounded" style="font-size: 1.3rem;">delete</span>
        </button>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (!e.target.closest('button')) {
        window.location.href = `/lista.html?id=${lista.id}`;
      }
    });

    return card;
  }

  if (listasAtivas.length > 0) {
    for (let idx = 0; idx < listasAtivas.length; idx++) {
      const card = await criarCardLista(listasAtivas[idx], idx === 0);
      listaDestaqueContainer.appendChild(card);
    }
    secaoDestaque.style.display = 'block';
  } else {
    secaoDestaque.style.display = 'none';
  }

  if (listasArquivadas.length > 0) {
    qtdArquivadasSpan.textContent = listasArquivadas.length;
    for (const l of listasArquivadas) {
      const card = await criarCardLista(l, false);
      listasArquivadasContainer.appendChild(card);
    }
    secaoArquivadas.style.display = 'block';
  } else {
    secaoArquivadas.style.display = 'none';
  }

  vincularAcoesListas();
  renderizarGrafico(labels.slice(0, 5), orcs.slice(0, 5), gasts.slice(0, 5));
}

// ==========================================
// 4. AÇÕES DOS CARDS
// ==========================================
function vincularAcoesListas() {
  // Arquivar / Reativar
  document.querySelectorAll('.btn-arquivar-lista').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = e.currentTarget.getAttribute('data-id');
      const lista = await db.listas.get(id);
      if (!lista) return;

      const novoEstado = !lista.arquivada;
      await db.listas.update(id, { arquivada: novoEstado });
      mostrarToast(novoEstado ? `"${lista.nome}" arquivada` : `"${lista.nome}" reativada!`, 'info');
      await carregarListas();
      sincronizarListaSilenciosa({ ...lista, arquivada: novoEstado });
    });
  });

  // Editar
  document.querySelectorAll('.btn-editar-lista').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = e.currentTarget.getAttribute('data-id');
      const lista = await db.listas.get(id);
      if (lista) {
        listaEmEdicaoId = lista.id;
        inputNomeLista.value = lista.nome;
        inputOrcamentoLista.value = parseFloat(lista.orcamento).toFixed(2);
        document.querySelectorAll('.cat-option').forEach(opt => opt.classList.remove('selected'));
        const catOption = document.querySelector(`.cat-option[data-cat="${lista.categoria}"]`);
        if (catOption) catOption.classList.add('selected');
        categoriaSelecionada = lista.categoria;
        abrirModalLista('Editar Lista');
      }
    });
  });

  // Excluir (Modal Glassmorphism + Fila Offline)
  document.querySelectorAll('.btn-excluir-lista').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = e.currentTarget.getAttribute('data-id');
      const lista = await db.listas.get(id);

      const confirmou = await confirmarAcao({
        titulo: 'Excluir lista?',
        mensagem: `A lista "${lista?.nome || 'selecionada'}" e todos os seus produtos serão removidos.`,
        textoConfirmar: 'Excluir',
        textoCancelar: 'Cancelar',
        tipo: 'danger'
      });

      if (!confirmou) return;

      await excluirListaComSync(id);
      mostrarToast(`Lista "${lista?.nome || ''}" excluída`, 'delete');
      carregarListas();
    });
  });

  // Clonar
  document.querySelectorAll('.btn-clonar').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = e.currentTarget.getAttribute('data-id');
      const listaAntiga = await db.listas.get(id);
      const itensAntigos = await db.itens.where('lista_id').equals(id).toArray();
      const novaListaId = generateUUID();

      const novaLista = {
        ...listaAntiga,
        id: novaListaId,
        nome: listaAntiga.nome + ' (Cópia)',
        arquivada: false,
        created_at: new Date().toISOString(),
        user_id: 'local'
      };
      await db.listas.add(novaLista);

      const novosItens = itensAntigos.map(item => ({
        ...item,
        id: generateUUID(),
        lista_id: novaListaId,
        comprado: false,
        secao: item.secao || 'outros',
        user_id: 'local'
      }));
      if (novosItens.length > 0) await db.itens.bulkAdd(novosItens);

      mostrarToast('Lista duplicada!', 'success');
      await carregarListas();

      await sincronizarListaSilenciosa(novaLista);
      for (const item of novosItens) sincronizarItemSilencioso(item);
    });
  });
}

// Gaveta de Arquivadas
const btnToggleArquivadas = document.getElementById('btn-toggle-arquivadas');
const gavetaArquivadas = document.getElementById('listas-arquivadas-container');
const iconePastaSeta = document.getElementById('icone-pasta-seta');

if (btnToggleArquivadas) {
  btnToggleArquivadas.addEventListener('click', () => {
    const fechado = gavetaArquivadas.style.display === 'none';
    gavetaArquivadas.style.display = fechado ? 'grid' : 'none';
    iconePastaSeta.style.transform = fechado ? 'rotate(180deg)' : 'rotate(0deg)';
  });
}

// ==========================================
// 5. AUTENTICAÇÃO, IMPORTAÇÃO E SYNC GLOBAL
// ==========================================
async function verificarUsuario() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    btnBaixarNuvem.style.display = 'flex';
    assinarRealtimeDashboard(() => carregarListas());
  }
}
verificarUsuario();

const inputImportDashboard = document.getElementById('input-import-dashboard');
if (inputImportDashboard) {
  inputImportDashboard.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const extensao = file.name.split('.').pop().toLowerCase();
    const nomeLista = file.name.replace(/\.[^/.]+$/, '');
    const novaListaId = generateUUID();

    try {
      const novaLista = {
        id: novaListaId,
        nome: `Importada: ${nomeLista}`,
        categoria: 'outros',
        orcamento: 0,
        arquivada: false,
        created_at: new Date().toISOString(),
        user_id: 'local'
      };
      await db.listas.add(novaLista);

      const novosItens = [];
      if (extensao === 'txt' || extensao === 'csv') {
        const texto = await file.text();
        for (const linha of texto.split('\n')) {
          if (linha.trim() === '') continue;
          const partes = linha.split(',');
          novosItens.push({
            id: generateUUID(),
            lista_id: novaListaId,
            nome: partes[0].trim(),
            quantidade: parseFloat(partes[1]) || 1,
            unidade: 'un',
            preco_unitario: parseFloat(partes[2]) || 0,
            comprado: false,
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
            lista_id: novaListaId,
            nome: String(nome),
            quantidade: parseFloat(linha.Qtd || linha.Quantidade || 1),
            unidade: linha.Unidade || 'un',
            preco_unitario: parseFloat(linha.Preco || linha.Valor || 0),
            comprado: false,
            secao: linha.Secao || linha.secao || 'outros',
            user_id: 'local'
          });
        }
      }

      if (novosItens.length > 0) await db.itens.bulkAdd(novosItens);
      mostrarToast('Lista importada com sucesso!', 'success');
      await carregarListas();

      await sincronizarListaSilenciosa(novaLista);
      for (const item of novosItens) sincronizarItemSilencioso(item);
    } catch {
      mostrarToast('Erro ao importar arquivo', 'error');
    }
    e.target.value = '';
  });
}

// Sincronização Global Blindada (com Outbox + Trava Anti-Apagão)
btnBaixarNuvem.addEventListener('click', async () => {
  const icone = btnBaixarNuvem.querySelector('span');
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return window.location.href = '/login.html';

    icone.style.animation = 'spin 1s linear infinite';
    const userId = session.user.id;

    // 1. Aplica primeiro exclusões feitas offline
    await processarFilaOffline();

    const listasLocais = await db.listas.toArray();
    const itensLocais = await db.itens.toArray();

    // 2. Envia listas e itens locais
    if (listasLocais.length > 0) {
      const { error: errListas } = await supabase
        .from('listas')
        .upsert(listasLocais.map(l => formatarPayloadLista(l, userId)));
      if (errListas) throw new Error('Falha ao enviar listas: ' + errListas.message);
    }

    if (itensLocais.length > 0) {
      const { error: errItens } = await supabase
        .from('itens')
        .upsert(itensLocais.map(i => formatarPayloadItem(i, userId)));
      if (errItens) throw new Error('Falha ao enviar itens: ' + errItens.message);
    }

    // 3. Baixa estado atualizado da nuvem
    const [resListas, resItens] = await Promise.all([
      supabase.from('listas').select('*').eq('user_id', userId),
      supabase.from('itens').select('*').eq('user_id', userId)
    ]);

    if (resListas.error) throw new Error('Falha ao baixar listas: ' + resListas.error.message);
    if (resItens.error) throw new Error('Falha ao baixar itens: ' + resItens.error.message);

    const listasNuvem = resListas.data || [];
    const itensNuvem = resItens.data || [];

    // 4. Trava anti-apagão
    if (listasLocais.length > 0 && listasNuvem.length === 0) {
      throw new Error('Proteção ativada: a nuvem retornou vazia. Dados locais preservados.');
    }

    await db.listas.clear();
    await db.itens.clear();
    if (listasNuvem.length > 0) {
      await db.listas.bulkAdd(listasNuvem.map(l => ({ ...l, arquivada: Boolean(l.arquivada) })));
    }
    if (itensNuvem.length > 0) {
      await db.itens.bulkAdd(itensNuvem.map(i => ({ ...i, unidade: i.unidade || 'un', secao: i.secao || 'outros' })));
    }

    carregarListas();
    mostrarToast('Sincronização completa!', 'success');
  } catch (error) {
    console.error('Erro na sincronização global:', error);
    mostrarToast('Falha na nuvem. Seus dados locais estão seguros.', 'error');
  } finally {
    icone.style.animation = '';
  }
});

carregarListas();
iniciarListenerOnline(() => carregarListas());
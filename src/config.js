import { supabase } from './supabase.js';
import { db } from './db.js';
import { mostrarToast, confirmarAcao } from './utils.js';

async function carregarPerfil() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    document.getElementById('user-email').textContent = session.user.email;
  } else {
    document.getElementById('user-email').textContent = 'Conta Local (Offline)';
    document.getElementById('btn-logout').innerHTML = '<span class="material-symbols-rounded">login</span> Fazer Login';
    document.getElementById('btn-logout').style.backgroundColor = 'var(--primary-color)';
  }
}

// 🌓 LÓGICA DO TEMA CLARO/ESCURO
const btnTema = document.getElementById('btn-tema');
const iconeTema = document.getElementById('icone-tema');
const textoTema = document.getElementById('texto-tema');

function aplicarTema(isLight) {
  document.documentElement.classList.toggle('light-theme', isLight);
  document.body.classList.toggle('light-theme', isLight);
  iconeTema.textContent = isLight ? 'light_mode' : 'dark_mode';
  textoTema.textContent = isLight ? 'Aparência (Claro)' : 'Aparência (Escuro)';
}

// Inicia sincronizado com a preferência salva
aplicarTema(localStorage.getItem('theme') === 'light');

btnTema.addEventListener('click', () => {
  const isLight = !document.documentElement.classList.contains('light-theme');
  localStorage.setItem('theme', isLight ? 'light' : 'dark');
  aplicarTema(isLight);
  mostrarToast(isLight ? 'Tema Claro ativado!' : 'Tema Escuro ativado!', 'success');
});

// 🚪 SAIR DA CONTA (com Modal Glassmorphism)
document.getElementById('btn-logout').addEventListener('click', async () => {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return window.location.href = '/login.html';

  const confirmou = await confirmarAcao({
    titulo: 'Sair da conta?',
    mensagem: 'Dados ainda não sincronizados neste aparelho serão limpos ao desconectar.',
    textoConfirmar: 'Sair',
    textoCancelar: 'Cancelar',
    tipo: 'warning'
  });

  if (!confirmou) return;

  await supabase.auth.signOut();
  await Promise.all([
    db.listas.clear(),
    db.itens.clear(),
    db.sync_queue.clear()
  ]);
  window.location.href = '/login.html';
});

// 🧹 LIMPAR BANCO LOCAL (com Modal Glassmorphism)
document.getElementById('btn-limpar-cache').addEventListener('click', async () => {
  const confirmou = await confirmarAcao({
    titulo: 'Limpar dados locais?',
    mensagem: 'Isso apaga listas, itens e pendências salvos apenas neste aparelho.',
    textoConfirmar: 'Limpar tudo',
    textoCancelar: 'Cancelar',
    tipo: 'danger'
  });

  if (!confirmou) return;

  await Promise.all([
    db.listas.clear(),
    db.itens.clear(),
    db.sync_queue.clear()
  ]);
  mostrarToast('Banco local limpo com sucesso!', 'delete');
});

carregarPerfil();
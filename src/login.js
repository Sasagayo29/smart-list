import { supabase } from './supabase.js';
import { mostrarToast } from './utils.js';

const inputEmail = document.getElementById('input-email');
const inputSenha = document.getElementById('input-senha');
const btnEntrar = document.getElementById('btn-entrar');
const btnIrCadastro = document.getElementById('btn-ir-cadastro');
const msgErro = document.getElementById('msg-erro');

async function checarSessao() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    window.location.href = '/';
  }
}
checarSessao();

function mostrarErro(mensagem) {
  msgErro.textContent = mensagem;
  msgErro.style.display = 'block';
  mostrarToast(mensagem, 'error');
}

[inputEmail, inputSenha].forEach((input) => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnEntrar.click();
    }
  });
});

btnEntrar.addEventListener('click', async () => {
  msgErro.style.display = 'none';
  const email = inputEmail.value.trim();
  const password = inputSenha.value;

  if (!email || !password) return mostrarErro('Preencha todos os campos!');

  const textoOriginal = btnEntrar.textContent;
  btnEntrar.textContent = 'Entrando...';
  btnEntrar.disabled = true;

  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      mostrarErro('Credenciais inválidas. Tente novamente.');
      btnEntrar.textContent = textoOriginal;
      btnEntrar.disabled = false;
      return;
    }

    mostrarToast('Bem-vindo de volta!', 'success');
    setTimeout(() => {
      window.location.href = '/';
    }, 600);
  } catch {
    mostrarErro('Erro de conexão ao tentar entrar.');
    btnEntrar.textContent = textoOriginal;
    btnEntrar.disabled = false;
  }
});

if (btnIrCadastro) {
  btnIrCadastro.addEventListener('click', () => {
    window.location.href = '/cadastro.html';
  });
}
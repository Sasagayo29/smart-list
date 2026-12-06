import { supabase } from './supabase.js';
import { mostrarToast } from './utils.js';

const inputEmail = document.getElementById('input-email-cad');
const inputSenha = document.getElementById('input-senha-cad');
const inputSenhaConf = document.getElementById('input-senha-conf');
const btnCadastrar = document.getElementById('btn-cadastrar-novo');
const btnVoltar = document.getElementById('btn-voltar-login');
const msgErro = document.getElementById('msg-erro-cad');

function mostrarErro(mensagem) {
  msgErro.textContent = mensagem;
  msgErro.style.display = 'block';
  mostrarToast(mensagem, 'error');
}

btnVoltar.addEventListener('click', () => {
  window.location.href = '/login.html';
});

[inputEmail, inputSenha, inputSenhaConf].forEach((input) => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnCadastrar.click();
    }
  });
});

btnCadastrar.addEventListener('click', async () => {
  msgErro.style.display = 'none';
  const email = inputEmail.value.trim();
  const password = inputSenha.value;
  const confirmPassword = inputSenhaConf.value;

  if (!email || !password || !confirmPassword) {
    return mostrarErro('Preencha todos os campos!');
  }

  if (password !== confirmPassword) {
    return mostrarErro('As senhas não coincidem!');
  }

  if (password.length < 6) {
    return mostrarErro('A senha deve ter pelo menos 6 caracteres.');
  }

  const textoOriginal = btnCadastrar.textContent;
  btnCadastrar.textContent = 'Criando conta...';
  btnCadastrar.disabled = true;

  try {
    const { error } = await supabase.auth.signUp({ email, password });

    if (error) {
      mostrarErro('Erro ao criar conta: ' + error.message);
      btnCadastrar.textContent = textoOriginal;
      btnCadastrar.disabled = false;
      return;
    }

    mostrarToast('Conta criada com sucesso! Redirecionando...', 'success');
    setTimeout(() => {
      window.location.href = '/';
    }, 1000);
  } catch {
    mostrarErro('Sem conexão para criar a conta agora.');
    btnCadastrar.textContent = textoOriginal;
    btnCadastrar.disabled = false;
  }
});
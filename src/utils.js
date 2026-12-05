// ==========================================
// 1. TOASTS GLASSMORPHISM COM PROGRESSO
// ==========================================
export function mostrarToast(mensagem, tipo = 'info', duracao = 3000) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const icones = {
    success: 'check_circle',
    error: 'error',
    warning: 'warning',
    delete: 'delete',
    info: 'info'
  };

  const toast = document.createElement('div');
  toast.className = `toast ${tipo}`;
  toast.style.setProperty('--toast-duration', `${duracao}ms`);

  const badge = document.createElement('div');
  badge.className = 'toast-icon-badge';
  const icon = document.createElement('span');
  icon.className = 'material-symbols-rounded toast-icon';
  icon.textContent = icones[tipo] || 'info';
  badge.appendChild(icon);

  const texto = document.createElement('span');
  texto.className = 'toast-message';
  texto.textContent = mensagem;

  const progress = document.createElement('div');
  progress.className = 'toast-progress';

  toast.append(badge, texto, progress);
  container.appendChild(toast);

  const remover = () => {
    if (toast.classList.contains('toast-exit')) return;
    toast.classList.add('toast-exit');
    setTimeout(() => toast.remove(), 300);
  };

  const timer = setTimeout(remover, duracao);

  // Permite dispensar tocando no toast
  toast.addEventListener('click', () => {
    clearTimeout(timer);
    remover();
  });
}

// ==========================================
// 2. MODAL DE CONFIRMAÇÃO (SUBSTITUI confirm())
// ==========================================
export function confirmarAcao({
  titulo = 'Confirmar ação',
  mensagem = 'Tem certeza que deseja continuar?',
  textoConfirmar = 'Confirmar',
  textoCancelar = 'Cancelar',
  tipo = 'danger' // 'danger' | 'primary' | 'warning'
} = {}) {
  return new Promise((resolve) => {
    const icones = {
      danger: 'delete_forever',
      warning: 'warning',
      primary: 'help'
    };

    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';

    const card = document.createElement('div');
    card.className = `confirm-modal ${tipo}`;

    const iconWrap = document.createElement('div');
    iconWrap.className = 'confirm-icon-wrap';
    const icon = document.createElement('span');
    icon.className = 'material-symbols-rounded';
    icon.textContent = icones[tipo] || 'help';
    iconWrap.appendChild(icon);

    const h3 = document.createElement('h3');
    h3.className = 'confirm-title';
    h3.textContent = titulo;

    const p = document.createElement('p');
    p.className = 'confirm-message';
    p.textContent = mensagem;

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';

    const btnCancelar = document.createElement('button');
    btnCancelar.type = 'button';
    btnCancelar.className = 'btn-confirm-cancel';
    btnCancelar.textContent = textoCancelar;

    const btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.className = `btn-confirm-ok ${tipo}`;
    btnOk.textContent = textoConfirmar;

    actions.append(btnCancelar, btnOk);
    card.append(iconWrap, h3, p, actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => overlay.classList.add('open'));

    const fechar = (resultado) => {
      document.removeEventListener('keydown', onKeyDown);
      overlay.classList.remove('open');
      setTimeout(() => {
        overlay.remove();
        resolve(resultado);
      }, 220);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') fechar(false);
    };

    btnCancelar.addEventListener('click', () => fechar(false));
    btnOk.addEventListener('click', () => fechar(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) fechar(false);
    });
    document.addEventListener('keydown', onKeyDown);
  });
}
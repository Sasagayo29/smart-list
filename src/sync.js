import { db } from './db.js';
import { supabase } from './supabase.js';

export function formatarPayloadLista(lista, userId) {
  return {
    id: lista.id,
    nome: lista.nome,
    categoria: lista.categoria || 'outros',
    orcamento: parseFloat(lista.orcamento) || 0,
    arquivada: Boolean(lista.arquivada),
    created_at: lista.created_at || new Date().toISOString(),
    user_id: userId
  };
}

export function formatarPayloadItem(item, userId) {
  return {
    id: item.id,
    lista_id: item.lista_id,
    nome: item.nome,
    quantidade: parseFloat(item.quantidade) || 1,
    unidade: item.unidade || 'un',
    preco_unitario: parseFloat(item.preco_unitario) || 0,
    comprado: Boolean(item.comprado),
    secao: item.secao || 'outros',
    user_id: userId
  };
}

async function obterSessaoAtiva() {
  if (!navigator.onLine) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session;
  } catch {
    return null;
  }
}

// ==========================================
// 1. FILA OFFLINE (OUTBOX) PARA EXCLUSÕES
// ==========================================
export async function enfileirarExclusao(tabela, registroId) {
  const jaExiste = await db.sync_queue
    .where('registro_id').equals(registroId)
    .filter(q => q.tabela === tabela && q.acao === 'delete')
    .first();

  if (!jaExiste) {
    await db.sync_queue.add({
      tabela,
      acao: 'delete',
      registro_id: registroId,
      created_at: new Date().toISOString()
    });
  }
}

export async function processarFilaOffline() {
  const session = await obterSessaoAtiva();
  if (!session) return { processados: 0, pendentes: await db.sync_queue.count() };

  const fila = await db.sync_queue.orderBy('queue_id').toArray();
  let processados = 0;

  for (const op of fila) {
    try {
      if (op.acao === 'delete' && op.tabela === 'listas') {
        const { error: errItens } = await supabase.from('itens').delete().eq('lista_id', op.registro_id);
        if (errItens) throw errItens;
        const { error: errLista } = await supabase.from('listas').delete().eq('id', op.registro_id);
        if (errLista) throw errLista;
      } else if (op.acao === 'delete' && op.tabela === 'itens') {
        const { error } = await supabase.from('itens').delete().eq('id', op.registro_id);
        if (error) throw error;
      }

      await db.sync_queue.delete(op.queue_id);
      processados++;
    } catch (err) {
      console.warn('Pendência mantida na fila offline:', op, err.message);
    }
  }

  return { processados, pendentes: await db.sync_queue.count() };
}

// ==========================================
// 2. SINCRONIZAÇÃO EM SEGUNDO PLANO (PUSH)
// ==========================================
export async function sincronizarListaSilenciosa(lista) {
  const session = await obterSessaoAtiva();
  if (!session || !lista) return false;

  try {
    const payload = formatarPayloadLista(lista, session.user.id);
    const { error } = await supabase.from('listas').upsert(payload);
    if (error) throw error;
    if (lista.user_id !== session.user.id) {
      await db.listas.update(lista.id, { user_id: session.user.id });
    }
    return true;
  } catch (err) {
    console.warn('Sync silenciosa de lista adiada:', err.message);
    return false;
  }
}

export async function sincronizarItemSilencioso(item) {
  const session = await obterSessaoAtiva();
  if (!session || !item) return false;

  try {
    // Garante que a lista pai já exista na nuvem antes de subir o item
    const listaPai = await db.listas.get(item.lista_id);
    if (listaPai && listaPai.user_id === 'local') {
      await sincronizarListaSilenciosa(listaPai);
    }

    const payload = formatarPayloadItem(item, session.user.id);
    const { error } = await supabase.from('itens').upsert(payload);
    if (error) throw error;
    if (item.user_id !== session.user.id) {
      await db.itens.update(item.id, { user_id: session.user.id });
    }
    return true;
  } catch (err) {
    console.warn('Sync silenciosa de item adiada:', err.message);
    return false;
  }
}

export async function excluirListaComSync(listaId) {
  await db.itens.where('lista_id').equals(listaId).delete();
  await db.listas.delete(listaId);

  const session = await obterSessaoAtiva();
  if (!session) {
    await enfileirarExclusao('listas', listaId);
    return;
  }

  try {
    const { error: errItens } = await supabase.from('itens').delete().eq('lista_id', listaId);
    if (errItens) throw errItens;
    const { error: errLista } = await supabase.from('listas').delete().eq('id', listaId);
    if (errLista) throw errLista;
  } catch {
    await enfileirarExclusao('listas', listaId);
  }
}

export async function excluirItemComSync(itemId) {
  await db.itens.delete(itemId);

  const session = await obterSessaoAtiva();
  if (!session) {
    await enfileirarExclusao('itens', itemId);
    return;
  }

  try {
    const { error } = await supabase.from('itens').delete().eq('id', itemId);
    if (error) throw error;
  } catch {
    await enfileirarExclusao('itens', itemId);
  }
}

// ==========================================
// 3. RECONEXÃO AUTOMÁTICA (EVENTO ONLINE)
// ==========================================
export function iniciarListenerOnline(aoSincronizar) {
  const sincronizarPendencias = async () => {
    const session = await obterSessaoAtiva();
    if (!session) return;

    await processarFilaOffline();

    // Envia registros criados enquanto o aparelho estava offline
    const listasLocais = await db.listas.where('user_id').equals('local').toArray();
    for (const l of listasLocais) await sincronizarListaSilenciosa(l);

    const itensLocais = await db.itens.where('user_id').equals('local').toArray();
    for (const i of itensLocais) await sincronizarItemSilencioso(i);

    if (typeof aoSincronizar === 'function') aoSincronizar();
  };

  window.addEventListener('online', sincronizarPendencias);
  if (navigator.onLine) sincronizarPendencias();
}

// ==========================================
// 4. SUPABASE REALTIME (ATUALIZAÇÃO AO VIVO)
// ==========================================
export async function assinarRealtimeLista(listaId, onUpdate) {
  const session = await obterSessaoAtiva();
  if (!session) return null;

  let timerDebounce = null;
  const notificar = () => {
    clearTimeout(timerDebounce);
    timerDebounce = setTimeout(() => onUpdate(), 150);
  };

  const canal = supabase
    .channel(`realtime-lista-${listaId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'itens', filter: `lista_id=eq.${listaId}` },
      async (payload) => {
        if (payload.eventType === 'DELETE') {
          if (payload.old?.id) {
            await db.itens.delete(payload.old.id);
            notificar();
          }
          return;
        }

        const registro = payload.new;
        if (!registro?.id) return;

        // Evita ressuscitar item que acabou de ser apagado na fila local
        const pendenteDelete = await db.sync_queue
          .where('registro_id').equals(registro.id)
          .filter(q => q.tabela === 'itens' && q.acao === 'delete')
          .first();
        if (pendenteDelete) return;

        await db.itens.put({
          ...registro,
          unidade: registro.unidade || 'un',
          secao: registro.secao || 'outros'
        });
        notificar();
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'listas', filter: `id=eq.${listaId}` },
      async (payload) => {
        if (payload.new?.id) {
          await db.listas.put({ ...payload.new, arquivada: Boolean(payload.new.arquivada) });
          notificar();
        }
      }
    )
    .subscribe();

  return canal;
}

export async function assinarRealtimeDashboard(onUpdate) {
  const session = await obterSessaoAtiva();
  if (!session) return null;

  const userId = session.user.id;
  let timerDebounce = null;
  const notificar = () => {
    clearTimeout(timerDebounce);
    timerDebounce = setTimeout(() => onUpdate(), 200);
  };

  const canal = supabase
    .channel(`realtime-dashboard-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'listas', filter: `user_id=eq.${userId}` },
      async (payload) => {
        if (payload.eventType === 'DELETE') {
          if (payload.old?.id) {
            await db.itens.where('lista_id').equals(payload.old.id).delete();
            await db.listas.delete(payload.old.id);
            notificar();
          }
          return;
        }
        if (payload.new?.id) {
          const pendenteDelete = await db.sync_queue
            .where('registro_id').equals(payload.new.id)
            .filter(q => q.tabela === 'listas' && q.acao === 'delete')
            .first();
          if (pendenteDelete) return;

          await db.listas.put({ ...payload.new, arquivada: Boolean(payload.new.arquivada) });
          notificar();
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'itens', filter: `user_id=eq.${userId}` },
      async (payload) => {
        if (payload.eventType === 'DELETE') {
          if (payload.old?.id) {
            await db.itens.delete(payload.old.id);
            notificar();
          }
          return;
        }
        if (payload.new?.id) {
          await db.itens.put({
            ...payload.new,
            unidade: payload.new.unidade || 'un',
            secao: payload.new.secao || 'outros'
          });
          notificar();
        }
      }
    )
    .subscribe();

  return canal;
}
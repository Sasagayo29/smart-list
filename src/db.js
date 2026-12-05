import Dexie from 'dexie';

// 1. Inicializa o banco de dados local
export const db = new Dexie('SmartListDB_v2');

// Versão 1 (mantida para compatibilidade na migração)
db.version(1).stores({
  listas: 'id, nome, categoria, created_at, user_id',
  itens: 'id, lista_id, nome, comprado, user_id'
});

// Versão 2: arquivamento real, seções/corredores e fila de pendências offline (Outbox)
db.version(2).stores({
  listas: 'id, nome, categoria, arquivada, created_at, user_id',
  itens: 'id, lista_id, nome, comprado, secao, user_id',
  sync_queue: '++queue_id, tabela, acao, registro_id, created_at'
}).upgrade(tx => {
  return Promise.all([
    tx.table('listas').toCollection().modify(lista => {
      if (typeof lista.arquivada === 'undefined') lista.arquivada = false;
    }),
    tx.table('itens').toCollection().modify(item => {
      if (!item.secao) item.secao = 'outros';
    })
  ]);
});

// Função utilitária para gerar IDs únicos (UUID) offline
export function generateUUID() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
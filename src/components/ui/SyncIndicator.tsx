import React from 'react';
import type { SyncStatus } from '../../hooks/useLocalFirstSave';

const LABELS: Record<SyncStatus, { text: string; title: string; className: string }> = {
  synced: {
    text: '✓ Sincronizado',
    title: 'Tudo salvo no aparelho e no servidor.',
    className: 'text-saddle-300',
  },
  syncing: {
    text: 'Salvo no aparelho · sincronizando…',
    title: 'As alterações já estão salvas neste aparelho e estão sendo enviadas ao servidor.',
    className: 'text-saddle-200',
  },
  offline: {
    text: 'Offline · salvo no aparelho',
    title:
      'Sem internet. Pode continuar lançando: tudo fica salvo neste aparelho e é enviado ' +
      'sozinho quando a conexão voltar (se fechar o app, abra de novo neste aparelho para enviar).',
    className: 'text-hay-300 font-semibold',
  },
  error: {
    text: '⚠ Erro ao enviar — tentando de novo',
    title:
      'O servidor recusou uma gravação. Os dados continuam neste aparelho e o envio é ' +
      're-tentado automaticamente. Se persistir, verifique se você ainda está logado.',
    className: 'text-hay-300 font-semibold',
  },
};

/** Indicador de sincronização da prova (cabeçalho da competição). */
export function SyncIndicator({ status }: { status: SyncStatus }) {
  const l = LABELS[status];
  return (
    <span
      className={`text-xs ${l.className}`}
      title={l.title}
      role={status === 'offline' || status === 'error' ? 'status' : undefined}
      aria-live="polite"
    >
      {l.text}
    </span>
  );
}

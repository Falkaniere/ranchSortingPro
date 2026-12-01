import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Estado de sincronização exibido ao organizador.
 * - `synced`: tudo confirmado pelo servidor.
 * - `syncing`: salvo no aparelho, enviando ao servidor.
 * - `offline`: salvo no aparelho, sem internet — envia quando a conexão voltar.
 * - `error`: o servidor recusou uma gravação (re-tentando automaticamente).
 */
export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

interface UseLocalFirstSaveOptions<T> {
  /**
   * Grava o patch. Deve aplicar a escrita no cache local de forma síncrona e
   * devolver uma Promise que só resolve quando o SERVIDOR confirmar — é o que
   * `updateDoc` do Firestore faz com `persistentLocalCache`: a escrita vale no
   * aparelho na hora (sobrevive a recarregar a página) e é enviada sozinha
   * quando houver internet. Offline essa Promise fica pendente (não rejeita).
   */
  write: (id: string, patch: Partial<T>) => Promise<void>;
  /** Junta edições em rajada antes de gravar no aparelho (ms). */
  delayMs?: number;
  /** Primeira espera para re-tentar após o servidor recusar (ms); dobra até 60 s. */
  retryDelayMs?: number;
}

interface Pending<T> {
  id: string;
  patch: Partial<T>;
}

function readOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Salvamento "local-first" da prova em andamento.
 *
 * A interface NUNCA espera o servidor: cada alteração é gravada no aparelho
 * (cache persistente do Firestore) em poucos ms e o envio acontece em segundo
 * plano. `flushNow`/`flushPending` gravam no aparelho imediatamente e resolvem
 * sem esperar a rede — por isso trocar de etapa funciona sem internet.
 */
export function useLocalFirstSave<T>({
  write,
  delayMs = 300,
  retryDelayMs = 5000,
}: UseLocalFirstSaveOptions<T>) {
  const [inFlight, setInFlight] = useState(0);
  const [hasError, setHasError] = useState(false);
  const [online, setOnline] = useState(readOnline);

  const writeRef = useRef(write);
  writeRef.current = write;
  const pendingRef = useRef<Pending<T> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoffRef = useRef(retryDelayMs);
  const mountedRef = useRef(true);
  // Versão da última gravação de cada campo: uma recusa antiga não pode
  // re-enviar (e sobrescrever) um campo que já foi gravado de novo depois.
  const seqRef = useRef(0);
  const lastSeqByKey = useRef(new Map<string, number>());

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const enqueue = useCallback((id: string, patch: Partial<T>) => {
    const prev = pendingRef.current;
    pendingRef.current =
      prev && prev.id === id ? { id, patch: { ...prev.patch, ...patch } } : { id, patch };
  }, []);

  /** Grava no aparelho agora o que estiver acumulado (não espera o servidor). */
  const commit = useCallback(() => {
    clearTimer();
    const job = pendingRef.current;
    if (!job) return;
    pendingRef.current = null;
    const seq = ++seqRef.current;
    for (const k of Object.keys(job.patch)) lastSeqByKey.current.set(`${job.id}:${k}`, seq);

    let ack: Promise<void>;
    try {
      ack = writeRef.current(job.id, job.patch);
    } catch (err) {
      ack = Promise.reject(err);
    }
    if (mountedRef.current) setInFlight((n) => n + 1);

    ack.then(
      () => {
        backoffRef.current = retryDelayMs;
        if (mountedRef.current) setHasError(false);
      },
      (err) => {
        // O servidor recusou (o SDK já re-tenta sozinho falhas de rede; uma
        // rejeição é, por ex., regra/permissão). O Firestore desfaz a escrita no
        // cache — então devolvemos o patch à fila (o que foi editado depois
        // prevalece) e tentamos de novo com espera crescente.
        console.error('[useLocalFirstSave] servidor recusou a gravação:', err);
        // Só re-envia os campos que NÃO foram gravados de novo depois desta tentativa.
        const stillLatest = Object.fromEntries(
          Object.entries(job.patch).filter(([k]) => lastSeqByKey.current.get(`${job.id}:${k}`) === seq)
        ) as Partial<T>;
        const newer = pendingRef.current;
        if (Object.keys(stillLatest).length > 0 && (!newer || newer.id === job.id)) {
          pendingRef.current = { id: job.id, patch: { ...stillLatest, ...(newer?.patch ?? {}) } };
        }
        if (!mountedRef.current) return;
        setHasError(true);
        if (retryRef.current) clearTimeout(retryRef.current);
        const wait = backoffRef.current;
        backoffRef.current = Math.min(wait * 2, 60000);
        retryRef.current = setTimeout(() => commitRef.current(), wait);
      }
    ).finally(() => {
      if (mountedRef.current) setInFlight((n) => n - 1);
    });
  }, [retryDelayMs]);

  const commitRef = useRef(commit);
  commitRef.current = commit;

  /** Agenda a gravação no aparelho (junta edições feitas em sequência). */
  const save = useCallback(
    (id: string | undefined, patch: Partial<T>) => {
      if (!id) return;
      // Pendência de OUTRA prova: grava já, para não misturar.
      if (pendingRef.current && pendingRef.current.id !== id) commit();
      enqueue(id, patch);
      clearTimer();
      timerRef.current = setTimeout(commit, delayMs);
    },
    [commit, delayMs, enqueue]
  );

  /** Grava agora no aparelho o pendente + `extraPatch`. Não espera a rede. */
  const flushNow = useCallback(
    async (id: string | undefined, extraPatch: Partial<T>): Promise<void> => {
      if (!id) return;
      if (pendingRef.current && pendingRef.current.id !== id) commit();
      enqueue(id, extraPatch);
      commit();
    },
    [commit, enqueue]
  );

  /** Grava agora no aparelho o que estiver pendente. Não espera a rede. */
  const flushPending = useCallback(async (): Promise<void> => {
    commit();
  }, [commit]);

  /** Descarta o pendente (só quando o dado é sabidamente obsoleto). */
  const cancelPending = useCallback(() => {
    clearTimer();
    pendingRef.current = null;
  }, []);

  /** Há alteração ainda não gravada no aparelho (dentro da janela de debounce). */
  const hasPending = useCallback(() => pendingRef.current !== null, []);

  // Online/offline do navegador (para o indicador).
  useEffect(() => {
    const update = () => setOnline(readOnline());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Fechar/recarregar a aba: grava no aparelho o que estiver na janela de
  // debounce. O que ainda não subiu para o servidor fica no cache persistente e
  // é enviado quando o app for aberto de novo neste aparelho.
  useEffect(() => {
    const onHide = () => commitRef.current();
    const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Desmontou: grava o pendente em vez de descartar.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      commitRef.current();
      mountedRef.current = false;
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, []);

  const syncStatus: SyncStatus = hasError
    ? 'error'
    : inFlight > 0
      ? (online ? 'syncing' : 'offline')
      : (online ? 'synced' : 'offline');

  return { syncStatus, isOnline: online, save, flushNow, flushPending, cancelPending, hasPending };
}

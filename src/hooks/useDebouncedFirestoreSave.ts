import { useCallback, useEffect, useRef, useState } from 'react';

interface UseDebouncedFirestoreSaveOptions<T> {
  delayMs?: number;
  /** Intervalo para tentar de novo após uma falha (ex.: sem internet). */
  retryDelayMs?: number;
  /** Persists the patch (e.g. Firestore update) and applies it to local state. */
  persist: (id: string, patch: Partial<T>) => Promise<void>;
}

interface Pending<T> {
  id: string;
  patch: Partial<T>;
}

/**
 * Accumulates patches and persists them after a quiet period, to avoid
 * thrashing Firestore on rapid sequential edits.
 *
 * Garantias contra perda de dados (passadas lançadas na arena):
 * - falha ao gravar NÃO descarta o patch: ele volta para a fila (mesclado com
 *   edições mais novas) e é re-tentado automaticamente; `saveError` fica true
 *   até uma gravação dar certo;
 * - trocar de prova, desmontar o provider ou fechar a aba faz flush do pendente
 *   (e no fechamento da aba o navegador pede confirmação se houver pendência).
 */
export function useDebouncedFirestoreSave<T>({
  delayMs = 1500,
  retryDelayMs = 5000,
  persist,
}: UseDebouncedFirestoreSaveOptions<T>) {
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Pending<T> | null>(null);
  const inFlightRef = useRef(0);
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const mountedRef = useRef(true);

  const clearTimer = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  };

  const flushPending = useCallback(async (): Promise<void> => {
    clearTimer();
    const job = pendingRef.current;
    if (!job) return;
    pendingRef.current = null;
    inFlightRef.current += 1;
    if (mountedRef.current) setIsSaving(true);
    try {
      await persistRef.current(job.id, job.patch);
      if (mountedRef.current) setSaveError(false);
    } catch (err) {
      console.error('[useDebouncedFirestoreSave] persist failed:', err);
      // Devolve o patch à fila; o que foi editado depois (mesmo id) prevalece.
      const newer = pendingRef.current as Pending<T> | null;
      if (!newer || newer.id === job.id) {
        pendingRef.current = { id: job.id, patch: { ...job.patch, ...(newer?.patch ?? {}) } };
      }
      if (mountedRef.current) {
        setSaveError(true);
        clearTimer();
        debounceRef.current = setTimeout(() => { flushPending().catch(() => undefined); }, retryDelayMs);
      }
      throw err;
    } finally {
      inFlightRef.current -= 1;
      if (mountedRef.current && inFlightRef.current === 0) setIsSaving(false);
    }
  }, [retryDelayMs]);

  const flushQuietly = useCallback(() => {
    flushPending().catch(() => { /* já re-agendado e sinalizado em saveError */ });
  }, [flushPending]);

  /** Descarta o pendente (use só quando o dado pendente é sabidamente obsoleto). */
  const cancelPending = useCallback(() => {
    clearTimer();
    pendingRef.current = null;
  }, []);

  const hasPending = useCallback(() => pendingRef.current !== null || inFlightRef.current > 0, []);

  // Desmontou com algo pendente: grava mesmo assim (best-effort).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pendingRef.current) {
        clearTimer();
        const job = pendingRef.current;
        pendingRef.current = null;
        persistRef.current(job.id, job.patch).catch((err) =>
          console.error('[useDebouncedFirestoreSave] persist on unmount failed:', err)
        );
      }
    };
  }, []);

  // Fechar/recarregar a aba com pendência: dispara o flush e pede confirmação.
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!hasPending()) return;
      flushQuietly();
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [flushQuietly, hasPending]);

  const save = useCallback(
    (id: string | undefined, patch: Partial<T>) => {
      if (!id) return;
      // Pendência de OUTRA prova: grava já, para não misturar nem perder.
      if (pendingRef.current && pendingRef.current.id !== id) flushQuietly();
      const prev = pendingRef.current;
      pendingRef.current = { id, patch: { ...(prev?.patch ?? {}), ...patch } };
      clearTimer();
      debounceRef.current = setTimeout(flushQuietly, delayMs);
    },
    [delayMs, flushQuietly]
  );

  /**
   * Cancels any pending debounce and persists the pending patch merged with
   * extraPatch immediately. Rejeita se a gravação falhar (o patch fica na fila).
   */
  const flushNow = useCallback(
    async (id: string | undefined, extraPatch: Partial<T>) => {
      if (!id) return;
      if (pendingRef.current && pendingRef.current.id !== id) {
        await flushPending().catch(() => undefined);
      }
      const prev = pendingRef.current;
      pendingRef.current = { id, patch: { ...(prev?.patch ?? {}), ...extraPatch } };
      await flushPending();
    },
    [flushPending]
  );

  return { isSaving, saveError, save, flushNow, flushPending, cancelPending, hasPending };
}

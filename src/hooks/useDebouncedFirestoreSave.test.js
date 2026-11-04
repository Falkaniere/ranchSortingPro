import { renderHook, act } from '@testing-library/react';
import { useDebouncedFirestoreSave } from './useDebouncedFirestoreSave';

// [A-02] O autosave não pode perder passadas: falha re-tenta, troca de prova e
// desmontagem fazem flush, e o patch não é descartado antes de gravar.
describe('[A-02] useDebouncedFirestoreSave', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const silence = () => jest.spyOn(console, 'error').mockImplementation(() => {});

  it('acumula patches e grava uma vez após o debounce', async () => {
    const persist = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDebouncedFirestoreSave({ persist, delayMs: 100 }));
    act(() => { result.current.save('c1', { a: 1 }); result.current.save('c1', { b: 2 }); });
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith('c1', { a: 1, b: 2 });
  });

  it('falha ao gravar: mantém o patch, sinaliza saveError e re-tenta mesclando edições novas', async () => {
    const err = silence();
    const persist = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const { result } = renderHook(() => useDebouncedFirestoreSave({ persist, delayMs: 100, retryDelayMs: 1000 }));
    act(() => { result.current.save('c1', { results: [1] }); });
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(result.current.saveError).toBe(true);
    expect(result.current.hasPending()).toBe(true);
    act(() => { result.current.save('c1', { results: [1, 2] }); });
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(persist).toHaveBeenLastCalledWith('c1', { results: [1, 2] });
    expect(result.current.saveError).toBe(false);
    expect(result.current.hasPending()).toBe(false);
    err.mockRestore();
  });

  it('salvar em outra prova faz flush imediato da pendência anterior', async () => {
    const persist = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDebouncedFirestoreSave({ persist, delayMs: 100 }));
    act(() => { result.current.save('c1', { a: 1 }); });
    await act(async () => { result.current.save('c2', { b: 2 }); });
    expect(persist).toHaveBeenCalledWith('c1', { a: 1 });
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(persist).toHaveBeenCalledWith('c2', { b: 2 });
  });

  it('desmontar com pendência grava em vez de descartar', () => {
    const persist = jest.fn().mockResolvedValue(undefined);
    const { result, unmount } = renderHook(() => useDebouncedFirestoreSave({ persist, delayMs: 1000 }));
    act(() => { result.current.save('c1', { last: true }); });
    unmount();
    expect(persist).toHaveBeenCalledWith('c1', { last: true });
  });

  it('flushNow mescla o pendente e rejeita em falha mantendo o patch na fila', async () => {
    const err = silence();
    const persist = jest.fn().mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useDebouncedFirestoreSave({ persist, delayMs: 1000 }));
    act(() => { result.current.save('c1', { results: [1] }); });
    await act(async () => {
      await expect(result.current.flushNow('c1', { status: 'final' })).rejects.toThrow('offline');
    });
    expect(persist).toHaveBeenCalledWith('c1', { results: [1], status: 'final' });
    expect(result.current.hasPending()).toBe(true);
    err.mockRestore();
  });
});

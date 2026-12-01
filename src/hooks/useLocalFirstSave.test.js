import { renderHook, act } from '@testing-library/react';
import { useLocalFirstSave } from './useLocalFirstSave';

/** write() falso: registra a chamada (= gravou no aparelho) e devolve a "confirmação do servidor" controlável. */
function fakeWrite() {
  const calls = [];
  const write = jest.fn((id, patch) => {
    let resolve;
    let reject;
    const ack = new Promise((res, rej) => { resolve = res; reject = rej; });
    calls.push({ id, patch, resolve, reject });
    return ack;
  });
  return { write, calls };
}

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { value, configurable: true });
  window.dispatchEvent(new Event(value ? 'online' : 'offline'));
}

describe('useLocalFirstSave (offline-first)', () => {
  beforeEach(() => { jest.useFakeTimers(); setOnline(true); });
  afterEach(() => { jest.useRealTimers(); setOnline(true); });

  it('junta edições em rajada e grava no aparelho após ~300 ms', () => {
    const { write } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { result.current.save('c1', { a: 1 }); result.current.save('c1', { b: 2 }); });
    expect(write).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(300); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('c1', { a: 1, b: 2 });
  });

  it('[item 1] não espera o servidor: status "sincronizando" até a confirmação, depois "sincronizado"', async () => {
    const { write, calls } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    expect(result.current.syncStatus).toBe('synced');
    act(() => { result.current.save('c1', { r: [1] }); jest.advanceTimersByTime(300); });
    expect(result.current.syncStatus).toBe('syncing');
    await act(async () => { calls[0].resolve(); });
    expect(result.current.syncStatus).toBe('synced');
  });

  it('[item 3] flushNow (troca de etapa) resolve na hora mesmo sem resposta do servidor (offline)', async () => {
    const { write, calls } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { setOnline(false); });
    act(() => { result.current.save('c1', { results: [1] }); });
    let done = false;
    await act(async () => { await result.current.flushNow('c1', { status: 'final' }).then(() => { done = true; }); });
    expect(done).toBe(true); // não ficou preso esperando a rede
    expect(calls[0].patch).toEqual({ results: [1], status: 'final' });
    expect(result.current.syncStatus).toBe('offline');
    // A conexão volta e o servidor confirma → sincronizado.
    act(() => { setOnline(true); });
    await act(async () => { calls[0].resolve(); });
    expect(result.current.syncStatus).toBe('synced');
  });

  it('offline sem nada pendente mostra "offline"', () => {
    const { write } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { setOnline(false); });
    expect(result.current.syncStatus).toBe('offline');
  });

  it('servidor recusou: status "error", re-tenta com o patch mesclado às edições mais novas', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { write, calls } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write, retryDelayMs: 1000 }));
    act(() => { result.current.save('c1', { results: [1] }); jest.advanceTimersByTime(300); });
    await act(async () => { calls[0].reject(new Error('permission-denied')); });
    expect(result.current.syncStatus).toBe('error');
    act(() => { result.current.save('c1', { results: [1, 2] }); });
    act(() => { jest.advanceTimersByTime(300); });
    // A edição nova já foi gravada (prevalece); a re-tentativa não pode sobrescrevê-la com dado velho.
    expect(calls[calls.length - 1].patch).toEqual({ results: [1, 2] });
    await act(async () => { calls[calls.length - 1].resolve(); });
    expect(result.current.syncStatus).toBe('synced');
    err.mockRestore();
  });

  it('recusa de uma gravação ANTIGA não sobrescreve um campo já gravado de novo', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { write, calls } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write, retryDelayMs: 1000 }));
    act(() => { result.current.save('c1', { results: [1], duos: ['x'] }); jest.advanceTimersByTime(300); });
    act(() => { result.current.save('c1', { results: [1, 2] }); jest.advanceTimersByTime(300); });
    // A 1ª (antiga) é recusada depois que a 2ª já foi enviada.
    await act(async () => { calls[0].reject(new Error('permission-denied')); });
    act(() => { jest.advanceTimersByTime(1000); });
    // Re-tenta só `duos` (results já foi regravado com o valor mais novo).
    expect(calls[2].patch).toEqual({ duos: ['x'] });
    err.mockRestore();
  });

  it('servidor recusou e nada mudou: re-tenta sozinho após a espera', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { write, calls } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write, retryDelayMs: 1000 }));
    act(() => { result.current.save('c1', { status: 'final' }); jest.advanceTimersByTime(300); });
    await act(async () => { calls[0].reject(new Error('unavailable')); });
    act(() => { jest.advanceTimersByTime(1000); });
    expect(write).toHaveBeenCalledTimes(2);
    expect(calls[1].patch).toEqual({ status: 'final' });
    err.mockRestore();
  });

  it('salvar em outra prova grava na hora a pendência da anterior', () => {
    const { write } = fakeWrite();
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { result.current.save('c1', { a: 1 }); result.current.save('c2', { b: 2 }); });
    expect(write).toHaveBeenCalledWith('c1', { a: 1 });
    act(() => { jest.advanceTimersByTime(300); });
    expect(write).toHaveBeenCalledWith('c2', { b: 2 });
  });

  it('fechar/esconder a aba e desmontar gravam o pendente no aparelho', () => {
    const { write } = fakeWrite();
    const { result, unmount } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { result.current.save('c1', { a: 1 }); });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(write).toHaveBeenCalledWith('c1', { a: 1 });
    act(() => { result.current.save('c1', { b: 2 }); });
    unmount();
    expect(write).toHaveBeenCalledWith('c1', { b: 2 });
  });

  it('write que lança erro síncrono não quebra a tela (vira status de erro)', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const write = jest.fn(() => { throw new Error('boom'); });
    const { result } = renderHook(() => useLocalFirstSave({ write }));
    act(() => { result.current.save('c1', { a: 1 }); });
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(result.current.syncStatus).toBe('error');
    err.mockRestore();
  });
});

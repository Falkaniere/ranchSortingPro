/**
 * QA de telas (Qualificatória, Final, Resultados) com o ResultsProvider REAL e a
 * prova/assinatura mockadas — cobre as correções A-03, A-04, M-06, M-07 e M-02.
 */
import React, { useEffect } from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ResultsProvider, useResults } from 'context/ResultContext';
import Qualifiers from 'screens/Qualifiers';
import Finals from 'screens/Final';
import FinalResults from 'screens/FinalResults';

const mockToast = jest.fn();
let mockCompetition;

jest.mock('../hooks/useSubscription', () => ({
  useSubscription: () => ({ isPro: true, limits: { maxCompetitors: null, maxActiveCompetitions: null, canExport: true } }),
}));
jest.mock('../components/ui/Toast', () => ({ useToast: () => mockToast }));
jest.mock('../utils/exportPng', () => ({ exportResultsToPng: jest.fn(), exportDuosToPng: jest.fn() }));
jest.mock('../context/CompetitionContext', () => ({ useCompetition: () => mockCompetition }));

const duos = [
  { id: 'a_b', riderOneId: 'a', riderTwoId: 'b', group: '1D', label: 'Ana & Bia', passNumber: 1 },
  { id: 'c_d', riderOneId: 'c', riderTwoId: 'd', group: '1D', label: 'Cid & Dan', passNumber: 2 },
  { id: 'e_f', riderOneId: 'e', riderTwoId: 'f', group: '1D', label: 'Eva & Fil', passNumber: 3 },
];

function setCompetition(status, extra = {}) {
  mockCompetition = {
    competition: { id: 'comp1', status, finalsCutoff: 2, ...extra },
    competitors: [],
    duos,
    maxPassTimeSeconds: extra.maxPassTimeSeconds ?? 60,
    finalScoring: { includeQualifier: !!extra.finalIncludesQualifier, satTimeSeconds: extra.maxPassTimeSeconds ?? 60 },
    setFinalIncludesQualifier: jest.fn(),
    advanceStatus: jest.fn().mockResolvedValue(undefined),
    persistQualifierResults: jest.fn(),
    persistFinalResults: jest.fn(),
  };
}

let ctxRef;
function Seed({ qualifiers = [], finals = [] }) {
  const ctx = useResults();
  ctxRef = ctx;
  useEffect(() => {
    ctx.initializeFromCompetition(qualifiers, finals, duos);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function renderWith(ui, seed) {
  return render(
    <MemoryRouter>
      <ResultsProvider>
        <Seed {...seed} />
        {ui}
      </ResultsProvider>
    </MemoryRouter>
  );
}

const q = (duoId, cattleCount, timeSeconds, extra = {}) => ({ id: `q-${duoId}`, duoId, stage: 'Qualifier', cattleCount, timeSeconds, ...extra });
const fin = (duoId, cattleCount, timeSeconds, extra = {}) => ({ id: `f-${duoId}`, duoId, stage: 'Final', bracket: '1D', cattleCount, timeSeconds, ...extra });

beforeEach(() => {
  mockToast.mockReset();
  window.confirm = jest.fn(() => true);
});

describe('Qualificatória', () => {
  it('[A-04] passada SAT pode ser corrigida para passada normal', () => {
    setCompetition('qualifier');
    renderWith(<Qualifiers />, { qualifiers: [q('a_b', 0, 120, { isSAT: true })] });
    const row = screen.getByRole('row', { name: /Ana & Bia/ });
    expect(within(row).getByText('SAT')).toBeInTheDocument();

    fireEvent.click(within(row).getByLabelText('Corrigir resultado de Ana & Bia'));
    const editRow = screen.getByRole('row', { name: /Ana & Bia/ });
    const sat = within(editRow).getByRole('checkbox');
    expect(sat).toBeChecked();
    fireEvent.click(sat);
    const [, cattle, time] = within(editRow).getAllByRole('spinbutton');
    fireEvent.change(cattle, { target: { value: '7' } });
    fireEvent.change(time, { target: { value: '41.456' } });
    fireEvent.click(screen.getByLabelText('Salvar correção'));

    const after = screen.getByRole('row', { name: /Ana & Bia/ });
    expect(within(after).getByText('7')).toBeInTheDocument();
    expect(within(after).getByText('41.46s')).toBeInTheDocument();
    expect(ctxRef.results[0]).toMatchObject({ isSAT: false, cattleCount: 7, timeSeconds: 41.46 });
  });

  it('[M-02] respeita o limite de tempo da prova (60 s) no lançamento', () => {
    setCompetition('qualifier');
    renderWith(<Qualifiers />, {});
    fireEvent.click(screen.getAllByRole('button', { name: '8' })[1]); // "Quantidade de Bois"
    fireEvent.change(screen.getByPlaceholderText('45.5'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(screen.getByText('Tempo inválido (máximo 60s)')).toBeInTheDocument();
    expect(ctxRef.results).toHaveLength(0);

    fireEvent.change(screen.getByPlaceholderText('45.5'), { target: { value: '59.99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(ctxRef.results).toHaveLength(1);
    expect(ctxRef.results[0]).toMatchObject({ duoId: 'a_b', cattleCount: 8, timeSeconds: 59.99 });
  });

  it('primeira passada em prova "draft" avança o status para qualifier (fecha inscrições)', () => {
    setCompetition('draft');
    renderWith(<Qualifiers />, {});
    fireEvent.click(screen.getByRole('button', { name: 'SAT' }));
    expect(mockCompetition.advanceStatus).toHaveBeenCalledWith('qualifier');
  });

  it('[A-03] passada da qualificatória pode ser excluída (dupla volta para a fila)', () => {
    setCompetition('qualifier');
    renderWith(<Qualifiers />, { qualifiers: [q('a_b', 5, 30)] });
    fireEvent.click(screen.getByLabelText('Corrigir resultado de Ana & Bia'));
    fireEvent.click(screen.getByTitle('Excluir passada (a dupla volta para a fila)'));
    expect(ctxRef.results).toHaveLength(0);
    expect(screen.getByText('Aguardando (3)')).toBeInTheDocument();
  });

  it('[M-06] com a prova na Final, a qualificatória fica somente leitura', () => {
    setCompetition('final');
    renderWith(<Qualifiers />, { qualifiers: [q('a_b', 5, 30)] });
    expect(screen.queryByLabelText('Corrigir resultado de Ana & Bia')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    expect(screen.getByText(/Qualificatória encerrada/)).toBeInTheDocument();
  });

  it('[Q-02] avisa empate na linha de corte da final', () => {
    setCompetition('qualifier');
    renderWith(<Qualifiers />, { qualifiers: [q('a_b', 9, 30), q('c_d', 8, 30), q('e_f', 8, 30)] });
    expect(screen.getByText(/Empate na linha de corte da final \(top 2\)/)).toBeInTheDocument();
    expect(screen.getAllByText('EMPATE')).toHaveLength(2);
  });
});

describe('Final', () => {
  const quals = [q('a_b', 9, 30), q('c_d', 8, 30), q('e_f', 7, 30)];

  it('[A-03] resultado da final pode ser corrigido e excluído', () => {
    setCompetition('final');
    renderWith(<Finals />, { qualifiers: quals, finals: [fin('c_d', 6, 40)] });
    fireEvent.click(screen.getByRole('button', { name: /Categoria 1D/ }));

    fireEvent.click(screen.getByLabelText('Corrigir resultado de Cid & Dan'));
    const row = screen.getByRole('row', { name: /Cid & Dan/ });
    const inputs = within(row).getAllByRole('spinbutton'); // [boi cantado, bois, tempo]
    fireEvent.change(inputs[1], { target: { value: '9' } });
    fireEvent.change(inputs[2], { target: { value: '33.2' } });
    fireEvent.click(screen.getByLabelText('Salvar correção'));
    expect(ctxRef.finalResults[0]).toMatchObject({ cattleCount: 9, timeSeconds: 33.2, isSAT: false });

    fireEvent.click(screen.getByLabelText('Corrigir resultado de Cid & Dan'));
    fireEvent.click(screen.getByTitle('Excluir passada (a dupla volta para a fila)'));
    expect(ctxRef.finalResults).toHaveLength(0);
  });

  it('exibe SAT da qualificatória pela flag (não pelo tempo)', () => {
    setCompetition('final', { finalsCutoff: 3 });
    renderWith(<Finals />, { qualifiers: [q('a_b', 9, 30), q('c_d', 8, 30), q('e_f', 0, 120, { isSAT: true })] });
    fireEvent.click(screen.getByRole('button', { name: /Categoria 1D/ }));
    // e_f é a pior → corre primeiro; card da dupla atual mostra "SAT"
    expect(screen.getByText(/Qualif\.: 0 bois \/ SAT/)).toBeInTheDocument();
  });
});

describe('Final — toggle "contar classificatória para média final"', () => {
  // a_b: qualif 9b/30s, final 7b/40s → média 8b/35s
  // c_d: qualif 8b/30s, final 8b/20s → média 8b/25s
  const quals = [q('a_b', 9, 30), q('c_d', 8, 30), q('e_f', 7, 30)];
  const finals = [fin('a_b', 7, 40), fin('c_d', 8, 20)];
  const order = () => screen.getAllByRole('row').slice(1).map((r) => (r.textContent.includes('Ana') ? 'a_b' : 'c_d'));

  it('desligado: ordena pela passada da final; ligar pede confirmação e grava na prova', () => {
    setCompetition('final');
    renderWith(<Finals />, { qualifiers: quals, finals });
    fireEvent.click(screen.getByRole('button', { name: /Categoria 1D/ }));
    expect(order()).toEqual(['c_d', 'a_b']);
    expect(screen.queryByRole('columnheader', { name: 'Média' })).toBeNull();

    const toggle = screen.getByRole('switch', { name: /Contar classificatória para média final/ });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(window.confirm).toHaveBeenCalled();
    expect(mockCompetition.setFinalIncludesQualifier).toHaveBeenCalledWith(true);
  });

  it('ligado: mostra a coluna Média e ordena pela média', () => {
    setCompetition('final', { finalIncludesQualifier: true });
    renderWith(<Finals />, { qualifiers: quals, finals });
    fireEvent.click(screen.getByRole('button', { name: /Categoria 1D/ }));
    expect(screen.getByRole('columnheader', { name: 'Média' })).toBeInTheDocument();
    expect(screen.getByText('8b · 25.00s')).toBeInTheDocument();
    expect(screen.getByText('8b · 35.00s')).toBeInTheDocument();
    expect(order()).toEqual(['c_d', 'a_b']);
    expect(screen.getByRole('switch', { name: /Contar classificatória/ })).toBeChecked();
  });

  it('ligado: muda o vencedor quando a qualificatória pesa', () => {
    // a_b: qualif 10b/20s + final 6b/30s → 8b/25s · c_d: qualif 6b/30s + final 9b/20s → 7.5b/25s
    setCompetition('final', { finalIncludesQualifier: true });
    renderWith(<Finals />, {
      qualifiers: [q('a_b', 10, 20), q('c_d', 6, 30), q('e_f', 5, 30)],
      finals: [fin('a_b', 6, 30), fin('c_d', 9, 20)],
    });
    fireEvent.click(screen.getByRole('button', { name: /Categoria 1D/ }));
    expect(order()).toEqual(['a_b', 'c_d']);
    expect(screen.getByText('7.5b · 25.00s')).toBeInTheDocument();
  });

  it('prova encerrada: toggle desabilitado', () => {
    setCompetition('finished', { finalIncludesQualifier: true });
    renderWith(<Finals />, { qualifiers: quals, finals });
    expect(screen.getByRole('switch', { name: /Contar classificatória/ })).toBeDisabled();
  });

  it('Resultados finais respeitam o modo média', () => {
    setCompetition('final', { finalIncludesQualifier: true });
    renderWith(<FinalResults />, { qualifiers: [q('a_b', 10, 20), q('c_d', 6, 30)], finals: [fin('a_b', 6, 30), fin('c_d', 9, 20)] });
    expect(screen.getByText(/classificação pela média qualificatória \+ final/)).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Ana & Bia');
    expect(rows[0]).toHaveTextContent('8b · 25.00s');
  });
});

describe('Resultados finais', () => {
  it('[M-07] não deixa finalizar com passadas da final pendentes', async () => {
    setCompetition('final');
    renderWith(<FinalResults />, { qualifiers: [q('a_b', 9, 30), q('c_d', 8, 30)], finals: [fin('a_b', 9, 25)] });
    expect(screen.getByText(/Faltam 1 passada\(s\) da final/)).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Finalizar Competição/ });
    expect(btn).toBeDisabled();
  });

  it('com todas as passadas, finaliza após confirmação', async () => {
    setCompetition('final');
    renderWith(<FinalResults />, { qualifiers: [q('a_b', 9, 30), q('c_d', 8, 30)], finals: [fin('a_b', 9, 25), fin('c_d', 0, 120, { isSAT: true })] });
    const btn = screen.getByRole('button', { name: /Finalizar Competição/ });
    expect(btn).not.toBeDisabled();
    expect(screen.getByText('SAT')).toBeInTheDocument();
    fireEvent.click(btn);
    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => expect(mockCompetition.advanceStatus).toHaveBeenCalledWith('finished'));
  });
});

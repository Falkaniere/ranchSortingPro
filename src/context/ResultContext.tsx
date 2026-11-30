import React, { createContext, useCallback, useContext, useState } from 'react';
import { PassResult, DuoScore, SAT_TIME_SECONDS } from 'core/models/PassResult';
import { Duo, DuoGroup } from 'core/models/Duo';
import { buildBestQualifierScorePerDuo } from 'core/logic/scoring';
import {
  selectFinalists,
  aggregateFinals,
  FinalsSelection,
  FinalAggregationEntry,
  FinalScoringOptions,
} from 'core/logic/finals';
import { newId } from 'utils/uuid';

interface ResultsContextValue {
  /** Resultados de qualificatória (somente stage === "Qualifier") */
  results: PassResult[];

  /** Resultados de final (somente stage === "Final") */
  finalResults: PassResult[];

  /** Metadados das duplas (id, label, group) */
  duosMeta: Duo[];
  setDuosMeta: React.Dispatch<React.SetStateAction<Duo[]>>;

  /** Inicializa os resultados a partir dos dados salvos de uma competição */
  initializeFromCompetition: (
    qualifierResults: PassResult[],
    finals: PassResult[],
    duos: Duo[]
  ) => void;

  /** Adiciona resultado da qualificatória */
  addQualifierResult: (
    duoId: string,
    cattleCount: number,
    timeSeconds: number,
    isSAT?: boolean,
    calledCattle?: number
  ) => void;

  /**
   * Atualiza resultado existente da qualificatória. `isSAT` define o novo
   * estado (false converte uma passada SAT lançada por engano em passada normal).
   */
  updateQualifierResult: (
    duoId: string,
    cattleCount: number,
    timeSeconds: number,
    calledCattle?: number,
    isSAT?: boolean
  ) => void;

  /** Remove a passada de qualificatória da dupla (volta para "aguardando"). */
  removeQualifierResult: (duoId: string) => void;

  /** Corrige uma passada da final (por id da passada). */
  updateFinalResult: (
    resultId: string,
    cattleCount: number,
    timeSeconds: number,
    calledCattle?: number,
    isSAT?: boolean
  ) => void;

  /** Remove uma passada da final (a dupla volta para a fila do bracket). */
  removeFinalResult: (resultId: string) => void;

  /**
   * Adiciona resultado da final.
   * `bracket` indica qual final ('1D' ou '2D') esta passada pertence. Como as
   * finais são classificadas de forma independente, uma dupla 2D bem colocada
   * pode correr as duas — nesse caso registra uma passada em cada bracket.
   */
  addFinalResult: (
    duoId: string,
    bracket: DuoGroup,
    cattleCount: number,
    timeSeconds: number,
    isSAT?: boolean,
    calledCattle?: number
  ) => void;

  /** Mapa com o melhor resultado por dupla nas qualificatórias */
  getBestQualifierScores: () => Map<string, DuoScore>;

  /** Seleção de finalistas conforme regras (core/logic/finals) */
  getFinalists: (topN?: number) => FinalsSelection;

  /** Classificação da final (final zerada, ou média qualif + final conforme `options`). */
  getFinalAggregates: (options?: FinalScoringOptions) => FinalAggregationEntry[];
}

const ResultsContext = createContext<ResultsContextValue | undefined>(
  undefined
);

export function ResultsProvider({ children }: { children: React.ReactNode }) {
  const [results, setResults] = useState<PassResult[]>([]);
  const [finalResults, setFinalResults] = useState<PassResult[]>([]);
  const [duosMeta, setDuosMeta] = useState<Duo[]>([]);

  // -----------------------------
  //  INITIALIZE FROM COMPETITION
  // -----------------------------
  function initializeFromCompetition(
    qualifierResults: PassResult[],
    finals: PassResult[],
    duos: Duo[]
  ) {
    setResults(qualifierResults);
    setFinalResults(finals);
    setDuosMeta(duos);
  }

  // -----------------------------
  //  ADD RESULTS
  // -----------------------------
  function addQualifierResult(
    duoId: string,
    cattleCount: number,
    timeSeconds: number,
    isSAT = false,
    calledCattle?: number
  ) {
    const newResult: PassResult = {
      id: newId(),
      duoId,
      stage: 'Qualifier',
      cattleCount: isSAT ? 0 : cattleCount,
      timeSeconds: isSAT ? SAT_TIME_SECONDS : timeSeconds,
      isSAT,
      calledCattle,
      createdAtISO: new Date().toISOString(),
    };
    setResults((prev) => [...prev, newResult]);
  }

  function updateQualifierResult(
    duoId: string,
    cattleCount: number,
    timeSeconds: number,
    calledCattle?: number,
    isSAT = false
  ) {
    setResults((prev) =>
      prev.map((r) =>
        r.duoId === duoId && r.stage === 'Qualifier'
          ? {
              ...r,
              cattleCount: isSAT ? 0 : cattleCount,
              timeSeconds: isSAT ? SAT_TIME_SECONDS : timeSeconds,
              isSAT,
              calledCattle,
              updatedAtISO: new Date().toISOString(),
            }
          : r
      )
    );
  }

  function removeQualifierResult(duoId: string) {
    setResults((prev) => prev.filter((r) => !(r.duoId === duoId && r.stage === 'Qualifier')));
  }

  function updateFinalResult(
    resultId: string,
    cattleCount: number,
    timeSeconds: number,
    calledCattle?: number,
    isSAT = false
  ) {
    setFinalResults((prev) =>
      prev.map((r) =>
        r.id === resultId
          ? {
              ...r,
              cattleCount: isSAT ? 0 : cattleCount,
              timeSeconds: isSAT ? SAT_TIME_SECONDS : timeSeconds,
              isSAT,
              calledCattle,
              updatedAtISO: new Date().toISOString(),
            }
          : r
      )
    );
  }

  function removeFinalResult(resultId: string) {
    setFinalResults((prev) => prev.filter((r) => r.id !== resultId));
  }

  function addFinalResult(
    duoId: string,
    bracket: DuoGroup,
    cattleCount: number,
    timeSeconds: number,
    isSAT = false,
    calledCattle?: number
  ) {
    const newResult: PassResult = {
      id: newId(),
      duoId,
      stage: 'Final',
      bracket,
      cattleCount: isSAT ? 0 : cattleCount,
      timeSeconds: isSAT ? SAT_TIME_SECONDS : timeSeconds,
      isSAT,
      calledCattle,
      createdAtISO: new Date().toISOString(),
    };
    setFinalResults((prev) => [...prev, newResult]);
  }

  // -----------------------------
  //  BEST QUALIFIER SCORES
  // -----------------------------
  const getBestQualifierScores = useCallback((): Map<string, DuoScore> => {
    const duoMetaById = new Map(
      duosMeta.map((d) => [d.id, { group: d.group, doublePrincipiante: d.doublePrincipiante }])
    );
    return buildBestQualifierScorePerDuo(results, duoMetaById);
  }, [results, duosMeta]);

  // -----------------------------
  //  FINALISTS (core/logic/finals)
  // -----------------------------
  const getFinalists = useCallback((topN?: number): FinalsSelection => {
    const best = getBestQualifierScores();
    return selectFinalists(best, topN);
  }, [getBestQualifierScores]);

  // -----------------------------
  //  FINAL AGGREGATES (core/logic/finals)
  // -----------------------------
  const getFinalAggregates = useCallback((options?: FinalScoringOptions): FinalAggregationEntry[] => {
    const best = getBestQualifierScores();
    return aggregateFinals(best, finalResults, options);
  }, [getBestQualifierScores, finalResults]);

  const value: ResultsContextValue = {
    results,
    finalResults,
    duosMeta,
    setDuosMeta,
    initializeFromCompetition,
    addQualifierResult,
    updateQualifierResult,
    removeQualifierResult,
    addFinalResult,
    updateFinalResult,
    removeFinalResult,
    getBestQualifierScores,
    getFinalists,
    getFinalAggregates,
  };

  return (
    <ResultsContext.Provider value={value}>{children}</ResultsContext.Provider>
  );
}

export function useResults(): ResultsContextValue {
  const ctx = useContext(ResultsContext);
  if (!ctx) {
    throw new Error('useResults must be used inside ResultsProvider');
  }
  return ctx;
}

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import { Competitor } from '../core/models/Competidor';
import { Duo } from '../core/models/Duo';
import { PassResult } from '../core/models/PassResult';
import { DEFAULT_FINALS_CUTOFF, resolveMaxPassTime } from '../core/constants';
import {
  Competition,
  CompetitionStatus,
  updateCompetition,
} from '../services/firebase/competitions';
import { useDebouncedFirestoreSave } from '../hooks/useDebouncedFirestoreSave';
import { finalScoringOptions, FinalScoringOptions } from '../core/logic/finals';

interface CompetitionContextValue {
  competition: Competition | null;
  competitors: Competitor[];
  duos: Duo[];
  numRounds: number;
  finalsCutoff: number;
  isSaving: boolean;
  /** Última gravação falhou (ex.: sem internet); re-tentativa automática em andamento. */
  saveError: boolean;
  /** Grava agora tudo que estiver pendente (rejeita se falhar). */
  flushPendingSaves: () => Promise<void>;
  /** Limite de tempo por passada desta prova (segundos). */
  maxPassTimeSeconds: number;
  /** Opções de classificação da final desta prova (final zerada ou média). */
  finalScoring: FinalScoringOptions;
  /** Liga/desliga "contar classificatória para média final". */
  setFinalIncludesQualifier: (value: boolean) => void;
  loadCompetition: (c: Competition) => void;
  clearCompetition: () => void;
  setCompetitors: (c: Competitor[]) => void;
  setDuos: (d: Duo[]) => void;
  advanceStatus: (next: CompetitionStatus) => Promise<void>;
  persistQualifierResults: (results: PassResult[]) => void;
  persistFinalResults: (results: PassResult[]) => void;
}

const CompetitionContext = createContext<CompetitionContextValue | undefined>(
  undefined
);

export function CompetitionProvider({ children }: { children: React.ReactNode }) {
  const [competition, setCompetition] = useState<Competition | null>(null);
  const [competitors, setCompetitorsState] = useState<Competitor[]>([]);
  const [duos, setDuosState] = useState<Duo[]>([]);
  const [numRounds, setNumRoundsState] = useState(1);
  const [finalsCutoff, setFinalsCutoffState] = useState(DEFAULT_FINALS_CUTOFF);

  const persist = useCallback(async (id: string, patch: Partial<Competition>) => {
    await updateCompetition(id, patch);
    // Só aplica no estado se ainda for a mesma prova (o flush de uma prova
    // anterior pode terminar depois de trocar de prova).
    setCompetition((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  }, []);

  const { isSaving, saveError, save: debouncedSave, flushNow, flushPending } =
    useDebouncedFirestoreSave<Competition>({ persist });

  const save = useCallback(
    (patch: Partial<Competition>) => debouncedSave(competition?.id, patch),
    [debouncedSave, competition?.id]
  );

  const loadCompetition = useCallback((c: Competition) => {
    // Grava o que estiver pendente (inclusive da prova anterior) em vez de
    // descartar — descartar perdia a última passada lançada.
    flushPending().catch(() => undefined);
    setCompetition(c);
    setCompetitorsState(c.competitors ?? []);
    setDuosState(c.duos ?? []);
    setNumRoundsState(c.numRounds ?? 1);
    setFinalsCutoffState(c.finalsCutoff ?? DEFAULT_FINALS_CUTOFF);
  }, [flushPending]);

  const clearCompetition = useCallback(() => {
    flushPending().catch(() => undefined);
    setCompetition(null);
    setCompetitorsState([]);
    setDuosState([]);
    setNumRoundsState(1);
    setFinalsCutoffState(DEFAULT_FINALS_CUTOFF);
  }, [flushPending]);

  const setCompetitors = useCallback((c: Competitor[]) => {
    setCompetitorsState(c);
    save({ competitors: c });
  }, [save]);

  const setDuos = useCallback((d: Duo[]) => {
    setDuosState(d);
    save({ duos: d });
  }, [save]);

  const advanceStatus = useCallback(
    async (next: CompetitionStatus): Promise<void> => {
      if (!competition?.id) return;
      await flushNow(competition.id, { status: next });
    },
    [competition?.id, flushNow]
  );

  const setFinalIncludesQualifier = useCallback((value: boolean) => {
    setCompetition((prev) => (prev ? { ...prev, finalIncludesQualifier: value } : prev));
    save({ finalIncludesQualifier: value });
  }, [save]);

  const maxPassTimeSeconds = resolveMaxPassTime(competition);
  const finalScoring = useMemo(
    () => finalScoringOptions(competition, maxPassTimeSeconds),
    [competition?.finalIncludesQualifier, maxPassTimeSeconds] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const persistQualifierResults = useCallback((results: PassResult[]) => {
    save({ qualifierResults: results });
  }, [save]);

  const persistFinalResults = useCallback((results: PassResult[]) => {
    save({ finalResults: results });
  }, [save]);

  return (
    <CompetitionContext.Provider
      value={{
        competition,
        competitors,
        duos,
        numRounds,
        finalsCutoff,
        isSaving,
        saveError,
        flushPendingSaves: flushPending,
        maxPassTimeSeconds,
        finalScoring,
        setFinalIncludesQualifier,
        loadCompetition,
        clearCompetition,
        setCompetitors,
        setDuos,
        advanceStatus,
        persistQualifierResults,
        persistFinalResults,
      }}
    >
      {children}
    </CompetitionContext.Provider>
  );
}

export function useCompetition(): CompetitionContextValue {
  const ctx = useContext(CompetitionContext);
  if (!ctx) throw new Error('useCompetition must be used inside CompetitionProvider');
  return ctx;
}

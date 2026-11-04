import type { CompetitionStatus } from './models/CompetitionStatus';
import { RiderCategory } from './models/Competidor';

/** Rota (relativa à competição) para a qual navegar de acordo com o status atual. */
export const STATUS_ROUTES: Record<CompetitionStatus, string> = {
  draft: 'registration',
  qualifier: 'record',
  final: 'final',
  finished: 'final-results',
};

/** Rótulo em pt-BR exibido para cada status de competição. */
export const STATUS_LABELS: Record<CompetitionStatus, string> = {
  draft: 'Rascunho',
  qualifier: 'Qualificatória',
  final: 'Final',
  finished: 'Encerrada',
};

/** Abas usadas no painel do gerente e na visão do competidor. */
export type CompetitionTab = 'open' | 'ongoing' | 'finished';

/** Rótulos das abas por estágio da prova. */
export const COMPETITION_TAB_LABELS: Record<CompetitionTab, string> = {
  open: 'Aberta',
  ongoing: 'Em andamento',
  finished: 'Finalizada',
};

/** Mapeia o status de fluxo da prova para a aba correspondente. */
export function competitionTab(status: CompetitionStatus): CompetitionTab {
  if (status === 'finished') return 'finished';
  if (status === 'qualifier' || status === 'final') return 'ongoing';
  return 'open'; // draft = inscrições abertas
}

/** Rótulos de status de uma inscrição de dupla (visão do competidor). */
export const REGISTRATION_STATUS_LABELS: Record<string, string> = {
  pending: 'Aguardando confirmação',
  confirmed: 'Dupla confirmada',
  rejected: 'Inscrição recusada',
};

/** Categorias de competidor disponíveis no formulário de inscrição. */
export const CATEGORIES: { label: string; value: RiderCategory; hint: string }[] = [
  { label: 'Aberta', value: 'Aberta', hint: 'Combina com Amador 19, Light ou Principiante' },
  { label: 'Amador 19', value: '19', hint: 'Combina com Aberta, Amador 19 ou Light' },
  { label: 'Light', value: 'Light', hint: 'Combina com Aberta, Amador 19 ou Light' },
  { label: 'Principiante', value: 'Principiante', hint: 'Grupo 2D (Principiante+Principiante conta como 1D)' },
];

/**
 * Tempo máximo padrão por passada (segundos) para provas NOVAS. O padrão mais
 * comum no Brasil é 60 s; varia por regulamento (Mangalarga 90 s, outros 120 s),
 * por isso é configurável por prova (`Competition.maxPassTimeSeconds`).
 */
export const DEFAULT_MAX_PASS_TIME_SECONDS = 60;

/** Limite usado por provas antigas, criadas antes do campo existir. */
export const LEGACY_MAX_PASS_TIME_SECONDS = 90;

/** Faixa aceita para o limite configurável (o SAT usa 120 s como sentinela). */
export const MIN_PASS_TIME_LIMIT = 10;
export const MAX_PASS_TIME_LIMIT = 120;

/** @deprecated use o limite da prova (resolveMaxPassTime). Mantido p/ compat. */
export const MAX_PASS_TIME_SECONDS = LEGACY_MAX_PASS_TIME_SECONDS;

/** Limite de tempo efetivo de uma prova (provas antigas → 90 s). */
export function resolveMaxPassTime(competition?: { maxPassTimeSeconds?: unknown } | null): number {
  const v = competition?.maxPassTimeSeconds;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.min(MAX_PASS_TIME_LIMIT, Math.max(MIN_PASS_TIME_LIMIT, Math.trunc(v)));
  }
  return LEGACY_MAX_PASS_TIME_SECONDS;
}

/** Arredonda o tempo para centésimos (precisão exibida e usada no ranking). */
export function roundPassTime(t: number): number {
  return Math.round(t * 100) / 100;
}

/**
 * Valida o tempo digitado de uma passada. Retorna o tempo arredondado a
 * centésimos ou `null` se inválido (vazio, não numérico, <= 0 ou > limite).
 */
export function parsePassTime(raw: string, maxSeconds: number): number | null {
  if (raw == null || String(raw).trim() === '') return null;
  const t = Number(String(raw).replace(',', '.'));
  if (!Number.isFinite(t)) return null;
  const r = roundPassTime(t);
  if (r <= 0 || r > maxSeconds) return null;
  return r;
}

/** Saneia o nº de passadas por competidor digitado (inteiro, 1..50). */
export function sanitizeNumRounds(v: unknown): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.max(1, Math.min(50, n)) : 1;
}

/** Quantidade padrão de duplas classificadas para a final (top X). */
export const DEFAULT_FINALS_CUTOFF = 10;

/** Limites de uso por plano de assinatura. */
export const PLAN_LIMITS = {
  basic: {
    maxCompetitors: 15,
    maxActiveCompetitions: 1,
    canExport: false,
  },
  pro: {
    maxCompetitors: null,
    maxActiveCompetitions: null,
    canExport: true,
  },
} as const;

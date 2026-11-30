import { DuoScore, PassResult, normalizeSAT, SAT_TIME_SECONDS } from '../models/PassResult';
import { DuoGroup } from '../models/Duo';
import { DEFAULT_FINALS_CUTOFF } from '../constants';
import { standingsFromScores, compareByScore } from './scoring';

export interface FinalsSelection {
  finalists1D: DuoScore[];
  finalists2D: DuoScore[];
  finalsOrder1D: string[];
  finalsOrder2D: string[];
}

/**
 * Seleciona os finalistas conforme o corte (top X) configurado na prova.
 *
 * As duas finais são classificadas de forma INDEPENDENTE:
 *
 * - Final 1D (aberta): top X geral, independente da categoria da dupla — uma
 *   dupla 2D pode entrar nela se ranquear alto o suficiente.
 * - Final 2D: top X entre as duplas 2D (e as Principiante+Principiante, que
 *   contam como 1D mas permanecem elegíveis à 2D), ranqueadas sozinhas.
 *
 * Como as etapas são independentes, uma dupla 2D bem colocada pode disputar as
 * DUAS finais. Uma dupla 1D "de verdade" (sem Principiante) nunca entra na 2D.
 */
export function selectFinalists(
  qualifierBestScores: Map<string, DuoScore>,
  topN: number = DEFAULT_FINALS_CUTOFF
): FinalsSelection {
  const cutoff = Number.isFinite(topN) ? Math.max(1, Math.trunc(topN)) : DEFAULT_FINALS_CUTOFF;
  const overall = standingsFromScores(qualifierBestScores);

  // Final 1D: top X geral (todos os tempos válidos, independente da categoria).
  const finalists1D = overall.slice(0, cutoff);

  // Final 2D: top X apenas entre as duplas 2D (+ Principiante+Principiante),
  // classificada sem considerar a 1D.
  const finalists2D = overall
    .filter((e) => e.group === '2D' || e.doublePrincipiante)
    .slice(0, cutoff);

  return {
    finalists1D,
    finalists2D,
    finalsOrder1D: finalists1D.map((e) => e.duoId).reverse(),
    finalsOrder2D: finalists2D.map((e) => e.duoId).reverse(),
  };
}

export interface FinalAggregationEntry {
  duoId: string;
  /** Categoria real da dupla (1D ou 2D). */
  group: DuoGroup;
  /** Qual final esta passada pertence — pode diferir de `group` quando uma dupla 2D corre a final 1D (e, sendo independentes, ela ainda pode ter outra passada na 2D). */
  bracket: DuoGroup;
  /** Bois pegos na passada da final. */
  finalCattle: number;
  /** Tempo da passada da final em segundos. */
  finalTimeSeconds: number;
  /** Passada da final foi SAT. */
  finalIsSAT?: boolean;
  /** Melhor passada da qualificatória (referência; só entra no placar no modo média). */
  qualCattle: number;
  qualTimeSeconds: number;
  qualIsSAT?: boolean;
  /**
   * Placar usado na classificação: a passada da final (padrão) ou, com
   * `includeQualifier`, a média qualificatória + final.
   */
  scoreCattle: number;
  scoreTimeSeconds: number;
}

/**
 * Como a classificação da final é calculada.
 * - `includeQualifier: false` (padrão): final zerada — vale só a passada da final.
 * - `includeQualifier: true`: média entre a melhor passada da qualificatória e a
 *   passada da final (bois médios, depois tempo médio). Ordenar pela média é o
 *   mesmo que ordenar pela soma.
 * `satTimeSeconds`: tempo que uma passada SAT conta na média (use o tempo máximo
 * da prova). No modo final zerada não importa (0 bois já não desempata por tempo).
 */
export interface FinalScoringOptions {
  includeQualifier?: boolean;
  satTimeSeconds?: number;
}

/** Opções de classificação da final a partir dos dados da prova. */
export function finalScoringOptions(
  competition: { finalIncludesQualifier?: boolean } | null | undefined,
  maxPassTimeSeconds: number
): FinalScoringOptions {
  return { includeQualifier: !!competition?.finalIncludesQualifier, satTimeSeconds: maxPassTimeSeconds };
}

/** Arredonda para evitar ruído de ponto flutuante nas médias (ex.: 30.005). */
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Classificação da final. Por padrão todos começam zerados: vale apenas a
 * passada da final; a qualificatória só definiu quem são os finalistas (ver
 * `selectFinalists`). Com `includeQualifier`, vale a média qualificatória + final.
 *
 * O `qualifierBestScores` dá a categoria (`group`), a melhor passada da
 * qualificatória e serve para ignorar passadas sem finalista correspondente. A
 * ordenação é a de `compareByScore` (mais bois, depois menor tempo) sobre o placar.
 */
export function aggregateFinals(
  qualifierBestScores: Map<string, DuoScore>,
  finalResults: PassResult[],
  options: FinalScoringOptions = {}
): FinalAggregationEntry[] {
  const satTime = options.satTimeSeconds ?? SAT_TIME_SECONDS;
  const map = new Map<string, FinalAggregationEntry>();
  for (const pass of finalResults.filter((r) => r.stage === 'Final')) {
    const n = normalizeSAT(pass);
    const base = qualifierBestScores.get(n.duoId);
    if (!base) continue;
    const bracket = pass.bracket ?? base.group;
    const finalIsSAT = !!pass.isSAT;
    let scoreCattle = n.cattleCount;
    let scoreTimeSeconds = n.timeSeconds;
    if (options.includeQualifier) {
      const qTime = base.isSAT ? satTime : base.timeSeconds;
      const fTime = finalIsSAT ? satTime : n.timeSeconds;
      scoreCattle = round3((base.cattleCount + n.cattleCount) / 2);
      scoreTimeSeconds = round3((qTime + fTime) / 2);
    }
    map.set(`${n.duoId}:${bracket}`, {
      duoId: n.duoId,
      group: base.group,
      bracket,
      finalCattle: n.cattleCount,
      finalTimeSeconds: n.timeSeconds,
      finalIsSAT,
      qualCattle: base.cattleCount,
      qualTimeSeconds: base.timeSeconds,
      qualIsSAT: base.isSAT,
      scoreCattle,
      scoreTimeSeconds,
    });
  }
  return Array.from(map.values()).sort((a, b) =>
    compareByScore(
      { cattleCount: a.scoreCattle, timeSeconds: a.scoreTimeSeconds },
      { cattleCount: b.scoreCattle, timeSeconds: b.scoreTimeSeconds }
    )
  );
}

/**
 * Competidores que aparecem em mais de uma dupla finalista do MESMO bracket
 * (com parceiros diferentes). Muitos regulamentos limitam isso (cavalo/descanso);
 * o app não bloqueia, mas avisa o organizador.
 *
 * Retorna riderId -> duoIds finalistas em que ele aparece (só quando 2+).
 */
export function findRiderConflicts(
  finalistDuoIds: string[],
  duos: Array<{ id: string; riderOneId: string; riderTwoId: string }>
): Map<string, string[]> {
  const byId = new Map(duos.map((d) => [d.id, d]));
  const count = new Map<string, string[]>();
  for (const duoId of finalistDuoIds) {
    const d = byId.get(duoId);
    if (!d) continue;
    for (const rider of [d.riderOneId, d.riderTwoId]) {
      count.set(rider, [...(count.get(rider) ?? []), duoId]);
    }
  }
  return new Map(Array.from(count.entries()).filter(([, ids]) => ids.length > 1));
}

/**
 * Passadas da final que ainda faltam: finalistas de cada bracket sem passada
 * registrada naquele bracket.
 */
export function pendingFinalPasses(
  selection: Pick<FinalsSelection, 'finalists1D' | 'finalists2D'>,
  finalResults: PassResult[]
): { pending1D: string[]; pending2D: string[] } {
  const finals = finalResults.filter((r) => r.stage === 'Final');
  // Passadas legadas sem `bracket` contam para a final da categoria da dupla.
  const ran = (f: DuoScore, bracket: DuoGroup) =>
    finals.some((r) => r.duoId === f.duoId && (r.bracket ?? f.group) === bracket);
  return {
    pending1D: selection.finalists1D.filter((f) => !ran(f, '1D')).map((f) => f.duoId),
    pending2D: selection.finalists2D.filter((f) => !ran(f, '2D')).map((f) => f.duoId),
  };
}

/** Placar do líder atual do bracket (passada da final ou média, conforme o modo). */
export interface FinalLeader {
  scoreCattle: number;
  scoreTimeSeconds: number;
}

/** Melhor passada da qualificatória da dupla que vai correr (modo média). */
export interface OwnQualifier {
  cattleCount: number;
  /** Tempo já convertido (SAT → tempo máximo da prova). */
  timeSeconds: number;
}

/**
 * "Tempo a ser batido": o que a dupla prestes a correr precisa fazer NA
 * PASSADA DA FINAL para assumir a liderança do bracket.
 *
 * - Final zerada: bater o líder — pegar os bois dele em menos tempo, ou mais bois.
 * - Modo média: a média (qualif + final) precisa superar a média do líder, então
 *   o alvo na final é `2 × líder − própria qualificatória` (bois e tempo).
 */
export interface TimeToBeat {
  /** Placar do líder (passada da final ou média). */
  leaderCattle: number;
  leaderTimeSeconds: number;
  /** Bois que a dupla precisa pegar na final para EMPATAR o líder em bois. */
  cattleToBeat: number;
  /** Tempo máximo na final (exclusivo) para superar o líder empatando os bois. */
  targetTimeSeconds: number;
  /** Modo média: nem 10 bois na final alcançam o líder. */
  unreachable?: boolean;
  /** Modo média: a dupla já lidera mesmo com 0 bois na final. */
  alreadyAhead?: boolean;
  /** Indica que o cálculo considera a média qualificatória + final. */
  average?: boolean;
}

/** Máximo de bois numa passada (10 numerados). */
const MAX_CATTLE = 10;

/**
 * Calcula o tempo a ser batido diante do `leader` atual do bracket. Retorna
 * `null` quando ainda não há líder (ninguém correu a final) — nesse caso a
 * dupla assume a ponta apenas completando a passada. Passe `own` (melhor
 * passada da qualificatória da dupla) no modo média.
 */
export function computeTimeToBeat(leader: FinalLeader | null, own?: OwnQualifier | null): TimeToBeat | null {
  if (!leader) return null;
  if (!own) {
    return {
      leaderCattle: leader.scoreCattle,
      leaderTimeSeconds: leader.scoreTimeSeconds,
      cattleToBeat: leader.scoreCattle,
      targetTimeSeconds: leader.scoreTimeSeconds,
    };
  }
  const neededCattle = round3(2 * leader.scoreCattle - own.cattleCount);
  const neededTime = round3(2 * leader.scoreTimeSeconds - own.timeSeconds);
  return {
    leaderCattle: leader.scoreCattle,
    leaderTimeSeconds: leader.scoreTimeSeconds,
    cattleToBeat: Math.max(0, neededCattle),
    targetTimeSeconds: neededTime,
    average: true,
    unreachable: neededCattle > MAX_CATTLE || (neededCattle === MAX_CATTLE && neededTime <= 0),
    alreadyAhead: neededCattle < 0,
  };
}

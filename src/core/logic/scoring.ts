import { PassResult, DuoScore, normalizeSAT } from 'core/models/PassResult';
import { DuoGroup } from 'core/models/Duo';

/** Placar mínimo usado para comparar duas passadas/duplas. */
export interface ScoreLike {
  cattleCount: number;
  timeSeconds: number;
}

/**
 * Compara dois placares para ranqueamento.
 * A ordem de prioridade é:
 * 1. Maior número de bois
 * 2. Menor tempo (em segundos)
 *
 * Com 0 bois o tempo não diferencia ninguém (não há "tempo" sem pontuar), então
 * duas passadas zeradas — inclusive SAT — empatam.
 *
 * Retorna 0 em empate. O regulamento define o desempate (ex.: passada extra);
 * use `isTie`/`findCutoffTie` para sinalizar empates em vez de decidir ao acaso.
 */
export function compareByScore(a: ScoreLike, b: ScoreLike): number {
  if (a.cattleCount !== b.cattleCount) {
    return b.cattleCount - a.cattleCount; // mais bois vem primeiro
  }
  if (a.cattleCount === 0) return 0; // 0 bois: tempo irrelevante
  return a.timeSeconds - b.timeSeconds; // menor tempo vem primeiro
}

/** Dois placares empatados (mesmos bois e — havendo bois — mesmo tempo). */
export function isTie(a: ScoreLike, b: ScoreLike): boolean {
  return compareByScore(a, b) === 0;
}

/**
 * Calcula o melhor resultado por dupla dentro das qualificatórias.
 * Recebe todos os resultados e retorna um mapa (duoId -> melhor resultado).
 */
export interface DuoScoreMeta {
  group: DuoGroup;
  doublePrincipiante?: boolean;
}

export function buildBestQualifierScorePerDuo(
  results: PassResult[],
  duoMetaById: Map<string, DuoScoreMeta>
): Map<string, DuoScore> {
  const best = new Map<string, DuoScore>();

  results
    .filter((r) => r.stage === 'Qualifier')
    .forEach((r) => {
      const n = normalizeSAT(r);
      const meta = duoMetaById.get(r.duoId);
      const existing = best.get(r.duoId);

      const current: DuoScore = {
        duoId: r.duoId,
        group: meta?.group ?? '1D',
        doublePrincipiante: meta?.doublePrincipiante,
        cattleCount: n.cattleCount,
        timeSeconds: n.timeSeconds,
        isSAT: !!r.isSAT,
      };

      // Mantém o melhor: mais bois e menor tempo (empate mantém o primeiro).
      if (!existing || compareByScore(current, existing) < 0) {
        best.set(r.duoId, current);
      }
    });

  return best;
}

/**
 * Transforma um mapa de DuoScores em um array ordenado por ranking.
 */
export function standingsFromScores(
  scoresMap: Map<string, DuoScore>
): DuoScore[] {
  return Array.from(scoresMap.values()).sort(compareByScore);
}

/**
 * Detecta empate na linha de corte da final: duplas empatadas com a última
 * classificada (posição `cutoff`) que ficaram de fora, ou vice-versa. Retorna os
 * duoIds envolvidos (dentro e fora do corte) ou [] se não há empate na fronteira.
 *
 * Nesse caso quem entra na final é decidido pelo regulamento (desempate), não
 * pelo app — a tela deve avisar o organizador.
 */
export function findCutoffTie<T extends ScoreLike & { duoId: string }>(
  standings: T[],
  cutoff: number
): string[] {
  if (cutoff <= 0 || standings.length <= cutoff) return [];
  const last = standings[cutoff - 1];
  const firstOut = standings[cutoff];
  if (!isTie(last, firstOut)) return [];
  return standings.filter((s) => isTie(s, last)).map((s) => s.duoId);
}

/**
 * Agrupa as posições empatadas de uma classificação já ordenada. Retorna listas
 * de duoIds (só grupos com 2+ duplas), na ordem da classificação.
 */
export function findTieGroups<T extends ScoreLike & { duoId: string }>(sorted: T[]): string[][] {
  const groups: string[][] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && isTie(sorted[i], sorted[j])) j++;
    if (j - i > 1) groups.push(sorted.slice(i, j).map((s) => s.duoId));
    i = j;
  }
  return groups;
}

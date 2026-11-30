import React from 'react';
import { TimeToBeat } from 'core/logic/finals';
import { formatTime, formatCattle } from 'utils/formatTime';

type Props = {
  /** Bracket da final (1D/2D), apenas rótulo. */
  bracket: string;
  /** Resultado do cálculo, ou null quando ainda não há líder. */
  timeToBeat: TimeToBeat | null;
  /** Rótulo do líder atual, para dar contexto ao número. */
  leaderLabel?: string;
  /** Tamanho: `hero` para o telão do locutor, `compact` para o placar do scorer. */
  variant?: 'hero' | 'compact';
};

/**
 * Mostra o "tempo a ser batido" pela próxima dupla da final: quanto tempo ela
 * precisa fazer na passada para assumir a liderança do bracket.
 *
 * Por padrão a classificação vale só pela passada da final (todos começam
 * zerados); no modo média, a meta já desconta a qualificatória da dupla. Casos:
 *  - ainda não há líder → basta completar a passada para liderar;
 *  - já há líder → mostra o alvo: igualar os bois do líder em menos tempo (ou
 *    pegar mais bois que ele).
 */
export function TimeToBeatCard({ bracket, timeToBeat, leaderLabel, variant = 'compact' }: Props) {
  const isHero = variant === 'hero';

  const wrapper = isHero
    ? 'rounded-2xl bg-hay-500 text-white p-4 sm:p-6 border border-hay-600 shadow-lg'
    : 'rounded-lg bg-hay-500 text-white p-3 border border-hay-600';
  const label = isHero
    ? 'text-hay-100 text-xs uppercase tracking-widest mb-2'
    : 'text-hay-100 text-[11px] uppercase tracking-wide font-medium mb-1';
  const bigValue = isHero
    ? 'text-4xl sm:text-6xl font-bold font-serif leading-none'
    : 'text-2xl font-bold font-serif leading-none';
  const note = isHero ? 'text-sm text-hay-100 mt-2' : 'text-[11px] text-hay-100 mt-1';

  // Ainda ninguém correu a final: quem entrar assume a ponta ao completar.
  if (!timeToBeat) {
    return (
      <div className={wrapper}>
        <p className={label}>Tempo a bater — Final {bracket}</p>
        <p className={bigValue}>—</p>
        <p className={note}>Primeira passada da final: complete para assumir a liderança.</p>
      </div>
    );
  }

  const { cattleToBeat, targetTimeSeconds, leaderCattle, leaderTimeSeconds, average, unreachable, alreadyAhead } = timeToBeat;
  const leaderRef = `${leaderLabel ?? 'o líder'} (${formatCattle(leaderCattle)}b / ${formatTime(leaderTimeSeconds)} ${average ? 'de média' : 'na final'})`;
  const bois = (n: number) => `${formatCattle(n)} ${n === 1 ? 'boi' : 'bois'}`;

  // Modo média: a meta na final depende da qualificatória da própria dupla.
  if (average && alreadyAhead) {
    return (
      <div className={wrapper}>
        <p className={label}>Tempo a bater — Final {bracket} (média)</p>
        <p className={bigValue}>Lidera</p>
        <p className={note}>Pela qualificatória, a média já supera {leaderRef} com qualquer resultado na final.</p>
      </div>
    );
  }
  if (average && unreachable) {
    return (
      <div className={wrapper}>
        <p className={label}>Tempo a bater — Final {bracket} (média)</p>
        <p className={bigValue}>—</p>
        <p className={note}>Nem 10 bois na final alcançam a média de {leaderRef}.</p>
      </div>
    );
  }
  // Com 0 bois o tempo não desempata: se o líder está zerado, basta 1 boi.
  if (leaderCattle === 0) {
    return (
      <div className={wrapper}>
        <p className={label}>Tempo a bater — Final {bracket}{average ? ' (média)' : ''}</p>
        <p className={bigValue}>1 boi</p>
        <p className={note}>O líder está sem bois: qualquer boi na final assume a liderança.</p>
      </div>
    );
  }
  if (targetTimeSeconds <= 0) {
    // Empatar os bois não basta (o tempo exigido seria ≤ 0): precisa de mais bois.
    return (
      <div className={wrapper}>
        <p className={label}>Tempo a bater — Final {bracket}{average ? ' (média)' : ''}</p>
        <p className={bigValue}>{bois(Math.floor(cattleToBeat) + 1)}+</p>
        <p className={note}>Precisa pegar mais de {bois(cattleToBeat)} na final para superar {leaderRef}.</p>
      </div>
    );
  }

  // O alvo é um limite estrito ("< X"). Trunca para baixo no centésimo em vez
  // de deixar o toFixed(2) arredondar para cima — arredondar exibiria um tempo
  // que na verdade empata/perde por centésimos (ex.: 22.995s viraria "< 23.00s").
  const targetDisplay = Math.floor(targetTimeSeconds * 100) / 100;

  return (
    <div className={wrapper}>
      <p className={label}>Tempo a bater — Final {bracket}{average ? ' (média)' : ''}</p>
      <p className={bigValue}>&lt; {formatTime(targetDisplay)}</p>
      <p className={note}>
        {average ? 'Na final: ' : ''}faça {bois(cattleToBeat)} em menos tempo — ou mais bois — para superar {leaderRef}.
      </p>
    </div>
  );
}

import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useResults } from 'context/ResultContext';
import { useCompetition } from '../../context/CompetitionContext';
import { FinalAggregationEntry, pendingFinalPasses } from 'core/logic/finals';
import { formatTime, formatCattle } from 'utils/formatTime';
import { useToast } from '../../components/ui/Toast';
import { exportToExcel } from 'utils/exportExcel';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { GroupBadge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Spinner } from '../../components/ui/Spinner';

export default function FinalResults() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { getFinalAggregates, getFinalists, duosMeta, results: qualifierResults, finalResults } = useResults();
  const { duos: compDuos, competition, advanceStatus, persistQualifierResults, persistFinalResults, finalScoring } = useCompetition();
  const useAverage = !!finalScoring.includeQualifier;
  const [isFinishing, setIsFinishing] = useState(false);

  const aggregates = getFinalAggregates(finalScoring);
  // Passadas da final que ainda faltam — não deixa encerrar a prova incompleta.
  const { pending1D, pending2D } = pendingFinalPasses(getFinalists(competition?.finalsCutoff), finalResults);
  const pendingCount = pending1D.length + pending2D.length;
  const metaDuos = duosMeta.length > 0 ? duosMeta : compDuos;

  // While a finished competition is being loaded from Firestore, ResultContext
  // may be empty for the first render cycle. Show a spinner in that window
  // instead of a misleading "no results" empty state.
  const isFinished = competition?.status === 'finished';
  // Use ID-set equality so stale ResultContext data from a *different*
  // competition (same count by coincidence) doesn't falsely satisfy the check.
  const competitionResultIds = new Set([
    ...(competition?.qualifierResults?.map((r) => r.id) ?? []),
    ...(competition?.finalResults?.map((r) => r.id) ?? []),
  ]);
  const contextResultIds = new Set([
    ...qualifierResults.map((r) => r.id),
    ...finalResults.map((r) => r.id),
  ]);
  const hasFirestoreData = competitionResultIds.size > 0;
  const resultContextReady =
    hasFirestoreData &&
    [...competitionResultIds].every((rid) => contextResultIds.has(rid));
  const isLoadingResults = isFinished && hasFirestoreData && !resultContextReady;

  const rows = aggregates.map((a: FinalAggregationEntry) => {
    const duo = metaDuos.find((d) => d.id === a.duoId);
    return {
      duoId: a.duoId,
      duoLabel: duo?.label ?? a.duoId,
      passNumber: duo?.passNumber,
      group: a.group,
      bracket: a.bracket,
      finalCattle: a.finalCattle,
      finalTime: a.finalTimeSeconds,
      finalIsSAT: a.finalIsSAT,
      scoreCattle: a.scoreCattle,
      scoreTime: a.scoreTimeSeconds,
    };
  });

  // Posição calculada dentro de cada final (bracket), não globalmente. Como as
  // finais 1D e 2D são classificadas de forma independente, uma dupla 2D bem
  // colocada pode aparecer nas duas classificações (uma linha por bracket).
  const rows1D = rows.filter((r) => r.bracket === '1D').map((r, idx) => ({ ...r, position: idx + 1 }));
  const rows2D = rows.filter((r) => r.bracket === '2D').map((r, idx) => ({ ...r, position: idx + 1 }));

  function medal(pos: number) {
    if (pos === 1) return '🥇';
    if (pos === 2) return '🥈';
    if (pos === 3) return '🥉';
    return pos.toString();
  }

  async function handleFinish() {
    if (pendingCount > 0) {
      toast(`Faltam ${pendingCount} passada(s) da final. Registre todas antes de finalizar.`, 'error');
      return;
    }
    if (!window.confirm('Finalizar a competição? Depois disso os resultados não podem mais ser alterados.')) return;
    setIsFinishing(true);
    try {
      // Explicitly flush the latest results into the pending patch before
      // advancing status. This guards against any timing gap between the last
      // addResult call and the ResultSyncBridge useEffect — once status becomes
      // 'finished' the bridge stops writing, so this is the last safe window.
      persistQualifierResults(qualifierResults);
      persistFinalResults(finalResults);
      await advanceStatus('finished');
      navigate('/');
    } catch {
      toast('Erro ao finalizar a competição. Tente novamente.', 'error');
    } finally {
      setIsFinishing(false);
    }
  }

  function exportResults() {
    const combined = [
      ...rows1D.map((r) => ({ ...r, final: '1D' as const })),
      ...rows2D.map((r) => ({ ...r, final: '2D' as const })),
    ];
    exportToExcel(
      combined.map((r) => ({
        '#': r.position,
        Final: r.final,
        Passada: r.passNumber ?? '',
        Dupla: r.duoLabel,
        Categoria: r.group,
        Bois: r.finalCattle,
        ...(useAverage ? { 'Média Bois': r.scoreCattle, 'Média Tempo': r.scoreTime.toFixed(2) } : {}),
        'Tempo (s)': r.finalIsSAT ? 'SAT' : r.finalTime.toFixed(2),
      })),
      'Resultados_Finais'
    );
  }

  function ResultTable({ items, label }: { items: typeof rows1D; label: string }) {
    return (
      <Card title={label} noPadding>
        {items.length === 0 ? (
          <EmptyState title="Sem resultados" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-dust-50 border-b border-dust-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-rope-500 uppercase tracking-wide w-12">#</th>
                  <th className="px-4 py-3 text-center text-xs font-semibold text-rope-500 uppercase tracking-wide">Passada</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-rope-500 uppercase tracking-wide">Dupla</th>
                  <th className="px-4 py-3 text-center text-xs font-semibold text-rope-500 uppercase tracking-wide">Grupo</th>
                  <th className="px-4 py-3 text-center text-xs font-semibold text-rope-500 uppercase tracking-wide">Bois</th>
                  <th className="px-4 py-3 text-center text-xs font-semibold text-rope-500 uppercase tracking-wide">Tempo</th>
                  {useAverage && <th className="px-4 py-3 text-center text-xs font-semibold text-rope-500 uppercase tracking-wide">Média</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-dust-100">
                {items.map((r, idx) => (
                  <tr
                    key={r.duoId}
                    className={[
                      'transition-colors',
                      idx === 0 ? 'bg-hay-50' : idx === 1 ? 'bg-dust-50' : 'hover:bg-dust-50',
                    ].join(' ')}
                  >
                    <td className="px-4 py-3 text-lg text-center w-12">{medal(idx + 1)}</td>
                    <td className="px-4 py-3 text-center text-rope-400 text-xs font-mono">{r.passNumber ?? '—'}</td>
                    <td className="px-4 py-3 font-semibold text-rope-800 max-w-[160px] truncate">{r.duoLabel}</td>
                    <td className="px-4 py-3 text-center"><GroupBadge group={r.group} size="md" /></td>
                    <td className="px-4 py-3 text-center">
                      <span className="font-bold text-saddle-700 text-base">{r.finalCattle}</span>
                      <span className="text-rope-400 text-xs ml-1">bois</span>
                    </td>
                    <td className="px-4 py-3 text-center text-rope-600 font-medium">
                      {formatTime(r.finalTime, r.finalIsSAT)}
                    </td>
                    {useAverage && (
                      <td className="px-4 py-3 text-center font-semibold text-saddle-700">
                        {formatCattle(r.scoreCattle)}b · {formatTime(r.scoreTime)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    );
  }

  return (
    <div>
      <PageHeader
        title="Resultados Finais"
        subtitle={`${rows.length} dupla${rows.length !== 1 ? 's' : ''} classificada${rows.length !== 1 ? 's' : ''}${useAverage ? ' · classificação pela média qualificatória + final' : ''}`}
        actions={
          <Button variant="outline" size="sm" onClick={exportResults} disabled={rows.length === 0}>
            Exportar Excel
          </Button>
        }
      />

      {isLoadingResults ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon="🏆"
          title="Sem resultados ainda"
          description={
            isFinished
              ? 'Nenhum resultado registrado nesta competição.'
              : 'Registre os resultados da final para ver a classificação.'
          }
          action={
            !isFinished ? (
              <Button variant="outline" onClick={() => navigate(`/competition/${id}/final`)}>
                ← Ir para a Final
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-5">
          {rows1D.length > 0 && <ResultTable items={rows1D} label={`Classificação 1D (${rows1D.length} duplas)`} />}
          {rows2D.length > 0 && <ResultTable items={rows2D} label={`Classificação 2D (${rows2D.length} duplas)`} />}

          <div className="flex justify-center pt-2">
            {competition?.status === 'finished' ? (
              <Button variant="secondary" onClick={() => navigate('/')}>
                Voltar ao Início
              </Button>
            ) : (
              <div className="flex flex-col items-center gap-2">
                {pendingCount > 0 && (
                  <p className="text-xs text-brand-500">
                    Faltam {pendingCount} passada(s) da final ({pending1D.length} na 1D, {pending2D.length} na 2D).
                  </p>
                )}
                <Button onClick={handleFinish} loading={isFinishing} disabled={pendingCount > 0}>
                  Finalizar Competição
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

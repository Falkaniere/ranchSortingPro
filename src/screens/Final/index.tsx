import React, { useState, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useResults } from 'context/ResultContext';
import { useCompetition } from '../../context/CompetitionContext';
import { useToast } from '../../components/ui/Toast';
import { useSubscription } from '../../hooks/useSubscription';
import { PassResult, SAT_TIME_SECONDS } from 'core/models/PassResult';
import { formatTime, formatCattle } from 'utils/formatTime';
import { Duo, DuoGroup } from 'core/models/Duo';
import { exportToExcel } from 'utils/exportExcel';
import { parsePassTime } from '../../core/constants';
import { exportResultsToPng } from 'utils/exportPng';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { GroupBadge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { UpgradeBadge, UpgradeModal } from '../../components/ui/UpgradePrompt';
import { QuickSelect } from '../../components/ui/QuickSelect';
import { TimeToBeatCard } from '../../components/ui/TimeToBeatCard';
import { computeTimeToBeat, findRiderConflicts } from 'core/logic/finals';
import { compareByScore, findTieGroups } from 'core/logic/scoring';

type PendingEntry = {
  duoId: string;
  label: string;
  group: DuoGroup;
  cattleCount: number;
  timeSeconds: number;
  isSAT?: boolean;
};

type FormState = { cattle: number | null; calledCattle: number | null; time: string };
const emptyForm = (): FormState => ({ cattle: null, calledCattle: null, time: '' });

export default function Finals() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { isPro } = useSubscription();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const { getFinalists, getBestQualifierScores, getFinalAggregates, addFinalResult, updateFinalResult, removeFinalResult, finalResults, duosMeta } = useResults();
  const { competition, competitors, maxPassTimeSeconds, finalScoring, setFinalIncludesQualifier } = useCompetition();
  const useAverage = !!finalScoring.includeQualifier;
  const isFinished = competition?.status === 'finished';

  const finalists = useMemo(() => getFinalists(competition?.finalsCutoff), [getFinalists, competition?.finalsCutoff]);
  const bestScores = useMemo(() => getBestQualifierScores(), [getBestQualifierScores]);

  // Default: 2D vai primeiro
  const [activeTab, setActiveTab] = useState<'1D' | '2D'>('2D');
  const [forms, setForms] = useState<Record<'1D' | '2D', FormState>>({ '1D': emptyForm(), '2D': emptyForm() });
  const [timeError, setTimeError] = useState('');
  const [editing, setEditing] = useState<{ id: string; cattle: string; time: string; calledCattle: string; isSAT: boolean } | null>(null);

  function toPendingEntries(entries: Array<{ duoId: string; cattleCount: number; timeSeconds: number; isSAT?: boolean }>): PendingEntry[] {
    return entries.map((e) => {
      const duo = duosMeta.find((d: Duo) => d.id === e.duoId);
      return {
        duoId: e.duoId,
        label: duo?.label ?? e.duoId,
        group: duo?.group ?? '1D',
        cattleCount: e.cattleCount,
        timeSeconds: e.timeSeconds,
        isSAT: e.isSAT,
      };
    });
  }

  function getPendingList(bracket: '1D' | '2D'): PendingEntry[] {
    const sorted = bracket === '1D'
      ? [...finalists.finalists1D].reverse()
      : [...finalists.finalists2D].reverse();
    return toPendingEntries(sorted).filter(
      (entry) => !finalResults.some(
        (r: PassResult) =>
          r.duoId === entry.duoId && r.stage === 'Final' && (r.bracket ?? entry.group) === bracket
      )
    );
  }

  const pending1D = getPendingList('1D');
  const pending2D = getPendingList('2D');
  const pendingActive = activeTab === '1D' ? pending1D : pending2D;
  const currentDuo = pendingActive[0] ?? null;
  const currentForm = forms[activeTab];

  // Placar oficial (final zerada ou média qualif + final), por dupla+bracket.
  const aggregates = useMemo(() => getFinalAggregates(finalScoring), [getFinalAggregates, finalScoring]);
  const scoreByKey = useMemo(
    () => new Map(aggregates.map((e) => [`${e.duoId}:${e.bracket}`, e])),
    [aggregates]
  );

  const partials = useMemo(() => {
    return finalResults
      .filter((r) => r.stage === 'Final')
      .map((r: PassResult) => {
        const duo = duosMeta.find((d: Duo) => d.id === r.duoId);
        const quali = bestScores.get(r.duoId);
        if (!duo || !quali) return null;
        return {
          resultId: r.id,
          duoId: r.duoId,
          label: duo.label,
          passNumber: duo.passNumber,
          group: duo.group,
          bracket: r.bracket ?? duo.group,
          qualiCattle: quali.cattleCount,
          qualiTime: quali.timeSeconds,
          qualiIsSAT: !!quali.isSAT,
          finalCattle: r.cattleCount,
          finalTime: r.timeSeconds,
          finalIsSAT: r.isSAT ?? false,
          calledCattle: r.calledCattle,
          scoreCattle: scoreByKey.get(`${r.duoId}:${r.bracket ?? duo.group}`)?.scoreCattle ?? r.cattleCount,
          scoreTime: scoreByKey.get(`${r.duoId}:${r.bracket ?? duo.group}`)?.scoreTimeSeconds ?? r.timeSeconds,
        };
      })
      .filter(Boolean);
  }, [finalResults, bestScores, duosMeta, scoreByKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function validateForm(): number | null {
    if (currentForm.cattle === null) {
      toast('Selecione a quantidade de bois.', 'error');
      return null;
    }
    const t = parsePassTime(currentForm.time, maxPassTimeSeconds);
    if (t === null) {
      setTimeError(`Tempo inválido (máximo ${maxPassTimeSeconds}s)`);
      return null;
    }
    setTimeError('');
    return t;
  }

  function saveFinalResult(isSAT = false) {
    if (!currentDuo || isFinished) return;
    const validTime = isSAT ? SAT_TIME_SECONDS : validateForm();
    if (validTime === null) return;
    const c = isSAT ? 0 : currentForm.cattle!;
    const t = validTime;
    addFinalResult(currentDuo.duoId, activeTab, c, t, isSAT, currentForm.calledCattle ?? undefined);
    setForms({ ...forms, [activeTab]: emptyForm() });
    setTimeError('');
    toast(isSAT ? `SAT — ${currentDuo.label}` : 'Resultado salvo!', 'success');
  }

  function handleTabChange(tab: '1D' | '2D') {
    setActiveTab(tab);
    setForms({ ...forms, [tab]: emptyForm() });
    setTimeError('');
  }

  function setFormField(field: keyof FormState, value: any) {
    setForms({ ...forms, [activeTab]: { ...currentForm, [field]: value } });
    if (field === 'time') setTimeError('');
  }

  const partialsFiltered = partials
    .filter((p) => p?.bracket === activeTab)
    .sort((a, b) =>
      compareByScore(
        { cattleCount: a!.scoreCattle, timeSeconds: a!.scoreTime },
        { cattleCount: b!.scoreCattle, timeSeconds: b!.scoreTime }
      )
    );

  // Empates na classificação da final (mesmos bois e tempo): o regulamento decide.
  const finalTieIds = new Set(
    findTieGroups(
      partialsFiltered.map((p) => ({ duoId: p!.duoId, cattleCount: p!.scoreCattle, timeSeconds: p!.scoreTime }))
    ).flat()
  );

  // Mesmo competidor em duas duplas finalistas do bracket ativo (parceiros diferentes).
  const activeFinalistIds = (activeTab === '1D' ? finalists.finalists1D : finalists.finalists2D).map((f) => f.duoId);
  const riderConflicts = findRiderConflicts(activeFinalistIds, duosMeta);

  function startEditFinal(p: NonNullable<(typeof partials)[number]>) {
    setEditing({
      id: p.resultId,
      cattle: p.finalIsSAT ? '' : String(p.finalCattle),
      time: p.finalIsSAT ? '' : String(p.finalTime),
      calledCattle: p.calledCattle != null ? String(p.calledCattle) : '',
      isSAT: p.finalIsSAT,
    });
  }

  function saveEditFinal() {
    if (!editing || isFinished) return;
    const called = editing.calledCattle === '' ? undefined : Math.trunc(Number(editing.calledCattle));
    if (called !== undefined && (!(called >= 0) || called > 9)) { toast('Boi cantado deve ser de 0 a 9.', 'error'); return; }
    if (editing.isSAT) {
      updateFinalResult(editing.id, 0, SAT_TIME_SECONDS, called, true);
    } else {
      const c = Math.trunc(Number(editing.cattle));
      if (editing.cattle === '' || !(c >= 0) || c > 10) { toast('Informe a quantidade de bois (0–10).', 'error'); return; }
      const t = parsePassTime(editing.time, maxPassTimeSeconds);
      if (t === null) { toast(`Tempo inválido (máximo ${maxPassTimeSeconds}s)`, 'error'); return; }
      updateFinalResult(editing.id, c, t, called, false);
    }
    setEditing(null);
    toast('Resultado da final atualizado!', 'success');
  }

  function removeFinal(p: NonNullable<(typeof partials)[number]>) {
    if (isFinished) return;
    if (!window.confirm(`Excluir a passada da final de ${p.label}? A dupla volta para a fila.`)) return;
    removeFinalResult(p.resultId);
    setEditing(null);
    toast('Passada da final excluída.', 'info');
  }

  // Líder atual do bracket e o tempo que a dupla atual precisa bater. Usa o
  // mesmo agregado oficial da final (getFinalAggregates → aggregateFinals), que
  // já ordena por total (mais bois, depois menor tempo) e normaliza passadas SAT.
  const bracketLeader = useMemo(() => {
    const leader = aggregates.find((e) => e.bracket === activeTab);
    if (!leader) return null;
    const duo = duosMeta.find((d: Duo) => d.id === leader.duoId);
    return {
      label: duo?.label ?? leader.duoId,
      scoreCattle: leader.scoreCattle,
      scoreTimeSeconds: leader.scoreTimeSeconds,
    };
  }, [aggregates, activeTab, duosMeta]);

  const timeToBeat = currentDuo
    ? computeTimeToBeat(
        bracketLeader,
        useAverage
          ? { cattleCount: currentDuo.cattleCount, timeSeconds: currentDuo.isSAT ? maxPassTimeSeconds : currentDuo.timeSeconds }
          : null
      )
    : null;

  function handleToggleAverage(value: boolean) {
    if (isFinished) return;
    if (finalResults.length > 0 && !window.confirm(
      value
        ? 'Passar a classificar a final pela MÉDIA (qualificatória + final)? A classificação atual será recalculada.'
        : 'Voltar a classificar só pela passada da final (final zerada)? A classificação atual será recalculada.'
    )) return;
    setFinalIncludesQualifier(value);
  }

  const FINAL_COLUMNS = [
    { header: '#', width: 36, align: 'center' as const },
    { header: 'PASSADA', width: 56, align: 'center' as const },
    { header: 'DUPLA', width: 170, align: 'left' as const },
    { header: 'GRP', width: 44, align: 'center' as const },
    { header: 'B.C', width: 44, align: 'center' as const },
    { header: 'Q.BOIS', width: 52, align: 'center' as const },
    { header: 'Q.TEMPO', width: 64, align: 'center' as const },
    { header: 'F.BOIS', width: 52, align: 'center' as const },
    { header: 'F.TEMPO', width: 64, align: 'center' as const },
    ...(useAverage ? [{ header: 'MÉDIA', width: 96, align: 'center' as const }] : []),
  ];

  function handleExportFinalPng() {
    const sorted = partialsFiltered;
    const rows = sorted.map((p, idx) => ({
      cells: [
        idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : String(idx + 1),
        p?.passNumber != null ? String(p.passNumber) : '—',
        p?.label ?? '',
        p?.group ?? '',
        p?.calledCattle != null ? String(p.calledCattle) : '—',
        String(p?.qualiCattle ?? ''),
        formatTime(p?.qualiTime ?? 0, p?.qualiIsSAT),
        String(p?.finalCattle ?? ''),
        formatTime(p?.finalTime ?? 0, p?.finalIsSAT),
        ...(useAverage ? [`${formatCattle(p?.scoreCattle ?? 0)}b · ${formatTime(p?.scoreTime ?? 0)}`] : []),
      ],
      highlight: idx < 3,
      isSAT: p?.finalIsSAT ?? false,
    }));
    exportResultsToPng({
      title: `Final ${activeTab} — Parciais`,
      subtitle: `${partialsFiltered.length} duplas`,
      columns: FINAL_COLUMNS,
      rows,
      fileName: `Resultados_Final_${activeTab}`,
    });
  }

  return (
    <div>
      <PageHeader
        title="Final"
        subtitle={`${finalists.finalists1D.length} finalistas 1D · ${finalists.finalists2D.length} finalistas 2D`}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {!isPro && <UpgradeBadge />}
            <Button
              variant="outline"
              size="sm"
              onClick={
                isPro
                  ? () => {
                      exportToExcel(
                        partialsFiltered.map((p, idx) => ({
                          '#': idx + 1,
                          Passada: p?.passNumber ?? '',
                          Dupla: p?.label,
                          Grupo: p?.group,
                          'Boi Cantado': p?.calledCattle ?? '',
                          'Bois Qualif.': p?.qualiCattle,
                          'Tempo Qualif.': p?.qualiIsSAT ? 'SAT' : p?.qualiTime?.toFixed(2),
                          'Bois Final': p?.finalCattle,
                          'Tempo Final': p?.finalIsSAT ? 'SAT' : p?.finalTime?.toFixed(2),
                          ...(useAverage
                            ? { 'Média Bois': p?.scoreCattle, 'Média Tempo': p?.scoreTime?.toFixed(2) }
                            : {}),
                        })),
                        `Resultados_Finais_${activeTab}`
                      );
                    }
                  : () => setUpgradeOpen(true)
              }
              disabled={partialsFiltered.length === 0}
            >
              Planilha {activeTab}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={isPro ? handleExportFinalPng : () => setUpgradeOpen(true)}
              disabled={partialsFiltered.length === 0}
            >
              PNG {activeTab}
            </Button>
            <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
          </div>
        }
      />

      <label className="flex items-start gap-3 mb-4 p-3 rounded-lg bg-white border border-dust-300 w-fit max-w-full cursor-pointer select-none">
        <input
          type="checkbox"
          role="switch"
          aria-checked={useAverage}
          checked={useAverage}
          disabled={isFinished}
          onChange={(e) => handleToggleAverage(e.target.checked)}
          className="mt-0.5 w-4 h-4 rounded border-dust-400 text-saddle-600 focus:ring-hay-400"
        />
        <span>
          <span className="text-sm font-medium text-rope-800 block">Contar classificatória para média final</span>
          <span className="text-xs text-rope-500 block">
            {useAverage
              ? 'Ligado: a classificação da final é a média entre a melhor passada da qualificatória e a passada da final.'
              : 'Desligado: final zerada — vale só a passada da final.'}
          </span>
        </span>
      </label>

      {/* Tabs — 2D primeiro, mas 1D livre para consulta a qualquer momento */}
      <div className="flex gap-0 mb-5 bg-white rounded-xl border border-dust-300 p-1 w-fit">
        {(['2D', '1D'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => handleTabChange(tab)}
            className={[
              'px-5 py-2 rounded-lg text-sm font-semibold transition-all',
              activeTab === tab
                ? 'bg-saddle-600 text-white shadow-sm'
                : 'text-rope-500 hover:text-rope-800',
            ].join(' ')}
          >
            Categoria {tab}
            <span className={`ml-1.5 text-xs rounded-full px-1.5 py-0.5 ${activeTab === tab ? 'bg-saddle-500 text-white' : 'bg-dust-200 text-rope-400'}`}>
              {tab === '1D' ? finalists.finalists1D.length : finalists.finalists2D.length}
            </span>
          </button>
        ))}
      </div>

      {(riderConflicts.size > 0 || finalTieIds.size > 0) && (
        <div className="mb-4 flex flex-col gap-2">
          {riderConflicts.size > 0 && (
            <div role="alert" className="p-3 rounded-lg bg-hay-50 border border-hay-200 text-xs text-hay-800">
              Competidor(es) em mais de uma dupla finalista {activeTab}:{' '}
              {Array.from(riderConflicts.entries())
                .map(([riderId, duoIds]) => `${competitors.find((c) => c.id === riderId)?.name ?? riderId} (${duoIds.length} duplas)`)
                .join(', ')}. Confira o regulamento (troca de cavalo / limite de passadas na final).
            </div>
          )}
          {finalTieIds.size > 0 && (
            <div role="alert" className="p-3 rounded-lg bg-hay-50 border border-hay-200 text-xs text-hay-800">
              Há duplas empatadas (mesmos bois e tempo) na final {activeTab}. Aplique o desempate do regulamento e corrija o resultado.
            </div>
          )}
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-5">
        {/* Entry form */}
        {!isFinished && <div className="md:col-span-1 lg:col-span-2 flex flex-col gap-4">
          {currentDuo ? (
            <Card title={`Registrar resultado — ${activeTab}`}>
              <div className="mb-4 p-3 rounded-lg bg-hay-50 border border-hay-200">
                <p className="text-xs text-hay-700 font-medium mb-0.5">Dupla atual</p>
                <p className="text-rope-800 font-semibold text-sm">{currentDuo.label}</p>
                <div className="flex gap-2 mt-1">
                  <GroupBadge group={currentDuo.group} />
                  <span className="text-xs text-rope-400">
                    Qualif.: {currentDuo.cattleCount} bois / {formatTime(currentDuo.timeSeconds, currentDuo.isSAT)}
                  </span>
                </div>
              </div>

              <div className="mb-4">
                <TimeToBeatCard bracket={activeTab} timeToBeat={timeToBeat} leaderLabel={bracketLeader?.label} />
              </div>

              <div className="flex flex-col gap-4">
                <QuickSelect
                  label="Boi Cantado"
                  value={currentForm.calledCattle}
                  onChange={(v) => setFormField('calledCattle', v)}
                  min={0}
                  max={9}
                  cols={5}
                />

                <QuickSelect
                  label="Quantidade de Bois"
                  value={currentForm.cattle}
                  onChange={(v) => setFormField('cattle', v)}
                  min={0}
                  max={10}
                  cols={6}
                />

                <div>
                  <label className="text-sm font-medium text-rope-700 block mb-1">Tempo (segundos)</label>
                  <input
                    type="number" min={0.01} step={0.01} placeholder="45.5"
                    value={currentForm.time}
                    onChange={(e) => setFormField('time', e.target.value)}
                    className={`w-full px-3 py-2 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-hay-400 ${timeError ? 'border-brand-500' : 'border-dust-300'}`}
                  />
                  {timeError && <p className="text-xs text-brand-500 mt-0.5">{timeError}</p>}
                </div>

                <div className="flex gap-2">
                  <Button onClick={() => saveFinalResult(false)} fullWidth>Salvar</Button>
                  <Button onClick={() => saveFinalResult(true)} variant="danger" title="SAT">SAT</Button>
                </div>
              </div>
            </Card>
          ) : (
            <Card>
              <div className="text-center py-4">
                <div className="text-4xl mb-2">✅</div>
                <p className="font-semibold text-pasture-700">Categoria {activeTab} completa!</p>
                {activeTab === '2D' && pending1D.length > 0 && (
                  <Button className="mt-3" size="sm" onClick={() => handleTabChange('1D')}>
                    Ir para 1D →
                  </Button>
                )}
              </div>
            </Card>
          )}

          {pendingActive.length > 0 && (
            <Card title={`Aguardando — ${activeTab} (${pendingActive.length})`} noPadding>
              <ul className="divide-y divide-dust-200 max-h-64 overflow-y-auto">
                {pendingActive.map((entry, i) => (
                  <li key={entry.duoId} className="px-4 py-2.5 flex items-center gap-2">
                    <span className="text-rope-400 text-xs w-5">{i + 1}.</span>
                    <span className="text-rope-700 text-sm flex-1 truncate">{entry.label}</span>
                    <span className="text-xs text-rope-400">{entry.cattleCount}b / {formatTime(entry.timeSeconds, entry.isSAT)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {pending1D.length === 0 && pending2D.length === 0 && finalists.finalists1D.length > 0 && (
            <Button onClick={() => navigate(`/competition/${id}/final-results`)} size="lg" fullWidth>
              Ver Resultados Finais →
            </Button>
          )}
        </div>}

        {/* Results table */}
        <Card className={isFinished ? 'md:col-span-2 lg:col-span-5' : 'md:col-span-1 lg:col-span-3'} title={`Parciais ${activeTab} (${partialsFiltered.length})`} noPadding>
          {partialsFiltered.length === 0 ? (
            <EmptyState icon="🏆" title="Sem resultados ainda" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-dust-50 border-b border-dust-200">
                  <tr>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-rope-500 uppercase">#</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase">Passada</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-rope-500 uppercase">Dupla</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase">B.C</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase hidden sm:table-cell">Q.B</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase hidden sm:table-cell">Q.T</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase">F.B</th>
                    <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase">F.T</th>
                    {useAverage && <th className="px-3 py-2.5 text-center text-xs font-semibold text-rope-500 uppercase">Média</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-dust-100">
                  {partialsFiltered.map((p, idx) => {
                    if (!p) return null;
                    const isEditing = editing?.id === p.resultId && !isFinished;
                    const inputCls = 'w-14 px-1.5 py-1 border border-hay-400 rounded text-xs text-center focus:outline-none disabled:bg-dust-100';
                    return (
                      <tr key={p.resultId} className={idx === 0 ? 'bg-hay-50' : 'hover:bg-dust-50 transition-colors'}>
                        <td className="px-3 py-2.5 text-rope-400 text-xs font-semibold">
                          {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                        </td>
                        <td className="px-3 py-2.5 text-center text-rope-400 text-xs font-mono">{p.passNumber ?? '—'}</td>
                        <td className="px-3 py-2.5 font-medium text-rope-800 text-xs max-w-[120px] truncate">
                          {p.label}
                          {finalTieIds.has(p.duoId) && (
                            <span className="ml-1 text-[10px] font-semibold text-brand-500" title="Empate em bois e tempo — aplicar o desempate do regulamento">EMPATE</span>
                          )}
                        </td>
                        {isEditing && editing ? (
                          <>
                            <td className="px-1.5 py-1.5"><input type="number" min={0} max={9} value={editing.calledCattle} onChange={(e) => setEditing({ ...editing, calledCattle: e.target.value })} className={inputCls} /></td>
                            <td className="hidden sm:table-cell" />
                            <td className="hidden sm:table-cell" />
                            <td className="px-1.5 py-1.5"><input type="number" min={0} max={10} step={1} disabled={editing.isSAT} value={editing.isSAT ? '' : editing.cattle} onChange={(e) => setEditing({ ...editing, cattle: e.target.value })} className={inputCls} /></td>
                            <td className="px-1.5 py-1.5">
                              <div className="flex items-center gap-1">
                                <input type="number" min={0.01} step={0.01} disabled={editing.isSAT} placeholder={editing.isSAT ? 'SAT' : ''} value={editing.isSAT ? '' : editing.time} onChange={(e) => setEditing({ ...editing, time: e.target.value })} className={inputCls} />
                                <label className="flex items-center gap-0.5 text-[10px] text-rope-500"><input type="checkbox" checked={editing.isSAT} onChange={(e) => setEditing({ ...editing, isSAT: e.target.checked })} />SAT</label>
                                <button onClick={saveEditFinal} aria-label="Salvar correção" className="px-1.5 py-0.5 bg-pasture-600 text-white text-xs rounded">✓</button>
                                <button onClick={() => setEditing(null)} className="px-1.5 py-0.5 bg-dust-300 text-rope-600 text-xs rounded">✕</button>
                                <button onClick={() => removeFinal(p)} title="Excluir passada (a dupla volta para a fila)" className="px-1.5 py-0.5 text-brand-500 text-xs rounded hover:bg-brand-500/10">🗑</button>
                              </div>
                            </td>
                            {useAverage && <td />}
                          </>
                        ) : (
                          <>
                            <td className="px-3 py-2.5 text-center text-rope-500 text-xs">{p.calledCattle ?? '—'}</td>
                            <td className="px-3 py-2.5 text-center text-rope-600 text-xs hidden sm:table-cell">{p.qualiCattle}</td>
                            <td className="px-3 py-2.5 text-center text-rope-600 text-xs hidden sm:table-cell">{formatTime(p.qualiTime, p.qualiIsSAT)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-rope-800 text-xs">{p.finalCattle}</td>
                            <td className="px-3 py-2.5 text-center text-rope-600 text-xs">
                              {formatTime(p.finalTime, p.finalIsSAT)}
                              {!isFinished && (
                                <button onClick={() => startEditFinal(p)} title="Corrigir resultado" aria-label={`Corrigir resultado de ${p.label}`} className="ml-1 p-1 rounded text-rope-400 hover:text-saddle-600 hover:bg-dust-100">✎</button>
                              )}
                            </td>
                            {useAverage && (
                              <td className="px-3 py-2.5 text-center text-xs font-semibold text-saddle-700">
                                {formatCattle(p.scoreCattle)}b · {formatTime(p.scoreTime)}
                              </td>
                            )}
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="px-4 py-2 bg-dust-50 border-t border-dust-200 text-xs text-rope-400">
                B.C = Boi Cantado · Q.B = Bois Qualif. · F.B = Bois Final · F.T = Tempo Final{useAverage && ' · Média = (Qualif. + Final) ÷ 2, SAT conta como tempo máximo'}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

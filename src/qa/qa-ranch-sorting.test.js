/**
 * Bateria de QA — regras de Ranch Sorting (ver docs/regras-ranch-sorting-brasil.md
 * e docs/qa-ranch-sorting-relatorio.md). Os IDs entre colchetes ([Q-01], [P-04]...)
 * referem-se aos achados do relatório — cada um tem um teste de regressão.
 */
import { normalizeSAT, SAT_TIME_SECONDS } from 'core/models/PassResult';
import { compareByScore, buildBestQualifierScorePerDuo, findCutoffTie, findTieGroups, isTie } from 'core/logic/scoring';
import { selectFinalists, aggregateFinals, computeTimeToBeat, findRiderConflicts, pendingFinalPasses, finalScoringOptions } from 'core/logic/finals';
import { generateUniqueDuos } from 'core/logic/pairing';
import { canPair, computeDuoGroup, isDoublePrincipiante, duoKeyFromRiders } from 'core/models/Duo';
import { normalizeCategory, parseCategory } from 'core/models/Competidor';
import {
  DEFAULT_MAX_PASS_TIME_SECONDS, MAX_PASS_TIME_LIMIT, resolveMaxPassTime, parsePassTime, sanitizeNumRounds, roundPassTime,
} from 'core/constants';
import { buildImportedDuos, parseDuoGroup } from 'utils/importDuos';
import { newId } from 'utils/uuid';
import { normalizeName, nameSimilarity } from 'utils/nameNormalization';
import { formatTime } from 'utils/formatTime';

const q = (id, duoId, cattleCount, timeSeconds, extra = {}) => ({
  id, duoId, stage: 'Qualifier', cattleCount, timeSeconds, ...extra,
});
const f = (id, duoId, bracket, cattleCount, timeSeconds, extra = {}) => ({
  id, duoId, stage: 'Final', bracket, cattleCount, timeSeconds, ...extra,
});
const meta = (entries) => new Map(entries.map(([id, group, pp]) => [id, { group, doublePrincipiante: pp }]));
const comp = (id, category, name = id) => ({ id, name, category, passes: 2 });

// ───────────────────────────── Ranking ─────────────────────────────
describe('Ranking (R3, R5)', () => {
  it('mais bois vence mesmo com tempo pior', () => {
    expect(compareByScore({ cattleCount: 10, timeSeconds: 59 }, { cattleCount: 9, timeSeconds: 12 })).toBeLessThan(0);
  });
  it('mesmos bois: menor tempo vence', () => {
    expect(compareByScore({ cattleCount: 8, timeSeconds: 30 }, { cattleCount: 8, timeSeconds: 31 })).toBeLessThan(0);
  });
  it('SAT normaliza para 0 bois e tempo-limite, ignorando valores digitados', () => {
    const n = normalizeSAT(q('1', 'a', 7, 10, { isSAT: true }));
    expect(n.cattleCount).toBe(0);
    expect(n.timeSeconds).toBe(SAT_TIME_SECONDS);
  });
  it('SAT fica abaixo de qualquer passada com 1+ boi', () => {
    expect(compareByScore({ cattleCount: 1, timeSeconds: 89 }, { cattleCount: 0, timeSeconds: SAT_TIME_SECONDS })).toBeLessThan(0);
  });
  it('melhor passada por dupla: mantém a melhor entre várias', () => {
    const best = buildBestQualifierScorePerDuo(
      [q('1', 'a', 5, 40), q('2', 'a', 7, 50), q('3', 'a', 7, 45), q('4', 'a', 6, 10)],
      meta([['a', '1D']])
    );
    expect(best.get('a')).toMatchObject({ cattleCount: 7, timeSeconds: 45 });
  });
  it('ignora passadas de Final no melhor da qualificatória', () => {
    const best = buildBestQualifierScorePerDuo([f('1', 'a', '1D', 10, 10)], meta([['a', '1D']]));
    expect(best.size).toBe(0);
  });
  it('passada de dupla sem meta assume 1D (default silencioso)', () => {
    const best = buildBestQualifierScorePerDuo([q('1', 'ghost', 3, 30)], new Map());
    expect(best.get('ghost').group).toBe('1D');
  });

  it('[Q-01] empate total é detectado (isTie / findTieGroups) para o regulamento decidir', () => {
    expect(isTie({ cattleCount: 8, timeSeconds: 30.1 }, { cattleCount: 8, timeSeconds: 30.1 })).toBe(true);
    const sorted = [
      { duoId: 'a', cattleCount: 9, timeSeconds: 20 },
      { duoId: 'b', cattleCount: 8, timeSeconds: 30 },
      { duoId: 'c', cattleCount: 8, timeSeconds: 30 },
      { duoId: 'd', cattleCount: 0, timeSeconds: 10 },
      { duoId: 'e', cattleCount: 0, timeSeconds: 120 },
    ];
    expect(findTieGroups(sorted)).toEqual([['b', 'c'], ['d', 'e']]);
  });
  it('[Q-02] empate na linha de corte é sinalizado (findCutoffTie) em vez de decidido ao acaso', () => {
    const st = [
      { duoId: 'a', cattleCount: 10, timeSeconds: 20 },
      { duoId: 'b', cattleCount: 8, timeSeconds: 30 },
      { duoId: 'c', cattleCount: 8, timeSeconds: 30 },
      { duoId: 'd', cattleCount: 7, timeSeconds: 30 },
    ];
    expect(findCutoffTie(st, 2).sort()).toEqual(['b', 'c']);
    expect(findCutoffTie(st, 3)).toEqual([]); // c (dentro) x d (fora) não empatam
    expect(findCutoffTie(st, 1)).toEqual([]);
    expect(findCutoffTie(st, 10)).toEqual([]);
  });
  it('[Q-03] com 0 bois o tempo não diferencia (0 bois/5s empata com 0 bois/60s e com SAT)', () => {
    expect(compareByScore({ cattleCount: 0, timeSeconds: 5 }, { cattleCount: 0, timeSeconds: 60 })).toBe(0);
    expect(compareByScore({ cattleCount: 0, timeSeconds: 5 }, { cattleCount: 0, timeSeconds: SAT_TIME_SECONDS })).toBe(0);
  });
  it('melhor passada mantém o flag SAT para exibição', () => {
    const best = buildBestQualifierScorePerDuo([q('1', 'a', 0, 0, { isSAT: true })], meta([['a', '1D']]));
    expect(best.get('a').isSAT).toBe(true);
  });
});

// ───────────────────────────── Finalistas ─────────────────────────────
describe('Seleção de finalistas e final (R8)', () => {
  const scores = new Map([
    ['a', { duoId: 'a', group: '1D', cattleCount: 10, timeSeconds: 20 }],
    ['b', { duoId: 'b', group: '1D', cattleCount: 9, timeSeconds: 20 }],
    ['c', { duoId: 'c', group: '1D', cattleCount: 8, timeSeconds: 20 }],
  ]);
  it('ordem da final é inversa à classificação (pior corre primeiro)', () => {
    expect(selectFinalists(scores, 3).finalsOrder1D).toEqual(['c', 'b', 'a']);
  });
  it('corte maior que nº de duplas não quebra', () => {
    expect(selectFinalists(scores, 50).finalists1D).toHaveLength(3);
  });
  it('corte 0, negativo, NaN e decimal são saneados', () => {
    expect(selectFinalists(scores, 0).finalists1D).toHaveLength(1);
    expect(selectFinalists(scores, -5).finalists1D).toHaveLength(1);
    expect(selectFinalists(scores, NaN).finalists1D).toHaveLength(3);
    expect(selectFinalists(scores, 2.9).finalists1D).toHaveLength(2);
  });
  it('mapa vazio → sem finalistas', () => {
    const r = selectFinalists(new Map(), 10);
    expect(r.finalists1D).toEqual([]);
    expect(r.finalists2D).toEqual([]);
  });
  it('aggregateFinals ignora passadas de duplas que não são finalistas/sem qualificatória', () => {
    const agg = aggregateFinals(scores, [f('1', 'zzz', '1D', 10, 10)]);
    expect(agg).toEqual([]);
  });
  it('mesma dupla com 2 passadas no mesmo bracket: vale a ÚLTIMA gravada (sobrescreve)', () => {
    const agg = aggregateFinals(scores, [f('1', 'a', '1D', 10, 20), f('2', 'a', '1D', 5, 50)]);
    expect(agg).toHaveLength(1);
    expect(agg[0].finalCattle).toBe(5);
  });
  it('dupla 2D corre as duas finais: uma linha por bracket', () => {
    const s = new Map([['x', { duoId: 'x', group: '2D', cattleCount: 9, timeSeconds: 20 }]]);
    const agg = aggregateFinals(s, [f('1', 'x', '1D', 8, 30), f('2', 'x', '2D', 9, 25)]);
    expect(agg.map((e) => e.bracket).sort()).toEqual(['1D', '2D']);
  });
  it('SAT na final é normalizado (0 bois, 120s)', () => {
    const agg = aggregateFinals(scores, [f('1', 'a', '1D', 10, 10, { isSAT: true })]);
    expect(agg[0]).toMatchObject({ finalCattle: 0, finalTimeSeconds: SAT_TIME_SECONDS });
  });
  it('time to beat: sem líder → null; com líder → alvo = líder', () => {
    expect(computeTimeToBeat(null)).toBeNull();
    expect(computeTimeToBeat({ scoreCattle: 9, scoreTimeSeconds: 31 })).toMatchObject({ cattleToBeat: 9, targetTimeSeconds: 31 });
  });

  it('[F-01] empate na final é detectável com findTieGroups sobre o agregado', () => {
    const agg = aggregateFinals(scores, [f('1', 'a', '1D', 8, 30), f('2', 'b', '1D', 8, 30), f('3', 'c', '1D', 9, 40)]);
    const rows = agg.map((e) => ({ duoId: e.duoId, cattleCount: e.finalCattle, timeSeconds: e.finalTimeSeconds }));
    expect(rows[0].duoId).toBe('c');
    expect(findTieGroups(rows)).toEqual([['a', 'b']]);
  });
  it('final: 0 bois empatam independentemente do tempo; SAT marcado', () => {
    const agg = aggregateFinals(scores, [f('1', 'a', '1D', 0, 10), f('2', 'b', '1D', 0, 5, { isSAT: true }), f('3', 'c', '1D', 1, 59)]);
    expect(agg[0].duoId).toBe('c');
    expect(agg.find((e) => e.duoId === 'b').finalIsSAT).toBe(true);
  });
  it('[F-02] competidor em duas duplas finalistas é detectado (findRiderConflicts)', () => {
    const duos = [
      { id: 'd1', riderOneId: 'ana', riderTwoId: 'bia' },
      { id: 'd2', riderOneId: 'ana', riderTwoId: 'cia' },
      { id: 'd3', riderOneId: 'dan', riderTwoId: 'eva' },
    ];
    const c = findRiderConflicts(['d1', 'd2', 'd3'], duos);
    expect(Array.from(c.keys())).toEqual(['ana']);
    expect(c.get('ana')).toEqual(['d1', 'd2']);
    expect(findRiderConflicts(['d1', 'd3'], duos).size).toBe(0);
  });
  it('[M-07] pendingFinalPasses lista finalistas sem passada em cada bracket (inclui legado sem bracket)', () => {
    const sel = {
      finalists1D: [{ duoId: 'a', group: '1D' }, { duoId: 'x', group: '2D' }],
      finalists2D: [{ duoId: 'x', group: '2D' }, { duoId: 'y', group: '2D' }],
    };
    const legacy = { id: 'l', duoId: 'y', stage: 'Final', cattleCount: 5, timeSeconds: 30 }; // sem bracket → 2D
    const r = pendingFinalPasses(sel, [f('1', 'x', '1D', 9, 30), legacy]);
    expect(r.pending1D).toEqual(['a']);
    expect(r.pending2D).toEqual(['x']);
  });
});

// ───────────────────────────── Categorias / duplas ─────────────────────────────
describe('Categorias e composição de dupla (R6)', () => {
  const cats = ['Aberta', '19', 'Light', 'Principiante'];
  it('Aberta+Aberta é o único par inválido', () => {
    for (const a of cats) for (const b of cats) {
      expect(canPair(a, b)).toBe(!(a === 'Aberta' && b === 'Aberta'));
    }
  });
  it('grupos: PP=1D, um Principiante=2D, demais 1D', () => {
    expect(computeDuoGroup('Principiante', 'Principiante')).toBe('1D');
    expect(computeDuoGroup('Aberta', 'Principiante')).toBe('2D');
    expect(computeDuoGroup('Light', 'Principiante')).toBe('2D');
    expect(computeDuoGroup('19', 'Light')).toBe('1D');
    expect(isDoublePrincipiante('Principiante', 'Principiante')).toBe(true);
  });
  it('duoKey independe da ordem', () => {
    expect(duoKeyFromRiders('b', 'a')).toBe(duoKeyFromRiders('a', 'b'));
  });
  it('normalizeCategory aceita aliases legados e lixo', () => {
    expect(normalizeCategory('Amador 19')).toBe('19');
    expect(normalizeCategory('amador/light')).toBe('Light');
    expect(normalizeCategory('Amador')).toBe('Principiante');
    expect(normalizeCategory(undefined)).toBe('Aberta');
    expect(normalizeCategory(19)).toBe('19');
    expect(normalizeCategory({})).toBe('Aberta');
  });

  it('[C-01] categoria não reconhecida é reportada (parseCategory → null) em vez de virar Aberta em silêncio', () => {
    expect(parseCategory('Priincipiante')).toBeNull();
    expect(parseCategory('Feminino')).toBeNull();
    expect(parseCategory('')).toBeNull();
    expect(normalizeCategory('Feminino')).toBe('Aberta'); // fallback legado preservado
  });
  it('[C-02] variações com sufixo/acentos são reconhecidas', () => {
    expect(parseCategory('Principiante 2D')).toBe('Principiante');
    expect(parseCategory('ABERTA 1D')).toBe('Aberta');
    expect(parseCategory('Amador Light')).toBe('Light');
    expect(parseCategory('Amador 19')).toBe('19');
    expect(parseCategory('Iniciante')).toBe('Principiante');
    expect(parseCategory('Open')).toBe('Aberta');
  });
});

// ───────────────────────────── Sorteio ─────────────────────────────
describe('Sorteio de duplas (R6, R7)', () => {
  const mk = (n, catFn = () => 'Light') => Array.from({ length: n }, (_, i) => comp(`c${i}`, catFn(i), `Comp ${i}`));
  const count = (duos) => {
    const m = new Map();
    duos.forEach((d) => { m.set(d.riderOneId, (m.get(d.riderOneId) ?? 0) + 1); m.set(d.riderTwoId, (m.get(d.riderTwoId) ?? 0) + 1); });
    return m;
  };

  for (const seed of [1, 2, 3, 42, 999, 12345]) {
    it(`seed ${seed}: 8 competidores × 3 passadas → todos 3 passadas, sem pares repetidos`, () => {
      const { duos } = generateUniqueDuos(mk(8), { rngSeed: seed, passesPerCompetitor: 3, method: 'auto' });
      expect(duos).toHaveLength(12);
      expect(new Set(duos.map((d) => d.id)).size).toBe(duos.length);
      count(duos).forEach((v) => expect(v).toBe(3));
      duos.forEach((d) => expect(d.riderOneId).not.toBe(d.riderTwoId));
    });
  }
  it('N ímpar × passadas ímpar → um competidor ganha passada extra + aviso', () => {
    const { duos, warnings } = generateUniqueDuos(mk(7), { rngSeed: 5, passesPerCompetitor: 3 });
    expect(duos).toHaveLength(11);
    expect(warnings.join(' ')).toMatch(/passada extra/);
  });
  it('N=2, 1 passada → 1 dupla', () => {
    expect(generateUniqueDuos(mk(2), { rngSeed: 1, passesPerCompetitor: 1 }).duos).toHaveLength(1);
  });
  it('passadas > N-1 → erro claro', () => {
    expect(() => generateUniqueDuos(mk(4), { passesPerCompetitor: 4 })).toThrow(/maior do que o permitido/);
  });
  it('menos de 2 competidores → erro', () => {
    expect(() => generateUniqueDuos(mk(1), { passesPerCompetitor: 1 })).toThrow();
  });
  it('nunca gera Aberta+Aberta', () => {
    const cs = mk(8, (i) => (i < 3 ? 'Aberta' : 'Light'));
    const { duos } = generateUniqueDuos(cs, { rngSeed: 7, passesPerCompetitor: 3 });
    const cat = Object.fromEntries(cs.map((c) => [c.id, c.category]));
    duos.forEach((d) => expect(cat[d.riderOneId] === 'Aberta' && cat[d.riderTwoId] === 'Aberta').toBe(false));
  });
  it('ids de dupla são únicos e usam a chave ordenada', () => {
    const { duos } = generateUniqueDuos(mk(6), { rngSeed: 3, passesPerCompetitor: 4 });
    duos.forEach((d) => expect(d.id).toBe(duoKeyFromRiders(d.riderOneId, d.riderTwoId)));
  });
  it('passNumber sequencial 1..N', () => {
    const { duos } = generateUniqueDuos(mk(6), { rngSeed: 3, passesPerCompetitor: 2 });
    expect(duos.map((d) => d.passNumber)).toEqual(duos.map((_, i) => i + 1));
  });
  it('mesma seed → mesmo resultado (reprodutível)', () => {
    const a = generateUniqueDuos(mk(8), { rngSeed: 77, passesPerCompetitor: 3 }).duos.map((d) => d.id);
    const b = generateUniqueDuos(mk(8), { rngSeed: 77, passesPerCompetitor: 3 }).duos.map((d) => d.id);
    expect(a).toEqual(b);
  });
  it('passadas = 0 → lista vazia (sem crash)', () => {
    expect(generateUniqueDuos(mk(4), { rngSeed: 1, passesPerCompetitor: 0 }).duos).toEqual([]);
  });

  it('[P-01] só Abertas → erro explicando a incompatibilidade Aberta+Aberta', () => {
    expect(() => generateUniqueDuos([comp('a', 'Aberta'), comp('b', 'Aberta')], { rngSeed: 1, passesPerCompetitor: 1 })).toThrow(/Aberta/);
  });
  it('[P-02] muitas Abertas: gera o máximo possível, sem Aberta+Aberta, e avisa quem ficou com menos passadas', () => {
    for (const [nA, nL, p] of [[5, 1, 2], [4, 2, 2], [6, 3, 3]]) {
      const cs = [...Array.from({ length: nA }, (_, i) => comp(`a${i}`, 'Aberta')), ...Array.from({ length: nL }, (_, i) => comp(`l${i}`, 'Light'))];
      const out = generateUniqueDuos(cs, { rngSeed: 1, passesPerCompetitor: p });
      expect(out.duos.length).toBeGreaterThan(0);
      out.duos.forEach((d) => expect(d.riderOneId.startsWith('a') && d.riderTwoId.startsWith('a')).toBe(false));
      expect(new Set(out.duos.map((d) => d.id)).size).toBe(out.duos.length);
      count(out.duos).forEach((v) => expect(v).toBeLessThanOrEqual(p));
      expect(out.warnings.join(' ')).toMatch(/menos passadas/);
    }
  });
  it('[P-03] id de competidor repetido → erro; nome repetido → aviso', () => {
    const dup = [comp('x', 'Light', 'Ana'), comp('x', 'Light', 'Ana'), comp('y', 'Light', 'Bia'), comp('z', 'Light', 'Cia')];
    expect(() => generateUniqueDuos(dup, { rngSeed: 1, passesPerCompetitor: 1 })).toThrow(/duplicado/);
    const sameName = [comp('1', 'Light', 'Ana'), comp('2', 'Light', 'ANA '), comp('3', 'Light', 'Bia'), comp('4', 'Light', 'Cia')];
    const out = generateUniqueDuos(sameName, { rngSeed: 1, passesPerCompetitor: 1 });
    expect(out.warnings.join(' ')).toMatch(/Nomes repetidos/);
  });
  it('[P-04] passadas fracionárias/NaN → erro imediato (antes travava em laço infinito)', () => {
    expect(() => generateUniqueDuos(mk(6), { rngSeed: 1, passesPerCompetitor: 1.5 })).toThrow(/inteiro/);
    expect(() => generateUniqueDuos(mk(6), { rngSeed: 1, passesPerCompetitor: NaN })).toThrow(/inteiro/);
  });
  it('[P-04] sanitizeNumRounds (campo do Dashboard) sempre devolve inteiro 1..50', () => {
    expect(sanitizeNumRounds('1.5')).toBe(1);
    expect(sanitizeNumRounds('3.9')).toBe(3);
    expect(sanitizeNumRounds('')).toBe(1);
    expect(sanitizeNumRounds('abc')).toBe(1);
    expect(sanitizeNumRounds('999')).toBe(50);
    expect(sanitizeNumRounds('-2')).toBe(1);
  });
});

// ───────────────────────────── Util ─────────────────────────────
describe('Utilitários', () => {
  it('normalizeName remove acentos/pontuação/espaços', () => {
    expect(normalizeName('  José   D\'Ávila-Júnior ')).toBe('jose davilajunior');
  });
  it('nameSimilarity 1 para iguais e <1 para diferentes', () => {
    expect(nameSimilarity('João', 'joao')).toBe(1);
    expect(nameSimilarity('Joao', 'Maria')).toBeLessThan(0.5);
    expect(nameSimilarity('', '')).toBe(1);
  });
  it('formatTime', () => {
    expect(formatTime(12.3456)).toBe('12.35s');
    expect(formatTime(120, true)).toBe('SAT');
  });

  it('[U-01] normalizeName preserva letras não latinas', () => {
    expect(normalizeName('李雷')).toBe('李雷');
    expect(normalizeName('Ñandú')).toBe('nandu');
  });
  it('[U-02] limite de tempo por prova: padrão 60 s, legado 90 s, faixa saneada, nunca acima do SAT', () => {
    expect(DEFAULT_MAX_PASS_TIME_SECONDS).toBe(60);
    expect(resolveMaxPassTime({})).toBe(90);
    expect(resolveMaxPassTime(null)).toBe(90);
    expect(resolveMaxPassTime({ maxPassTimeSeconds: 60 })).toBe(60);
    expect(resolveMaxPassTime({ maxPassTimeSeconds: 999 })).toBe(MAX_PASS_TIME_LIMIT);
    expect(resolveMaxPassTime({ maxPassTimeSeconds: 1 })).toBe(10);
    expect(resolveMaxPassTime({ maxPassTimeSeconds: '60' })).toBe(90);
    expect(MAX_PASS_TIME_LIMIT).toBeLessThanOrEqual(SAT_TIME_SECONDS);
  });
  it('[B-02] parsePassTime: arredonda a centésimos, aceita vírgula, respeita o limite', () => {
    expect(parsePassTime('30.004', 60)).toBe(30);
    expect(parsePassTime('30,456', 60)).toBe(30.46);
    expect(parsePassTime('60', 60)).toBe(60);
    expect(parsePassTime('60.01', 60)).toBeNull();
    expect(parsePassTime('0', 60)).toBeNull();
    expect(parsePassTime('0.001', 60)).toBeNull();
    expect(parsePassTime('', 60)).toBeNull();
    expect(parsePassTime('abc', 60)).toBeNull();
    expect(parsePassTime('-5', 60)).toBeNull();
    expect(roundPassTime(12.345)).toBe(12.35);
  });
  it('[B-04] newId funciona sem crypto.randomUUID (HTTP em rede local)', () => {
    const orig = global.crypto;
    try {
      Object.defineProperty(global, 'crypto', { value: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i * 7; return a; } }, configurable: true });
      expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      Object.defineProperty(global, 'crypto', { value: undefined, configurable: true });
      const a = newId();
      expect(a).toMatch(/^[0-9a-f-]{36}$/);
      expect(newId()).not.toBe(a);
    } finally {
      Object.defineProperty(global, 'crypto', { value: orig, configurable: true });
    }
  });
});

// ───────────────────────────── Importação de duplas ─────────────────────────────
describe('[A-05] Importação de duplas (Excel/PDF)', () => {
  const existing = [
    comp('ana', 'Aberta', 'Ana Souza'),
    comp('bia', 'Principiante', 'Bia Lima'),
    comp('cid', 'Light', 'Cid Reis'),
  ];
  it('parseDuoGroup aceita variações e rejeita lixo', () => {
    expect(parseDuoGroup('1d')).toBe('1D');
    expect(parseDuoGroup(' D2 ')).toBe('2D');
    expect(parseDuoGroup('Dupla 2D')).toBe('2D');
    expect(parseDuoGroup(1)).toBe('1D');
    expect(parseDuoGroup('3D')).toBeNull();
    expect(parseDuoGroup('')).toBeNull();
    expect(parseDuoGroup(undefined)).toBeNull();
  });
  it('casa competidores por nome normalizado, deriva o grupo das categorias e usa id estável', () => {
    const out = buildImportedDuos([{ name1: 'ana souza', name2: 'BIA LIMA', group: '1D', passNumber: 4 }], existing);
    expect(out.newCompetitors).toEqual([]);
    expect(out.duos[0]).toMatchObject({ id: duoKeyFromRiders('ana', 'bia'), group: '2D', passNumber: 4, doublePrincipiante: false });
    expect(out.warnings.join(' ')).toMatch(/pelas categorias é 2D/);
  });
  it('par repetido, mesma pessoa dos dois lados e nome faltando são ignorados com aviso (sem derrubar o resto)', () => {
    const out = buildImportedDuos([
      { name1: 'Ana Souza', name2: 'Cid Reis', group: '1D' },
      { name1: 'Cid Reis', name2: 'Ana Souza', group: '1D' },
      { name1: 'Ana Souza', name2: 'ana souza', group: '1D' },
      { name1: 'Ana Souza', name2: '', group: '1D' },
    ], existing);
    expect(out.duos).toHaveLength(1);
    expect(out.warnings).toHaveLength(3);
  });
  it('cria competidores novos uma única vez e respeita o grupo do arquivo (2D → um Principiante)', () => {
    const out = buildImportedDuos([
      { name1: 'Zé', name2: 'Lia', group: '2D' },
      { name1: 'Zé', name2: 'Cid Reis', group: null },
    ], existing);
    expect(out.newCompetitors.map((c) => c.name)).toEqual(['Zé', 'Lia']);
    expect(out.duos[0].group).toBe('2D');
    expect(computeDuoGroup(out.newCompetitors[0].category, out.newCompetitors[1].category)).toBe('2D');
    expect(out.duos[1].group).toBe('1D');
    expect(out.warnings.join(' ')).toMatch(/não reconhecida/);
    expect(out.duos.every((d) => d.group === '1D' || d.group === '2D')).toBe(true);
  });
  it('passNumber padrão segue a ordem do arquivo', () => {
    const out = buildImportedDuos([
      { name1: 'Ana Souza', name2: 'Cid Reis', group: '1D' },
      { name1: 'Bia Lima', name2: 'Cid Reis', group: '2D' },
    ], existing);
    expect(out.duos.map((d) => d.passNumber)).toEqual([1, 2]);
  });
});

// ───────────────────── Final: média qualificatória + final (toggle) ─────────────────────
describe('Final com "contar classificatória para média final"', () => {
  const best = new Map([
    ['a', { duoId: 'a', group: '1D', cattleCount: 10, timeSeconds: 20 }],
    ['b', { duoId: 'b', group: '1D', cattleCount: 6, timeSeconds: 50 }],
    ['s', { duoId: 's', group: '1D', cattleCount: 0, timeSeconds: SAT_TIME_SECONDS, isSAT: true }],
  ]);
  const finals = [f('1', 'a', '1D', 7, 30), f('2', 'b', '1D', 9, 25), f('3', 's', '1D', 10, 40)];

  it('desligado (padrão): final zerada — vale só a passada da final', () => {
    const agg = aggregateFinals(best, finals);
    expect(agg.map((e) => e.duoId)).toEqual(['s', 'b', 'a']);
    expect(agg[0]).toMatchObject({ scoreCattle: 10, scoreTimeSeconds: 40, qualCattle: 0, qualIsSAT: true });
  });

  it('ligado: classifica pela média qualif + final; SAT conta como tempo máximo da prova', () => {
    const agg = aggregateFinals(best, finals, { includeQualifier: true, satTimeSeconds: 60 });
    // a: (10+7)/2=8.5 bois, (20+30)/2=25s · b: 7.5 bois, 37.5s · s: 5 bois, (60+40)/2=50s
    expect(agg.map((e) => e.duoId)).toEqual(['a', 'b', 's']);
    expect(agg[0]).toMatchObject({ scoreCattle: 8.5, scoreTimeSeconds: 25, finalCattle: 7 });
    expect(agg[2]).toMatchObject({ scoreCattle: 5, scoreTimeSeconds: 50 });
  });

  it('ligado: SAT na final também usa o tempo máximo na média', () => {
    const agg = aggregateFinals(best, [f('1', 'a', '1D', 0, 0, { isSAT: true })], { includeQualifier: true, satTimeSeconds: 90 });
    expect(agg[0]).toMatchObject({ scoreCattle: 5, scoreTimeSeconds: 55, finalIsSAT: true });
  });

  it('finalScoringOptions lê a prova (ausente = final zerada)', () => {
    expect(finalScoringOptions(null, 60)).toEqual({ includeQualifier: false, satTimeSeconds: 60 });
    expect(finalScoringOptions({ finalIncludesQualifier: true }, 90)).toEqual({ includeQualifier: true, satTimeSeconds: 90 });
  });

  it('tempo a bater no modo média desconta a qualificatória da própria dupla', () => {
    // Líder com média 8.5b / 25s. Dupla com qualif 9b / 22s precisa na final: 2×8.5−9 = 8 bois em < 2×25−22 = 28s.
    const t = computeTimeToBeat({ scoreCattle: 8.5, scoreTimeSeconds: 25 }, { cattleCount: 9, timeSeconds: 22 });
    expect(t).toMatchObject({ average: true, cattleToBeat: 8, targetTimeSeconds: 28, alreadyAhead: false, unreachable: false });
    // Qualif fraca: precisaria de 2×8.5−5 = 12 bois → inalcançável.
    expect(computeTimeToBeat({ scoreCattle: 8.5, scoreTimeSeconds: 25 }, { cattleCount: 5, timeSeconds: 30 }).unreachable).toBe(true);
    // Qualif muito boa: já lidera com qualquer final.
    expect(computeTimeToBeat({ scoreCattle: 4, scoreTimeSeconds: 40 }, { cattleCount: 10, timeSeconds: 20 }).alreadyAhead).toBe(true);
    // Empatar os bois exigiria tempo ≤ 0 → precisa de mais bois.
    expect(computeTimeToBeat({ scoreCattle: 8, scoreTimeSeconds: 15 }, { cattleCount: 8, timeSeconds: 40 }).targetTimeSeconds).toBeLessThanOrEqual(0);
  });
});

/**
 * Bateria de QA — regras de Ranch Sorting (ver docs/regras-ranch-sorting-brasil.md).
 *
 * Testes normais = comportamento correto verificado.
 * `knownBug(id, nome, fn)` = defeito CONFIRMADO: `fn` descreve o comportamento
 * esperado e hoje FALHA. O teste passa enquanto o bug existir e fica vermelho
 * quando alguém corrigir — aí basta trocar por `it(...)`.
 */
import { normalizeSAT, SAT_TIME_SECONDS } from 'core/models/PassResult';
import { compareByScore, buildBestQualifierScorePerDuo, standingsFromScores } from 'core/logic/scoring';
import { selectFinalists, aggregateFinals, computeTimeToBeat } from 'core/logic/finals';
import { generateUniqueDuos } from 'core/logic/pairing';
import { canPair, computeDuoGroup, isDoublePrincipiante, duoKeyFromRiders } from 'core/models/Duo';
import { normalizeCategory } from 'core/models/Competidor';
import { MAX_PASS_TIME_SECONDS } from 'core/constants';
import { normalizeName, nameSimilarity } from 'utils/nameNormalization';
import { formatTime } from 'utils/formatTime';

function knownBug(id, name, fn) {
  it(`[BUG ${id}] ${name}`, () => {
    let passed = true;
    try {
      fn();
    } catch (e) {
      passed = false;
    }
    if (passed) throw new Error(`Bug ${id} parece corrigido — converta para it(...)`);
  });
}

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
  it('SAT fica abaixo de passada com 0 bois e tempo válido? (0 bois + tempo menor ranqueia ACIMA do SAT)', () => {
    const sat = { cattleCount: 0, timeSeconds: SAT_TIME_SECONDS };
    const zero = { cattleCount: 0, timeSeconds: 30 };
    expect(compareByScore(zero, sat)).toBeLessThan(0); // comportamento atual aceitável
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

  knownBug('Q-01', 'empate total (bois e tempo iguais) não tem desempate determinístico/explícito', () => {
    // Esperado: regra de desempate (ex.: run-off ou critério definido). Hoje compareByScore retorna 0.
    expect(compareByScore({ duoId: 'a', cattleCount: 8, timeSeconds: 30.1 }, { duoId: 'b', cattleCount: 8, timeSeconds: 30.1 })).not.toBe(0);
  });
  knownBug('Q-02', 'corte do top X em empate na fronteira é arbitrário (depende da ordem de inserção)', () => {
    const a = new Map([['a', { duoId: 'a', group: '1D', cattleCount: 8, timeSeconds: 30 }], ['b', { duoId: 'b', group: '1D', cattleCount: 8, timeSeconds: 30 }]]);
    const b = new Map([['b', { duoId: 'b', group: '1D', cattleCount: 8, timeSeconds: 30 }], ['a', { duoId: 'a', group: '1D', cattleCount: 8, timeSeconds: 30 }]]);
    expect(selectFinalists(a, 1).finalists1D[0].duoId).toBe(selectFinalists(b, 1).finalists1D[0].duoId);
  });
  knownBug('Q-03', '0 bois com tempo curto ranqueia acima de 0 bois SAT/maior tempo — tempo não deveria valer com 0 bois', () => {
    // Regra prática: 0 bois = "sem pontuação"; todos empatam. Hoje 0 bois/5s > 0 bois/60s.
    expect(compareByScore({ cattleCount: 0, timeSeconds: 5 }, { cattleCount: 0, timeSeconds: 60 })).toBe(0);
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
    expect(computeTimeToBeat({ finalCattle: 9, finalTimeSeconds: 31 })).toMatchObject({ cattleToBeat: 9, targetTimeSeconds: 31 });
  });

  knownBug('F-01', 'aggregateFinals não aplica desempate: empate total na final mantém ordem de inserção', () => {
    const agg1 = aggregateFinals(scores, [f('1', 'a', '1D', 8, 30), f('2', 'b', '1D', 8, 30)]);
    const agg2 = aggregateFinals(scores, [f('2', 'b', '1D', 8, 30), f('1', 'a', '1D', 8, 30)]);
    expect(agg1.map((e) => e.duoId)).toEqual(agg2.map((e) => e.duoId));
  });
  knownBug('F-02', 'mesmo competidor em duas duplas finalistas não é detectado (conflito de cavalo/descanso)', () => {
    // duplas "a_b" e "a_c" têm o competidor a. Nenhuma API sinaliza isso.
    const s = new Map([
      ['a_b', { duoId: 'a_b', group: '1D', cattleCount: 10, timeSeconds: 20 }],
      ['a_c', { duoId: 'a_c', group: '1D', cattleCount: 9, timeSeconds: 20 }],
    ]);
    const { finalists1D } = selectFinalists(s, 2);
    const riders = finalists1D.flatMap((d) => d.duoId.split('_'));
    expect(new Set(riders).size).toBe(riders.length); // esperado: sem repetição (ou aviso)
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

  knownBug('C-01', 'categoria desconhecida vira "Aberta" silenciosamente (ex.: "3D", "Feminino", typo)', () => {
    // Um typo em planilha transforma o competidor em Aberta e pode bloquear pareamentos (Aberta+Aberta).
    expect(normalizeCategory('Priincipiante')).not.toBe('Aberta');
  });
  knownBug('C-02', 'categoria "Aberta" com sufixo/acentos ("Aberta " / "ABERTA 1D") — OK, mas "Principiante 2D" vira Aberta', () => {
    expect(normalizeCategory('Principiante 2D')).toBe('Principiante');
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

  knownBug('P-01', 'Aberta+Aberta isolado (2 competidores Aberta) → mensagem de erro enganosa ("reduza as passadas")', () => {
    let msg = '';
    try { generateUniqueDuos([comp('a', 'Aberta'), comp('b', 'Aberta')], { rngSeed: 1, passesPerCompetitor: 1 }); } catch (e) { msg = e.message; }
    expect(msg).toMatch(/Aberta/); // esperado: mencionar a incompatibilidade de categoria
  });
  knownBug('P-02', 'muitas Abertas: sorteio falha por completo em vez de gerar o máximo possível + aviso', () => {
    // 5 Abertas + 1 Light, 2 passadas: cada Aberta só pode parear com a Light (que tem no máx 2).
    const cs = [...Array.from({ length: 5 }, (_, i) => comp(`a${i}`, 'Aberta')), comp('l', 'Light')];
    const out = generateUniqueDuos(cs, { rngSeed: 1, passesPerCompetitor: 2 });
    expect(out.duos.length).toBeGreaterThan(0);
  });
  knownBug('P-03', 'competidores com nomes iguais/ids duplicados não são detectados no sorteio', () => {
    const dup = [comp('x', 'Light', 'Ana'), comp('x', 'Light', 'Ana'), comp('y', 'Light', 'Bia'), comp('z', 'Light', 'Cia')];
    expect(() => generateUniqueDuos(dup, { rngSeed: 1, passesPerCompetitor: 1 })).toThrow();
  });
  knownBug('P-04', 'passadas fracionárias (ex.: 1.5) travam o sorteio em laço infinito — falta Number.isInteger (Dashboard também não trunca numRounds)', () => {
    // Executar generateUniqueDuos(..., {passesPerCompetitor: 1.5}) trava o processo (verificado manualmente),
    // por isso a checagem aqui é estática.
    const fs = require('fs');
    const src = fs.readFileSync('src/core/logic/pairing.ts', 'utf8');
    expect(src).toMatch(/Number\.isInteger/);
  });
  knownBug('P-05', 'passadas diferentes por competidor (regra "passa extra") não suportado, erro genérico', () => {
    const cs = mk(6).map((c, i) => ({ ...c, passes: i === 0 ? 3 : 2 }));
    expect(() => generateUniqueDuos(cs, { rngSeed: 1 })).not.toThrow();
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

  knownBug('U-01', 'normalizeName apaga nomes só com caracteres não-latinos (vira vazio → todos "iguais")', () => {
    expect(normalizeName('李雷')).not.toBe('');
  });
  knownBug('U-02', 'limite de tempo (90s) diverge do SAT (120s) e não é configurável por prova (padrão BR = 60s)', () => {
    expect(MAX_PASS_TIME_SECONDS).toBeLessThan(SAT_TIME_SECONDS);
    expect(MAX_PASS_TIME_SECONDS).toBe(60);
  });
});

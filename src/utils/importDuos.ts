import { Competitor, RiderCategory } from 'core/models/Competidor';
import { Duo, DuoGroup, computeDuoGroup, duoKeyFromRiders, isDoublePrincipiante } from 'core/models/Duo';
import { normalizeName } from 'utils/nameNormalization';
import { newId } from 'utils/uuid';

export interface RawImportedPair {
  passNumber?: number;
  name1: string;
  name2: string;
  /** Grupo informado no arquivo (já normalizado), ou null se ausente/inválido. */
  group: DuoGroup | null;
}

export interface BuiltImportedDuos {
  duos: Duo[];
  newCompetitors: Competitor[];
  warnings: string[];
}

/** Converte "1D", "1d", "D1", "Dupla 1D", "2 D" etc. em DuoGroup. */
export function parseDuoGroup(raw: unknown): DuoGroup | null {
  const v = String(raw ?? '').toUpperCase().trim();
  const m = v.match(/(?:^|[^0-9])([12])\s*D\b/) ?? v.match(/\bD\s*([12])\b/) ?? v.match(/^([12])$/);
  if (!m) return null;
  return m[1] === '1' ? '1D' : '2D';
}

/**
 * Monta as duplas importadas (Excel/PDF) de forma consistente com o sorteio:
 * - id da dupla = chave ordenada dos competidores (o mesmo par não duplica);
 * - competidores existentes são casados por nome normalizado (acentos/caixa);
 * - quando os dois competidores já existem, o grupo é derivado das categorias
 *   (e avisa se divergir do arquivo); senão vale o grupo do arquivo;
 * - linhas inválidas (nome faltando, mesma pessoa dos dois lados, par repetido)
 *   são ignoradas com aviso, em vez de derrubar a importação inteira.
 */
export function buildImportedDuos(
  pairs: RawImportedPair[],
  competitors: Competitor[],
  defaultGroup: DuoGroup = '1D'
): BuiltImportedDuos {
  const newCompetitors: Competitor[] = [];
  const warnings: string[] = [];
  const duos: Duo[] = [];
  const seen = new Set<string>();

  const findByName = (name: string) => {
    const key = normalizeName(name);
    return (
      competitors.find((c) => normalizeName(c.name) === key) ??
      newCompetitors.find((c) => normalizeName(c.name) === key)
    );
  };

  function findOrCreate(name: string, fallback: RiderCategory): { c: Competitor; isNew: boolean } {
    const existing = findByName(name);
    if (existing) return { c: existing, isNew: false };
    const created: Competitor = { id: newId(), name, category: fallback, passes: 0 };
    newCompetitors.push(created);
    return { c: created, isNew: true };
  }

  pairs.forEach((pair, idx) => {
    const line = pair.passNumber ?? idx + 1;
    const n1 = (pair.name1 ?? '').trim();
    const n2 = (pair.name2 ?? '').trim();
    if (!n1 || !n2) {
      warnings.push(`Linha ${line}: dupla sem os dois nomes — ignorada.`);
      return;
    }
    if (normalizeName(n1) === normalizeName(n2)) {
      warnings.push(`Linha ${line}: "${n1}" aparece dos dois lados — ignorada.`);
      return;
    }
    const fileGroup = pair.group;
    if (!fileGroup) {
      warnings.push(`Linha ${line}: categoria da dupla não reconhecida — usando ${defaultGroup}.`);
    }
    const g = fileGroup ?? defaultGroup;
    // Competidor novo: categoria provisória coerente com o grupo do arquivo
    // (2D = exatamente um Principiante). O organizador pode corrigir depois.
    const one = findOrCreate(n1, 'Light');
    const two = findOrCreate(n2, g === '2D' ? 'Principiante' : 'Light');

    const id = duoKeyFromRiders(one.c.id, two.c.id);
    if (seen.has(id)) {
      warnings.push(`Linha ${line}: dupla ${n1} & ${n2} repetida — ignorada.`);
      return;
    }
    seen.add(id);

    let group = g;
    if (!one.isNew && !two.isNew) {
      const derived = computeDuoGroup(one.c.category, two.c.category);
      if (fileGroup && derived !== fileGroup) {
        warnings.push(
          `Linha ${line}: ${n1} & ${n2} está como ${fileGroup} no arquivo, mas pelas categorias é ${derived} — usando ${derived}.`
        );
      }
      group = derived;
    }

    duos.push({
      id,
      riderOneId: one.c.id,
      riderTwoId: two.c.id,
      label: `${one.c.name} & ${two.c.name}`,
      group,
      doublePrincipiante: isDoublePrincipiante(one.c.category, two.c.category),
      passNumber: pair.passNumber ?? idx + 1,
    });
  });

  return { duos, newCompetitors, warnings };
}

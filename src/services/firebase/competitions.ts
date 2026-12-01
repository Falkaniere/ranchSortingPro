import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  getDoc,
  getDocFromServer,
  query,
  where,
  documentId,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { Competitor, normalizeCategory } from '../../core/models/Competidor';
import { Duo } from '../../core/models/Duo';
import { PassResult } from '../../core/models/PassResult';
import { DEFAULT_FINALS_CUTOFF, DEFAULT_MAX_PASS_TIME_SECONDS } from '../../core/constants';
import { timestampToISO } from './firestoreHelpers';

import type { CompetitionStatus } from '../../core/models/CompetitionStatus';
export type { CompetitionStatus };

export interface Competition {
  id: string;
  ownerId: string;
  name: string;
  location?: string;
  eventDate?: string;
  createdAt: string;
  updatedAt: string;
  status: CompetitionStatus;
  numRounds: number;
  /** Quantas duplas (top X) se classificam para a final. Padrão: 10. */
  finalsCutoff: number;
  /**
   * Tempo máximo por passada (segundos), conforme o regulamento da prova.
   * Ausente em provas antigas → 90 s (ver resolveMaxPassTime).
   */
  maxPassTimeSeconds?: number;
  /**
   * Classificação da final: false/ausente = final zerada (vale só a passada da
   * final); true = média entre a melhor passada da qualificatória e a da final.
   */
  finalIncludesQualifier?: boolean;
  /** Valor da inscrição em reais (BRL). Opcional. */
  entryFee?: number;
  /** Chave PIX para pagamento da inscrição. Opcional. */
  pixKey?: string;
  competitors: Competitor[];
  duos: Duo[];
  qualifierResults: PassResult[];
  finalResults: PassResult[];
}

type CompetitionPayload = Omit<Competition, 'id' | 'createdAt' | 'updatedAt'>;

// Migrates legacy duo IDs that used '🤝' as separator to '_'
function normalizeDuoIds(competition: Competition): Competition {
  const remap = new Map<string, string>();
  const duos = (competition.duos ?? []).map((d) => {
    if (!d.id.includes('🤝')) return d;
    const newId = d.id.replace(/🤝/g, '_');
    remap.set(d.id, newId);
    return { ...d, id: newId };
  });
  const fix = (id: string) => remap.get(id) ?? id;
  const qualifierResults = (competition.qualifierResults ?? []).map((r) =>
    remap.has(r.duoId) ? { ...r, duoId: fix(r.duoId) } : r
  );
  const finalResults = (competition.finalResults ?? []).map((r) =>
    remap.has(r.duoId) ? { ...r, duoId: fix(r.duoId) } : r
  );
  return { ...competition, duos, qualifierResults, finalResults };
}

function toCompetition(id: string, data: any): Competition {
  const raw: Competition = {
    id,
    ownerId: data.ownerId,
    name: data.name,
    location: data.location ?? '',
    eventDate: data.eventDate ?? '',
    createdAt: timestampToISO(data.createdAt),
    updatedAt: timestampToISO(data.updatedAt),
    status: data.status ?? 'draft',
    numRounds: data.numRounds ?? 1,
    finalsCutoff: data.finalsCutoff ?? DEFAULT_FINALS_CUTOFF,
    maxPassTimeSeconds:
      typeof data.maxPassTimeSeconds === 'number' && isFinite(data.maxPassTimeSeconds)
        ? data.maxPassTimeSeconds
        : undefined,
    finalIncludesQualifier: data.finalIncludesQualifier === true,
    // Coerção defensiva: docs antigos/malformados podem ter tipos inesperados.
    // Consumidores (ex.: entryFee.toLocaleString) sempre recebem number|undefined
    // e string|undefined.
    entryFee: typeof data.entryFee === 'number' && isFinite(data.entryFee) ? data.entryFee : undefined,
    pixKey: typeof data.pixKey === 'string' && data.pixKey.trim() ? data.pixKey : undefined,
    competitors: (data.competitors ?? []).map((c: any) => ({
      ...c,
      category: normalizeCategory(c.category ?? 'Aberta'),
    })),
    duos: data.duos ?? [],
    qualifierResults: data.qualifierResults ?? [],
    finalResults: data.finalResults ?? [],
  };
  return normalizeDuoIds(raw);
}

export async function createCompetition(
  ownerId: string,
  name: string,
  location?: string,
  eventDate?: string,
  numRounds = 1,
  finalsCutoff = DEFAULT_FINALS_CUTOFF,
  entryFee = 0,
  pixKey = '',
  maxPassTimeSeconds = DEFAULT_MAX_PASS_TIME_SECONDS
): Promise<Competition> {
  const payload = {
    ownerId,
    name,
    location: location ?? '',
    eventDate: eventDate ?? '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    status: 'draft' as CompetitionStatus,
    numRounds,
    finalsCutoff,
    maxPassTimeSeconds,
    entryFee,
    pixKey,
    competitors: [],
    duos: [],
    qualifierResults: [],
    finalResults: [],
  };
  const ref = await addDoc(collection(db, 'competitions'), payload);
  return toCompetition(ref.id, { ...payload, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}

/**
 * Atualiza a prova. Com o cache persistente do Firestore, a escrita vale no
 * aparelho assim que `updateDoc` é CHAMADO (inclusive offline); a Promise só
 * resolve quando o servidor confirmar. Não coloque nenhum `await` antes do
 * `updateDoc` — o salvamento local-first (useLocalFirstSave) depende disso.
 */
export async function updateCompetition(
  id: string,
  partial: Partial<CompetitionPayload>
): Promise<void> {
  await updateDoc(doc(db, 'competitions', id), {
    ...partial,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCompetition(id: string): Promise<void> {
  await deleteDoc(doc(db, 'competitions', id));
}

export async function listCompetitions(ownerId: string): Promise<Competition[]> {
  // Single-field where clause avoids composite index requirement; sort client-side.
  const q = query(
    collection(db, 'competitions'),
    where('ownerId', '==', ownerId)
  );
  const snap = await getDocs(q);
  const results = snap.docs.map((d) => toCompetition(d.id, d.data()));
  return results.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

/**
 * Lista as provas abertas para inscrição (status 'draft'), de qualquer organizador.
 * As regras do Firestore permitem leitura por qualquer usuário autenticado.
 */
export async function listOpenCompetitions(): Promise<Competition[]> {
  const q = query(
    collection(db, 'competitions'),
    where('status', '==', 'draft')
  );
  const snap = await getDocs(q);
  const results = snap.docs.map((d) => toCompetition(d.id, d.data()));
  return results.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function getCompetition(id: string): Promise<Competition | null> {
  const snap = await getDoc(doc(db, 'competitions', id));
  if (!snap.exists()) return null;
  return toCompetition(snap.id, snap.data());
}

/** Busca várias provas por id em lote (chunks de 10, limite do operador `in`). */
export async function getCompetitionsByIds(ids: string[]): Promise<Competition[]> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return [];
  const results: Competition[] = [];
  for (let i = 0; i < unique.length; i += 10) {
    const chunk = unique.slice(i, i + 10);
    const q = query(collection(db, 'competitions'), where(documentId(), 'in', chunk));
    const snap = await getDocs(q);
    snap.docs.forEach((d) => results.push(toCompetition(d.id, d.data())));
  }
  return results;
}

/** Always fetches directly from Firestore server, bypassing local cache. */
export async function getCompetitionFromServer(id: string): Promise<Competition | null> {
  const snap = await getDocFromServer(doc(db, 'competitions', id));
  if (!snap.exists()) return null;
  return toCompetition(snap.id, snap.data());
}

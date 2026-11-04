import * as XLSX from 'xlsx';
import { Duo } from 'core/models/Duo';
import { Competitor, RiderCategory, parseCategory } from 'core/index';
import { normalizeName } from 'utils/nameNormalization';
import { buildImportedDuos, parseDuoGroup, RawImportedPair } from 'utils/importDuos';

export interface ImportedCompetitorRow {
  name: string;
  category: RiderCategory;
  /** Categoria da planilha não reconhecida — foi assumida 'Aberta'; revisar. */
  unknownCategory?: string;
}

export function importCompetitorsFromExcel(file: File): Promise<ImportedCompetitorRow[]> {
  return new Promise(async (resolve, reject) => {
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows: any[] = XLSX.utils.sheet_to_json(sheet);

      const parsed: ImportedCompetitorRow[] = [];
      for (const row of rows) {
        // Accept column names in pt-BR or English, case-insensitive
        const keys = Object.keys(row).reduce<Record<string, string>>((acc, k) => {
          acc[k.toLowerCase().trim()] = k;
          return acc;
        }, {});

        const nameKey = keys['nome'] ?? keys['name'] ?? keys['competidor'] ?? keys['atleta'];
        const catKey = keys['categoria'] ?? keys['category'] ?? keys['cat'];

        const name = nameKey ? String(row[nameKey] ?? '').trim() : '';
        const catRaw = catKey ? String(row[catKey] ?? '') : '';

        if (!name) continue;
        const cat = parseCategory(catRaw);
        parsed.push(
          cat
            ? { name, category: cat }
            : { name, category: 'Aberta', unknownCategory: catRaw.trim() || '(vazia)' }
        );
      }

      // Deduplicate by normalized name (caixa/acentos), keeping first occurrence
      const seen = new Set<string>();
      const deduped = parsed.filter((r) => {
        const key = normalizeName(r.name);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      resolve(deduped);
    } catch (err) {
      reject(err);
    }
  });
}

export interface ImportedDuosResult {
  duos: Duo[];
  warnings: string[];
}

/**
 * Lê a planilha de duplas (colunas "Dupla" = "Nome 1 & Nome 2", "Categoria" =
 * 1D/2D e, opcional, "Nº Passada"). Ver `buildImportedDuos` para as regras.
 */
export async function importDuosFromExcel(
  file: File,
  competitors: Competitor[],
  setCompetitors: React.Dispatch<React.SetStateAction<Competitor[]>>
): Promise<ImportedDuosResult> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows: any[] = XLSX.utils.sheet_to_json(sheet);

  const pairs: RawImportedPair[] = rows.map((row) => {
    const keys = Object.keys(row).reduce<Record<string, string>>((acc, k) => {
      acc[k.toLowerCase().trim()] = k;
      return acc;
    }, {});
    const get = (...names: string[]) => {
      for (const n of names) if (keys[n] != null) return row[keys[n]];
      return undefined;
    };
    const raw = String(get('dupla', 'duo') ?? '');
    // Aceita " & " (novo), "🤝" (legado) e " e " / "/" como separadores.
    const parts = raw.includes('&')
      ? raw.split('&')
      : raw.includes('🤝')
        ? raw.split('🤝')
        : raw.split(/\s+e\s+|\//i);
    const pass = Number(get('nº passada', 'n passada', 'passada', 'nº', '#'));
    return {
      name1: (parts[0] ?? '').trim(),
      name2: (parts[1] ?? '').trim(),
      group: parseDuoGroup(get('categoria', 'grupo', 'category')),
      passNumber: Number.isInteger(pass) && pass > 0 ? pass : undefined,
    };
  });

  const { duos, newCompetitors, warnings } = buildImportedDuos(pairs, competitors);
  if (newCompetitors.length > 0) {
    setCompetitors((prev) => [...prev, ...newCompetitors]);
  }
  return { duos, warnings };
}

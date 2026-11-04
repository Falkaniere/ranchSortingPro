export type RiderCategory = 'Aberta' | '19' | 'Light' | 'Principiante';

/**
 * Interpreta um valor de categoria. Retorna `null` quando não reconhece o valor
 * (ex.: typo, "3D", "Feminino") — quem importa planilha deve avisar o usuário
 * em vez de assumir uma categoria.
 *
 * Aceita aliases legados e variações com sufixos ("Principiante 2D",
 * "Amador/Light", "Amador 19", "Aberta 1D").
 */
export function parseCategory(cat: unknown): RiderCategory | null {
  const v = String(cat ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  if (!v) return null;
  if (v === '19' || v.includes('amador19') || v.includes('amateur19')) return '19';
  if (v.includes('light')) return 'Light';
  if (v.includes('principiante') || v.includes('iniciante') || v.includes('beginner')) return 'Principiante';
  // Bare "Amador" (old 2-category model) always meant the 2D group, same as "2D".
  if (v === '2d' || v === 'amador' || v === 'amador2d') return 'Principiante';
  if (v.includes('aberta') || v.includes('aberto') || v === 'open' || v === '1d') return 'Aberta';
  return null;
}

// Migrates legacy category values (2-category model, or raw imports) to the current 4-category model.
// Valores não reconhecidos caem em 'Aberta' (compatibilidade com docs antigos); para
// entrada do usuário prefira `parseCategory` e trate o `null`.
export function normalizeCategory(cat: unknown): RiderCategory {
  return parseCategory(cat) ?? 'Aberta';
}

export interface Competitor {
  id: string;
  name: string;
  category: RiderCategory;
  // Number of passes (rounds) this competitor must ride in the qualifier stage
  passes: number;
}

export function formatTime(seconds: number, isSAT?: boolean): string {
  if (isSAT) return 'SAT';
  return `${seconds.toFixed(2)}s`;
}

/** Bois (inteiro, ou média com até 1 casa: 8.5). */
export function formatCattle(n: number): string {
  return Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toFixed(1);
}

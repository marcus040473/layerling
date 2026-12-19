/** Cooperative deadline: native OCCT operations cannot be interrupted mid-call. */
export class MeshBudgetExceeded extends Error {
  constructor() {
    super("Mesh reconstruction time budget exceeded");
  }
}

export function meshTimeBudget(budgetMs: number | undefined, now: () => number = () => performance.now()) {
  const started = now();
  const limit = budgetMs === undefined ? Infinity : Number.isFinite(budgetMs) ? Math.max(0, budgetMs) : 0;
  const checkAt = (fraction: number) => {
    if (limit !== Infinity && now() - started >= limit * fraction) throw new MeshBudgetExceeded();
  };
  return { check: () => checkAt(1), checkSearch: () => checkAt(0.75) };
}

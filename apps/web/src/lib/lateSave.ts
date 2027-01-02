/**
 * Whether a group rebuilt after its design was left may still be saved: only in place of the very state it was built
 * from. Whoever came back meanwhile, here or in another tab, has the newer state.
 */
export function lateSaveStillFits(onlyOver: number, known: readonly (number | undefined)[], openAgain: boolean): boolean {
  return !openAgain && known.every((revision) => (revision ?? 0) <= onlyOver);
}

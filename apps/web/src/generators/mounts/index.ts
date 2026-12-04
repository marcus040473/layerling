import type { MountAdapter } from "@/generators/mounts/types";
import { skadisMount } from "@/generators/mounts/skadis";

/** The walls the generator knows. Only Skådis: French cleat and pegboards were left out on purpose. */
export const MOUNTS: readonly MountAdapter[] = [skadisMount];

export function mountById(id: string | undefined): MountAdapter {
  return MOUNTS.find((mount) => mount.id === id) ?? skadisMount;
}

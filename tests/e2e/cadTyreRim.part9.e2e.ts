import { vi } from "vitest";
vi.hoisted(() => { (globalThis as { testPart?: number }).testPart = 9; });
import "./cadTyreRim.cases";

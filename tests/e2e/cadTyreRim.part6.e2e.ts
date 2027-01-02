import { vi } from "vitest";
vi.hoisted(() => { (globalThis as { testPart?: number }).testPart = 6; });
import "./cadTyreRim.cases";

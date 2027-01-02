import { vi } from "vitest";
vi.hoisted(() => { (globalThis as { testPart?: number }).testPart = 7; });
import "./cadTyreRim.cases";

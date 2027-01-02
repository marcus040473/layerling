import { vi } from "vitest";
vi.hoisted(() => { (globalThis as { testPart?: number }).testPart = 8; });
import "./cadTyreRim.cases";

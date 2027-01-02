import { vi } from "vitest";
vi.hoisted(() => { (globalThis as { testPart?: number }).testPart = 10; });
import "./cadTyreRim.cases";

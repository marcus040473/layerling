/**
 * The thread diameter limits, in a module of their own so the start page's settings can use them without loading
 * threadGeometry and three.js with it (startPageImports.test.ts).
 *
 * Typed, a thread may be as wide as a large jar lid or a pipe fitting; the slider still ends at
 * THREAD_DIAMETER_SLIDER_MAX so small sizes stay easy to pick. Pitch, depth, nut size and Quality all follow the
 * diameter, and MAX_THREAD_VERTICES (threadGeometry) keeps a wide, tall thread from running away.
 */
export const MIN_THREAD_DIAMETER = 1;
export const MAX_THREAD_DIAMETER = 500;
export const THREAD_DIAMETER_SLIDER_MAX = 160;

export const MIN_THREAD_QUALITY = 12;
/**
 * Nearly as fine as a round shape may be set (MAX_HIGH_RESOLUTION_SIDES, 512), on the steps of six. A 500 mm thread needs
 * 504 columns to keep within ROUND_DEVIATION_TOLERANCE of its circle, as a cylinder of that size does.
 */
export const MAX_THREAD_QUALITY = 510;

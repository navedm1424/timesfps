import type {Offset} from "./types.ts";

/** How close two offsets must be to count as the same: how near its target a spring is at rest, and how closely a curve fitted to a spring follows it. */
export const PRECISION: Offset = 0.001;

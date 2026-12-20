import type {Offset} from "./types.ts";

/** How close two offsets must be to count as the same: how near its target a spring is at rest, and how closely a curve fitted to a spring follows it. */
export const PRECISION: Offset = 0.001;

/** How far a number worked out in floating point may land from the one it stands for, such as a point, a time or a control point, and still count as it. */
export const ROUNDING_TOLERANCE = 1e-9;

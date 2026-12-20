export type Seconds = number;
// export type Ratio = number;     // share of the animation's duration, 0–1
export type Progress = number;  // normalized input time: 0 where an iteration starts, 1 where it ends
export type Offset = number;    // position on the eased axis, where stops sit: what a timing function gives and a scale takes
export type Position = Seconds | Offset;  // where in what an entry is in: seconds after the outermost definition starts on a track, and an offset of the group's iteration in a group

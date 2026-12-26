import {type Motion, motionAt} from "./slow-spring";
import type {Frame, NativeAnimationReading} from "./spring-recording";

/** How much of the movement on each side of an interruption is measured, in milliseconds. */
export const measuredWindow = 200;

/** The movement on one side of an interruption. */
export interface Side {
    native: NativeAnimationReading;
    /** The frame nearest the interruption. */
    nearestFrame: Frame;
    /** The velocity between the two frames nearest the interruption, in pixels per second. */
    nearestVelocity: number;
    /** The position and velocity at the interruption itself, worked out from this side's frames alone. */
    atInterruption: Motion;
}

export interface Interruption {
    /** When the second animation started, by its own `startTime`. */
    time: number;
    /** The frames measured, on both sides. */
    frames: Frame[];
    before: Side;
    after: Side;
}

/** In pixels per second. */
export function velocityBetween(from: Frame, to: Frame): number {
    return (to.x - from.x) / (to.time - from.time) * 1000;
}

/** Where the animation ends, by its own last keyframe. */
function targetOf({keyframes}: NativeAnimationReading): number {
    return new DOMMatrixReadOnly(String(keyframes.at(-1)!.transform)).m41;
}

/** Measures one side from its frames, given from the nearest to the interruption to the farthest. */
function sideOf(time: number, framesFromNearest: readonly Frame[]): Side {
    const [nearestFrame, nextFrame] = framesFromNearest as [Frame, Frame];
    const native = nearestFrame.native!;
    return {
        native,
        nearestFrame,
        nearestVelocity: velocityBetween(nearestFrame, nextFrame),
        atInterruption: motionAt(time, framesFromNearest, targetOf(native))
    };
}

/** Two frames always fit a spring exactly, so a third is what tests it. */
export const fewestFrames = 3;

/**
 * Finds where one native animation took over from another in a run, measuring each side from its own animation's frames.
 * Leaves out an interruption with too few frames on either side to measure, or whose second side is still being recorded.
 */
export function interruptionsIn(run: readonly Frame[]): Interruption[] {
    const interruptions: Interruption[] = [];
    run.forEach((frame, index) => {
        const previous = run[index - 1]?.native;
        const next = frame.native;
        if (!previous || next?.startTime === undefined || next.animation === previous.animation) return;

        const time = next.startTime;
        const isRecorded = run.some(({time: frameTime, native}, laterIndex) =>
            laterIndex > index && (frameTime > time + measuredWindow || native?.animation !== next.animation));
        const before = run.filter(({time: frameTime, native}) =>
            native?.animation === previous.animation && frameTime <= time && frameTime >= time - measuredWindow);
        const after = run.filter(({time: frameTime, native}) =>
            native?.animation === next.animation && frameTime >= time && frameTime <= time + measuredWindow);
        if (!isRecorded || before.length < fewestFrames || after.length < fewestFrames) return;

        interruptions.push({
            time,
            frames: [...before, ...after],
            before: sideOf(time, before.toReversed()),
            after: sideOf(time, after)
        });
    });
    return interruptions;
}

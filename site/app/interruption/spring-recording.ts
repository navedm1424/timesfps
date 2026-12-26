/** What a native animation said of itself on one frame. */
export interface NativeAnimationReading {
    /** The browser's own object, which tells one animation from the next. */
    animation: Animation;
    playState: AnimationPlayState;
    startTime: number | undefined;
    currentTime: number | undefined;
    duration: number;
    easing: string;
    keyframes: ComputedKeyframe[];
}

/** The element as it was on one animation frame, in milliseconds on the document timeline and pixels. */
export interface Frame {
    time: number;
    x: number;
    native: NativeAnimationReading | undefined;
}

export interface Recording {
    /** The last frame seen, moving or not. */
    latest: Frame | undefined;
    /** The frames of each stretch of movement, from rest to rest. */
    runs: Frame[][];
}

export const emptyRecording: Recording = {latest: undefined, runs: []};

function millisecondsOf(time: CSSNumberish | null): number | undefined {
    return time === null ? undefined : Number(time);
}

function readAnimation(animation: Animation): NativeAnimationReading {
    const effect = animation.effect as KeyframeEffect;
    const {duration, easing} = effect.getTiming();
    return {
        animation,
        playState: animation.playState,
        startTime: millisecondsOf(animation.startTime),
        currentTime: millisecondsOf(animation.currentTime),
        duration: Number(duration),
        easing: easing!,
        keyframes: effect.getKeyframes()
    };
}

/** Reads the element from the browser alone, without asking Motion for anything. */
export function readFrame(element: HTMLElement): Frame {
    const [animation] = element.getAnimations();
    return {
        time: Number(document.timeline.currentTime),
        x: new DOMMatrixReadOnly(getComputedStyle(element).transform).m41,
        native: animation && readAnimation(animation)
    };
}

function isMoving(frame: Frame, previous: Frame | undefined): boolean {
    return frame.native !== undefined || (previous !== undefined && frame.x !== previous.x);
}

/** Adds the frame to the run it's part of, or starts a run with it if the element was at rest. */
export function recordFrame(recording: Recording, frame: Frame): Recording {
    const {latest, runs} = recording;
    if (!isMoving(frame, latest)) {
        // At rest nothing changes, so the recording stays the same object and nothing renders.
        return latest && !latest.native ? recording : {latest: frame, runs};
    }
    const currentRun = runs.at(-1);
    return currentRun && currentRun.at(-1) === latest
        ? {latest: frame, runs: [...runs.slice(0, -1), [...currentRun, frame]]}
        : {latest: frame, runs: [...runs, [frame]]};
}

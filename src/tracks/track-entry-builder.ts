import type {Easing} from "../easing.ts";
import type {RepeatDescriptor} from "../playback-options.ts";
import type {TweenStops} from "../tween-stops.ts";
import type {Offset, Seconds} from "../types.ts";
import {endTimeOf, startTimeOf, type TrackGroup, type TrackItem, type TrackStop} from "./track-entries.ts";
import {type Extension, NonRepeatingExtension, RepeatingExtension, TimingFunction} from "./timing-function.ts";

/** When an entry starts, how long each of its iterations lasts, the easing each one runs, and how it repeats; one without duration doesn't repeat. */
export interface EntryTiming {
    /** After the outermost definition starts. */
    start: Seconds;
    duration: Seconds;
    easing: Easing;
    repetition: RepeatDescriptor;
}

/** Whether it repeats; one without duration never does. */
export function repeats({duration, repetition}: EntryTiming): boolean {
    return duration > 0 && repetition.repeatCount > 0;
}

/**
 * A track's entry, built step by step: an item entry's run through its stops (`TrackItemBuilder`),
 * or a sequence's run with the builders of the entries in it (`TrackGroupBuilder`).
 * Once whether it holds before and after, and where it's cut, are set, it builds into the track's entry.
 */
export abstract class TrackEntryBuilder {
    #holdsBefore = false;
    #holdsAfter = false;
    #cut: Seconds = Infinity;

    protected constructor(readonly name: string | undefined, protected readonly timing: EntryTiming) {}

    /** When it starts showing. */
    get start(): Seconds {
        const {timing: {start, duration}, timingFunction} = this;
        return startTimeOf({start, duration, timingFunction});
    }

    /** When it stops showing: where what its last iteration shows ends, or where it's cut; `Infinity` when it never ends. */
    get end(): Seconds {
        const {timing: {start, duration}, timingFunction} = this;
        return endTimeOf({start, duration, timingFunction});
    }

    /** Whether it ends: it doesn't when it repeats forever and isn't cut. */
    get ends(): boolean {
        return this.end !== Infinity;
    }

    /** Whether it runs at `time`: from its start, up to but not at its end. */
    runsAt(time: Seconds): boolean {
        return this.start <= time && time < this.end;
    }

    /** Whether it starts with or before `other`, and ends with or after it. */
    covers(other: TrackEntryBuilder): boolean {
        return this.start <= other.start && other.end <= this.end;
    }

    /** Whether it holds the value it starts on before it starts. */
    get holdsBefore(): boolean {
        return this.#holdsBefore;
    }

    /** Whether it holds the value it ends on after it ends. */
    get holdsAfter(): boolean {
        return this.#holdsAfter;
    }

    /** Makes it hold the value it starts on before it starts. */
    holdBefore(): void {
        this.#holdsBefore = true;
    }

    /** Makes it hold the value it ends on after it ends. */
    holdAfter(): void {
        this.#holdsAfter = true;
    }

    /** Makes it stop at `time`, even partway through an iteration: an entry that repeats forever stops where the group it's in ends. */
    cutAt(time: Seconds): void {
        this.#cut = time;
    }

    /** The track's entry, with its timing function. */
    abstract build(): TrackItem | TrackGroup;

    /** The offset at which what it runs starts showing in each iteration. */
    protected abstract get visibleStart(): Offset;

    /** The offset at which what it runs stops showing in each iteration. */
    protected abstract get visibleEnd(): Offset;

    /** Its easing, carried past one iteration by its extension, with its holds and its cut as they're set. */
    protected get timingFunction(): TimingFunction {
        return new TimingFunction(this.timing.easing, this.extension);
    }

    /** How its timing function carries its easing past one iteration: its repeats, its holds, where it's visible in each iteration, and its cut. */
    private get extension(): Extension {
        const {start, duration, repetition: {repeatCount, repeatDelay, oscillate}} = this.timing;
        const {visibleStart, visibleEnd} = this;
        const options = {holdsBefore: this.#holdsBefore, holdsAfter: this.#holdsAfter, visibleStart, visibleEnd};
        if (!repeats(this.timing)) return new NonRepeatingExtension(options);
        return new RepeatingExtension({repeatCount, repeatDelay: repeatDelay / duration, oscillation: oscillate, cut: (this.#cut - start) / duration}, options);
    }
}

/** An item entry's run through its stops, by its easing. */
export class TrackItemBuilder extends TrackEntryBuilder {
    private constructor(name: string | undefined, timing: EntryTiming, private readonly stops: readonly TrackStop[]) {
        super(name, timing);
    }

    /** An item entry's builder. */
    static of(name: string | undefined, timing: EntryTiming, stops: TweenStops): TrackItemBuilder {
        return new TrackItemBuilder(name, timing, stops.stops);
    }

    build(): TrackItem {
        const {name, timing: {start, duration}, timingFunction, stops} = this;
        return {type: 'item', name, start, duration, timingFunction, stops};
    }

    /** The iteration's start. */
    protected get visibleStart(): Offset {
        return 0;
    }

    /** The iteration's end. */
    protected get visibleEnd(): Offset {
        return 1;
    }
}

/** A sequence's run, with the builders of the entries in it, which each of its iterations plays as its first one does. */
export class TrackGroupBuilder extends TrackEntryBuilder {
    private constructor(name: string | undefined, timing: EntryTiming, private readonly entries: readonly TrackEntryBuilder[]) {
        super(name, timing);
    }

    /**
     * A sequence's builder, with `entries`: its entries' builders as they play in its first iteration, laid over each other in stacking order,
     * each over the ones before it, all of which show, with their holds. Throws without entries, or when one of them never ends.
     */
    static of(name: string | undefined, timing: EntryTiming, entries: readonly TrackEntryBuilder[]): TrackGroupBuilder {
        if (!entries.length)
            throw new Error("A group's builder plays the entries in it in each of its iterations, but it was given none. Give it at least one.");
        if (!entries.every(entry => entry.ends))
            throw new Error("A group's builder plays the entries in it within each of its iterations, so each one must end, but one of them repeats forever. Cut that one where the group's iteration ends first.");
        return new TrackGroupBuilder(name, timing, entries);
    }

    build(): TrackGroup {
        const {name, timing: {start, duration}, timingFunction, entries} = this;
        return {type: 'group', name, start, duration, timingFunction, entries: entries.map(entry => entry.build())};
    }

    /** Where its first entry starts, in its first iteration; the iteration's start when it has no duration. */
    protected get visibleStart(): Offset {
        const {start, duration} = this.timing;
        return duration === 0 ? 0 : (Math.min(...this.entries.map(entry => entry.start)) - start) / duration;
    }

    /** Where its last entry ends, in its first iteration; the iteration's end when it has no duration. */
    protected get visibleEnd(): Offset {
        const {start, duration} = this.timing;
        return duration === 0 ? 1 : (Math.max(...this.entries.map(entry => entry.end)) - start) / duration;
    }
}

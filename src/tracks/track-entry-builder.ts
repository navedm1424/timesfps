import type {Easing} from "../easing.ts";
import type {TweenStop, TweenStops} from "../tween-stops.ts";
import type {Offset, Position} from "../types.ts";
import {IteratedTimingFunction, type NormalizedRepetition} from "./timing-function.ts";
import type {TrackGroup, TrackItem} from "./track-entries.ts";

/** Where an entry starts and how long each of its iterations lasts, as positions in what it's in, the easing each one runs, and how it repeats. */
export interface EntryTiming {
    start: Position;
    duration: Position;
    easing: Easing;
    repetition: NormalizedRepetition;
}

/**
 * A track's entry, built step by step: an item entry's run through its stops (`TrackItemBuilder`),
 * or a sequence's run with the builders of the entries in it (`TrackGroupBuilder`).
 * Once whether it holds before and after, and where it's cut, are set, it builds into the track's entry.
 */
export abstract class TrackEntryBuilder {
    #holdsBefore = false;
    #holdsAfter = false;
    #cut: Position = Infinity;
    /** Its timing function with its holds and cut as they're set, made when first asked for. */
    #timingFunction?: IteratedTimingFunction;

    protected constructor(readonly name: string | undefined, protected readonly timing: EntryTiming) {}

    /** Where it starts showing. */
    get start(): Position {
        return this.#positionAt(this.timingFunction.start);
    }

    /** Where it stops showing: where what its last iteration shows ends, or where it's cut; `Infinity` when it never ends. */
    get end(): Position {
        return this.#positionAt(this.timingFunction.end);
    }

    /** Whether it ends: it doesn't when it repeats forever and isn't cut. */
    get ends(): boolean {
        return this.end !== Infinity;
    }

    /** Whether it runs at `position`: from its start, up to but not at its end. */
    runsAt(position: Position): boolean {
        return this.start <= position && position < this.end;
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
        this.#timingFunction = undefined;
    }

    /** Makes it hold the value it ends on after it ends. */
    holdAfter(): void {
        this.#holdsAfter = true;
        this.#timingFunction = undefined;
    }

    /** Makes it stop at `position`, even partway through an iteration: an entry that repeats forever stops where the group it's in ends. */
    cutAt(position: Position): void {
        this.#cut = position;
        this.#timingFunction = undefined;
    }

    /** The track's entry, with its timing function. */
    abstract build(): TrackItem | TrackGroup;

    /** The offset at which what it runs starts showing in each iteration. */
    protected abstract get visibleStart(): Offset;

    /** The offset at which what it runs stops showing in each iteration. */
    protected abstract get visibleEnd(): Offset;

    /** Its easing, played over its iterations, with its holds, where it's visible in each iteration, and its cut. */
    protected get timingFunction(): IteratedTimingFunction {
        return this.#timingFunction ??= this.#createTimingFunction();
    }

    #createTimingFunction(): IteratedTimingFunction {
        const {start, duration, easing, repetition} = this.timing;
        const {visibleStart, visibleEnd} = this;
        const cut = this.#cut === Infinity ? Infinity : (this.#cut - start) / duration;
        return new IteratedTimingFunction(easing, repetition, {holdsBefore: this.#holdsBefore, holdsAfter: this.#holdsAfter, visibleStart, visibleEnd, cut});
    }

    /** The position at `progress`; an entry without duration is all at its start. */
    #positionAt(progress: number): Position {
        const {start, duration} = this.timing;
        return duration === 0 ? start : start + duration * progress;
    }
}

/** An item entry's run through its stops, by its easing. */
export class TrackItemBuilder extends TrackEntryBuilder {
    readonly #stops: readonly TweenStop[];

    private constructor(name: string | undefined, timing: EntryTiming, stops: readonly TweenStop[]) {
        super(name, timing);
        this.#stops = stops;
    }

    /** An item entry's builder. */
    static of(name: string | undefined, timing: EntryTiming, stops: TweenStops): TrackItemBuilder {
        return new TrackItemBuilder(name, timing, stops.stops);
    }

    build(): TrackItem {
        const {name, timing: {start, duration}, timingFunction} = this;
        return {type: 'item', name, start, duration, timingFunction, showsFrom: this.start, showsUntil: this.end, stops: this.#stops};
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
    readonly #entries: readonly TrackEntryBuilder[];

    private constructor(name: string | undefined, timing: EntryTiming, entries: readonly TrackEntryBuilder[]) {
        super(name, timing);
        this.#entries = entries;
    }

    /**
     * A sequence's builder, with `entries`: its entries' builders as they play in its iteration, positioned at offsets of it, laid over each other in stacking order,
     * each over the ones before it, all of which show, with their holds. Throws without duration, without entries, or when one of them never ends.
     */
    static of(name: string | undefined, timing: EntryTiming, entries: readonly TrackEntryBuilder[]): TrackGroupBuilder {
        if (timing.duration === 0)
            throw new Error("A group's builder positions the entries in it at offsets of its iteration, but its iteration has no duration. Play the entries of a sequence without duration in what the sequence is in instead.");
        if (!entries.length)
            throw new Error("A group's builder plays the entries in it in each of its iterations, but it was given none. Give it at least one.");
        if (!entries.every(entry => entry.ends))
            throw new Error("A group's builder plays the entries in it within each of its iterations, so each one must end, but one of them repeats forever. Cut that one where the group's iteration ends first.");
        return new TrackGroupBuilder(name, timing, entries);
    }

    build(): TrackGroup {
        const {name, timing: {start, duration}, timingFunction} = this;
        return {type: 'group', name, start, duration, timingFunction, showsFrom: this.start, showsUntil: this.end, entries: this.#entries.map(entry => entry.build())};
    }

    /** Where its first entry starts in its iteration. */
    protected get visibleStart(): Offset {
        return Math.min(...this.#entries.map(entry => entry.start));
    }

    /** Where its last entry ends in its iteration. */
    protected get visibleEnd(): Offset {
        return Math.max(...this.#entries.map(entry => entry.end));
    }
}

import {type ByElementAndProperty, mapByElementAndProperty} from "../dom/mapping.ts";
import {type Easing, isIdentity} from "../easing.ts";
import type {EntryPath, Naming} from "../naming.ts";
import type {AnimationPlan, Plan, SequencePlan} from "../plan.ts";
import type {RepeatDescriptor} from "../playback-options.ts";
import type {TweenStops} from "../tween-stops.ts";
import type {Position, Seconds} from "../types.ts";
import {getOrInsertComputed} from "../utils/collections.ts";
import type {TrackEntry} from "./track-entries.ts";
import {type EntryTiming, type TrackEntryBuilder, TrackGroupBuilder, TrackItemBuilder} from "./track-entry-builder.ts";
import {assignHolds, dropCoveredEntries} from "./track-layering.ts";

/** Its entries in the order they show over each other in: by when they start, then in the order they're declared. */
export type Track = readonly TrackEntry[];

/** Each target's tracks by property: what every animation leaf plays on it, laid out in time. */
export type Tracks = ByElementAndProperty<Track>;

/** When an entry starts, how long each of its iterations lasts, the easing each one runs, and how it repeats, as the plan gives them; one without duration doesn't repeat. */
interface PlanTiming {
    /** After the outermost definition starts. */
    start: Seconds;
    duration: Seconds;
    easing: Easing;
    repetition: RepeatDescriptor;
}

/** Lays the plan out in tracks, naming their entries by `naming`. */
export function createTracks(plan: Plan, naming: Naming): Tracks {
    return new PlanWalker(naming).walk(plan);
}

/** Walks a plan, adding every animation leaf of it to its targets' track builders, in the groups of the sequences around it. */
class PlanWalker {
    readonly #naming: Naming;
    readonly #buildersByTarget = new Map<Element, { [property: string]: TrackBuilder }>();
    /** The timings of the sequences being added, the outermost first: every track builder has a group of each one started. */
    readonly #startedGroups: PlanTiming[] = [];

    constructor(naming: Naming) {
        this.#naming = naming;
    }

    /** Adds every animation leaf of the plan, then builds the tracks. */
    walk(plan: Plan): Tracks {
        this.#add(plan);
        return mapByElementAndProperty(this.#buildersByTarget, builder => builder.build());
    }

    /** Adds an animation or a sequence. */
    #add(plan: Plan, path?: EntryPath): void {
        if (plan.type === 'sequence')
            this.#addSequence(plan, path);
        else
            this.#addAnimation(plan, path);
    }

    /** Adds its entries in their order, in a group of every track builder that runs as it does. */
    #addSequence(sequence: SequencePlan, path?: EntryPath): void {
        this.#startGroup(sequence);
        for (const [name, entryPlan] of sequence.entries)
            this.#add(entryPlan, this.#naming.entryPathOf(path, name));
        this.#endGroup();
    }

    /** Adds an item of each property on each target, from where it starts on the target. */
    #addAnimation({stopsByProperty, easing, targets, duration, repetition}: AnimationPlan, path?: EntryPath): void {
        for (const {target, start} of targets) {
            const timing: PlanTiming = {start, duration, easing, repetition};
            for (const [property, stops] of Object.entries(stopsByProperty))
                this.#trackBuilderOf(target, property).add({path, ...timing, stops});
        }
    }

    /** Starts a group in every track builder, which runs as the sequence does. */
    #startGroup({start, duration, easing, repetition}: SequencePlan): void {
        const timing: PlanTiming = {start, duration, easing, repetition};
        this.#startedGroups.push(timing);
        for (const buildersByProperty of this.#buildersByTarget.values())
            for (const property in buildersByProperty)
                buildersByProperty[property]!.startGroup(timing);
    }

    #endGroup(): void {
        this.#startedGroups.pop();
        for (const buildersByProperty of this.#buildersByTarget.values())
            for (const property in buildersByProperty)
                buildersByProperty[property]!.endGroup();
    }

    /** The target's track builder of the property; a new one has a group of each sequence being added started. */
    #trackBuilderOf(target: Element, property: string): TrackBuilder {
        const buildersByProperty = getOrInsertComputed(this.#buildersByTarget, target, () => ({}));
        return buildersByProperty[property] ??= this.#newTrackBuilder();
    }

    #newTrackBuilder(): TrackBuilder {
        const builder = new TrackBuilder(this.#naming);
        for (const timing of this.#startedGroups)
            builder.startGroup(timing);
        return builder;
    }
}

/** What an animation leaf plays on one property of one target, with its timing, as it's added. */
interface PendingItem extends PlanTiming {
    path: EntryPath | undefined;
    stops: TweenStops;
}

/** A sequence's part of one property of one target, as it's added: its timing, and the entries in it, in their order. */
interface PendingGroup extends PlanTiming {
    entries: PendingTrackEntry[];
}

type PendingTrackEntry = PendingItem | PendingGroup;

/**
 * The entries that animate one property of one target, in the groups of the sequences around them, built into its track once they're all added:
 * each item into a builder of its own, a group whose sequence runs no timing function of its own into its entries' builders,
 * and any other group into a builder of its own that runs as the sequence does, with its entries' builders in it.
 */
class TrackBuilder {
    readonly #naming: Naming;
    /** The entries outside every group. */
    readonly #rootEntries: PendingTrackEntry[] = [];
    /** The groups started and not yet ended, the outermost first. */
    readonly #groups: PendingGroup[] = [];
    #closed = false;

    constructor(naming: Naming) {
        this.#naming = naming;
    }

    /** Starts a group inside the one started last, for the sequence that runs as `timing` does: the entries added until it ends are in it. */
    startGroup(timing: PlanTiming): void {
        this.#requireOpen("start a group");
        this.#groups.push({...timing, entries: []});
    }

    /** Adds an item to the group started last. */
    add(item: PendingItem): void {
        this.#requireOpen("add an entry");
        this.#activeEntries.push(item);
    }

    /** Ends the group started last, which becomes an entry of the one around it. */
    endGroup(): void {
        this.#requireOpen("end a group");
        const group = this.#groups.pop();
        if (!group)
            throw new Error("A track builder ends the group started last, but none is started. Start a group before ending it.");
        this.#activeEntries.push(group);
    }

    /** Ends every group still started, then lays its entries' builders over each other in stacking order, and builds the ones that show, with their holds, as its track. */
    build(): Track {
        this.#requireOpen("build it again");
        while (this.#groups.length)
            this.endGroup();
        this.#closed = true;

        const showing = dropCoveredEntries(this.#buildersOf(this.#rootEntries, undefined).toSorted(byStart));
        assignHolds(showing);
        return showing.map(builder => builder.build());
    }

    /** The entries of the group started last, or the ones outside every group without one. */
    get #activeEntries(): PendingTrackEntry[] {
        return this.#groups.at(-1)?.entries ?? this.#rootEntries;
    }

    /**
     * The builders of the entries, in their order, positioned in the group whose sequence runs as `frame` does, or on the track without one:
     * an item's own, a group's own when its sequence runs a timing function of its own, and its entries' in its place otherwise.
     */
    #buildersOf(entries: readonly PendingTrackEntry[], frame: PlanTiming | undefined): TrackEntryBuilder[] {
        return entries.flatMap(entry => {
            if (!isPendingGroup(entry)) {
                const {path, stops, ...timing} = entry;
                return [TrackItemBuilder.of(this.#naming.trackItemNameOf(path), entryTimingOf(timing, frame), stops)];
            }
            if (!runsTimingFunction(entry)) return this.#buildersOf(entry.entries, frame);
            const group = this.#groupBuilderOf(entry, frame);
            return group ? [group] : [];
        });
    }

    /**
     * The builder of a group, which runs as its sequence does, positioned as `#buildersOf` says: its entries' builders, positioned at offsets of its iteration,
     * sorted, each that repeats forever cut where its iteration ends, laid over each other, and the ones that show in it, with their holds,
     * none of them holding before. A group without items has none.
     */
    #groupBuilderOf({entries, ...timing}: PendingGroup, frame: PlanTiming | undefined): TrackEntryBuilder | undefined {
        const builders = this.#buildersOf(entries, timing).toSorted(byStart);
        if (!builders.length) return undefined;

        for (const builder of builders)
            if (!builder.ends) builder.cutAt(1);
        const showing = dropCoveredEntries(builders);
        assignHolds(showing, {firstHoldsBefore: false});
        return TrackGroupBuilder.of(this.#naming.trackGroupNameOf(builders.flatMap(({name}) => name ?? [])), entryTimingOf(timing, frame), showing);
    }

    /** Throws once it's built, since it can't `what` then. */
    #requireOpen(what: string): void {
        if (this.#closed)
            throw new Error(`A track builder is closed once it's built, so it can't ${what}. Start and end groups and add entries before building it.`);
    }
}

function isPendingGroup(entry: PendingTrackEntry): entry is PendingGroup {
    return 'entries' in entry;
}

/** Whether it repeats; one without duration never does. */
function repeats({duration, repetition}: PlanTiming): boolean {
    return duration > 0 && repetition.repeatCount > 0;
}

/**
 * Whether a sequence runs a timing function of its own: it has a duration, and it repeats or its easing isn't linear.
 * One that doesn't is only a container of its entries; without duration, an easing has nothing to ease.
 */
function runsTimingFunction(timing: PlanTiming): boolean {
    return timing.duration > 0 && (repeats(timing) || !isIdentity(timing.easing));
}

/**
 * The timing in the group whose sequence runs as `frame` does, where it's positioned at offsets of the group's iteration, or, without one, on the track, as it is.
 * Its repeat delay becomes a fraction of its duration.
 */
function entryTimingOf(timing: PlanTiming, frame: PlanTiming | undefined): EntryTiming {
    const {start, duration, easing, repetition: {repeatCount, repeatDelay, oscillation}} = timing;
    const repetition = repeats(timing) ? {repeatCount, repeatDelay: repeatDelay / duration, oscillation} : {repeatCount: 0, repeatDelay: 0};
    if (!frame) return {start, duration, easing, repetition};
    return {start: (start - frame.start) / frame.duration, duration: duration / frame.duration, easing, repetition};
}

function byStart(first: { start: Position }, second: { start: Position }): number {
    return first.start - second.start;
}

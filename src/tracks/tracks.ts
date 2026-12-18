import {type ByElementAndProperty, mapByElementAndProperty} from "../dom/mapping.ts";
import {isIdentity} from "../easing.ts";
import type {EntryPath, Naming} from "../naming.ts";
import type {TweenStops} from "../tween-stops.ts";
import type {Seconds} from "../types.ts";
import {getOrInsertComputed} from "../utils/collections.ts";
import type {AnimationPlan, Plan, SequencePlan} from "../plan.ts";
import {type EntryTiming, repeats, TrackGroupBuilder, TrackItemBuilder, type TrackEntryBuilder} from "./track-entry-builder.ts";
import {dropCoveredEntries, resolveHolds} from "./track-layering.ts";
import type {TrackEntry} from "./track-entries.ts";

/** Its entries in the order they show over each other in: by when they start, then in the order they're declared. */
export type Track = readonly TrackEntry[];

/** Each target's tracks by property: what every animation leaf plays on it, laid out in time. */
export type Tracks = ByElementAndProperty<Track>;

/** Lays its plan out in tracks, naming their runs by `naming`. */
export class TracksResolver {
    private readonly buildersByTarget = new Map<Element, { [property: string]: TrackBuilder }>();
    /** The timings of the sequences being added, the outermost first: every track builder has a group of each one started. */
    private readonly startedGroups: EntryTiming[] = [];

    constructor(private readonly plan: Plan, private readonly naming: Naming) {}

    /** Adds every animation leaf of the plan to its targets' track builders, then builds them. */
    resolve(): Tracks {
        this.add(this.plan);
        return mapByElementAndProperty(this.buildersByTarget, builder => builder.build());
    }

    /** Adds an animation or a sequence. */
    private add(plan: Plan, path?: EntryPath): void {
        if (plan.type === 'sequence')
            this.addSequence(plan, path);
        else
            this.addAnimation(plan, path);
    }

    /** Adds its entries in their order, in a group of every track builder that runs as it does. */
    private addSequence(sequence: SequencePlan, path?: EntryPath): void {
        this.startGroup(sequence);
        for (const [name, entryPlan] of sequence.entries)
            this.add(entryPlan, this.naming.entryPathOf(path, name));
        this.endGroup();
    }

    /** Adds a run of each property on each target, from where it starts on the target. */
    private addAnimation({stopsByProperty, easing, targets, duration, repetition}: AnimationPlan, path?: EntryPath): void {
        for (const {target, start} of targets) {
            const timing: EntryTiming = {start, duration, easing, repetition};
            for (const [property, stops] of Object.entries(stopsByProperty))
                this.trackBuilderOf(target, property).add({path, ...timing, stops});
        }
    }

    /** Starts a group in every track builder, which runs as the sequence does. */
    private startGroup({start, duration, easing, repetition}: SequencePlan): void {
        const timing: EntryTiming = {start, duration, easing, repetition};
        this.startedGroups.push(timing);
        for (const buildersByProperty of this.buildersByTarget.values())
            for (const property in buildersByProperty)
                buildersByProperty[property]!.startGroup(timing);
    }

    private endGroup(): void {
        this.startedGroups.pop();
        for (const buildersByProperty of this.buildersByTarget.values())
            for (const property in buildersByProperty)
                buildersByProperty[property]!.endGroup();
    }

    /** The target's track builder of the property; a new one has a group of each sequence being added started. */
    private trackBuilderOf(target: Element, property: string): TrackBuilder {
        const buildersByProperty = getOrInsertComputed(this.buildersByTarget, target, () => ({}));
        return buildersByProperty[property] ??= this.newTrackBuilder();
    }

    private newTrackBuilder(): TrackBuilder {
        const builder = new TrackBuilder(this.naming);
        for (const timing of this.startedGroups)
            builder.startGroup(timing);
        return builder;
    }
}

/** What an animation leaf plays on one property of one target, with its timing. */
interface TrackItemEntry extends EntryTiming {
    path: EntryPath | undefined;
    stops: TweenStops;
}

/** A sequence's part of one property of one target: its timing, and the entries in it, in their order. */
interface TrackGroupEntry extends EntryTiming {
    entries: TrackBuilderEntry[];
}

type TrackBuilderEntry = TrackItemEntry | TrackGroupEntry;

/**
 * The entries that animate one property of one target, in the groups of the sequences around them, built into its track once they're all added:
 * each item entry into a builder of its own, a group whose sequence runs no timing function of its own into its entries' builders,
 * and any other group into a builder of its own that runs as the sequence does, with its entries' builders in it.
 */
class TrackBuilder {
    /** The entries outside every group. */
    private readonly rootEntries: TrackBuilderEntry[] = [];
    /** The groups started and not yet ended, the outermost first. */
    private readonly groups: TrackGroupEntry[] = [];
    private closed = false;

    constructor(private readonly naming: Naming) {}

    /** Starts a group inside the one started last, for the sequence that runs as `parentTiming` does: the entries added until it ends are in it. */
    startGroup(parentTiming: EntryTiming): void {
        this.requireOpen("start a group");
        this.groups.push({...parentTiming, entries: []});
    }

    /** Adds an entry to the group started last. */
    add(entry: TrackItemEntry): void {
        this.requireOpen("add an entry");
        this.activeEntries.push(entry);
    }

    /** Ends the group started last, which becomes an entry of the one around it. */
    endGroup(): void {
        this.requireOpen("end a group");
        const group = this.groups.pop();
        if (!group)
            throw new Error("A track builder ends the group started last, but none is started. Start a group before ending it.");
        this.activeEntries.push(group);
    }

    /** Ends every group still started, then lays its entries' builders over each other in stacking order, and builds the ones that show, with their holds, as its track. */
    build(): Track {
        this.requireOpen("build it again");
        while (this.groups.length)
            this.endGroup();
        this.closed = true;

        const showing = dropCoveredEntries(this.buildersOf(this.rootEntries).toSorted(byStart));
        resolveHolds(showing);
        return showing.map(builder => builder.build());
    }

    /** The entries of the group started last, or the ones outside every group without one. */
    private get activeEntries(): TrackBuilderEntry[] {
        return this.groups.at(-1)?.entries ?? this.rootEntries;
    }

    /** The builders of the entries, in their order: an item entry's own, a group's own when its sequence runs a timing function of its own, and its entries' in its place otherwise. */
    private buildersOf(entries: readonly TrackBuilderEntry[]): TrackEntryBuilder[] {
        return entries.flatMap(entry => {
            if (!isGroupEntry(entry)) {
                const {path, stops, ...timing} = entry;
                return [TrackItemBuilder.of(this.naming.trackItemNameOf(path), timing, stops)];
            }
            if (!runsTimingFunction(entry)) return this.buildersOf(entry.entries);
            const group = this.groupBuilderOf(entry);
            return group ? [group] : [];
        });
    }

    /**
     * The builder of a group, which runs as its sequence does: its entries' builders, sorted, each that repeats forever cut where the group's iteration ends,
     * laid over each other, and the ones that show in it, with their holds, none of them holding before. A group without item entries has none.
     */
    private groupBuilderOf({entries, ...timing}: TrackGroupEntry): TrackEntryBuilder | undefined {
        const builders = this.buildersOf(entries).toSorted(byStart);
        if (!builders.length) return undefined;

        for (const builder of builders)
            if (!builder.ends) builder.cutAt(timing.start + timing.duration);
        const showing = dropCoveredEntries(builders);
        resolveHolds(showing, {firstHoldsBefore: false});
        return TrackGroupBuilder.of(this.nameOf(builders), timing, showing);
    }

    /** The name of a group with the builders in it: from their names, in their order, or, with one, from that one's alone. */
    private nameOf(builders: readonly TrackEntryBuilder[]): string | undefined {
        const names = builders.flatMap(({name}) => name ?? []);
        return names.length === 1 ? this.naming.trackItemNameOf(names[0]) : this.naming.trackGroupNameOf(names);
    }

    /** Throws once it's built, since it can't `what` then. */
    private requireOpen(what: string): void {
        if (this.closed)
            throw new Error(`A track builder is closed once it's built, so it can't ${what}. Start and end groups and add entries before building it.`);
    }
}

function isGroupEntry(entry: TrackBuilderEntry): entry is TrackGroupEntry {
    return 'entries' in entry;
}

/** Whether a sequence runs a timing function of its own: it repeats, or its easing isn't linear. One that doesn't is only a container of its entries. */
function runsTimingFunction(timing: EntryTiming): boolean {
    return repeats(timing) || !isIdentity(timing.easing);
}
function byStart(first: { start: Seconds }, second: { start: Seconds }): number {
    return first.start - second.start;
}

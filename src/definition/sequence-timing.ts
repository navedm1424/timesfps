import {errors} from "../errors.ts";
import {assertMatches, assertNotEmpty, assertUnique} from "../utils/assertions.ts";
import {AnimationTiming, type AnimationTimingOptions} from "./animation-timing.ts";
import {type At, validateAt} from "./at.ts";

export interface AnimationTimingEntry<Name extends string = string, Names extends string = string> {
    name: Name;
    at: At<Names> | undefined;
    animation: AnimationTiming;
}
export interface SubsequenceTimingEntry<Name extends string = string, Subsequence extends SequenceTiming = SequenceTiming, Names extends string = string> {
    name: Name;
    at: At<Names> | undefined;
    sequence: Subsequence;
}

export type SequenceTimingEntry = AnimationTimingEntry | SubsequenceTimingEntry;

export type SequenceTimingEntries = readonly SequenceTimingEntry[];

/** What an entry can be named: letters, digits and underscores, which positions can tell from their marks. */
const namePattern = /^\w+$/;

type EntryNames<Entries extends SequenceTimingEntries> = Entries[number]['name'];

const SEQUENCE_TIMING_CONSTRUCTION_LICENSE = Symbol("SequenceTimingConstructionLicense");

function createSequenceTimingBuilder(): SequenceTimingBuilder {
    return new (SequenceTimingBuilder as any)([], SEQUENCE_TIMING_CONSTRUCTION_LICENSE);
}
function createSequenceTiming<Entries extends SequenceTimingEntries>(entries: Entries): SequenceTiming<Entries> {
    return new (SequenceTiming as any)(entries, SEQUENCE_TIMING_CONSTRUCTION_LICENSE);
}

/** Builds a sequence timing; every `add` gives a new builder, so branches never share entries. */
export class SequenceTimingBuilder<Entries extends SequenceTimingEntries = []> {
    readonly #entries: Entries;

    private constructor(entries: Entries, license?: typeof SEQUENCE_TIMING_CONSTRUCTION_LICENSE) {
        if (license !== SEQUENCE_TIMING_CONSTRUCTION_LICENSE)
            throw errors.illegalConstructor(SequenceTimingBuilder.name, `${SequenceTiming.name}.${SequenceTiming.builder.name}`);
        this.#entries = entries;
    }

    #addEntry<Entry extends SequenceTimingEntry>(entry: Entry): SequenceTimingBuilder<[...Entries, Entry]> {
        return new SequenceTimingBuilder<[...Entries, Entry]>([...this.#entries, entry], SEQUENCE_TIMING_CONSTRUCTION_LICENSE);
    }

    add<Name extends string>(
        timing: AnimationTiming | AnimationTimingOptions,
        name: Name,
        at?: At<EntryNames<Entries>>
    ): SequenceTimingBuilder<[...Entries, AnimationTimingEntry<Name, EntryNames<Entries>>]>;
    add<Name extends string, Subsequence extends SequenceTiming>(
        sequence: Subsequence,
        name: Name,
        at?: At<EntryNames<Entries>>
    ): SequenceTimingBuilder<[...Entries, SubsequenceTimingEntry<Name, Subsequence, EntryNames<Entries>>]>;
    add(
        timing: AnimationTiming | AnimationTimingOptions | SequenceTiming,
        name: string,
        at?: At
    ): SequenceTimingBuilder<[...Entries, SequenceTimingEntry]> {
        const earlierNames = this.#entries.map(entry => entry.name);
        validateName(name, earlierNames);
        validateAt(at, earlierNames, name);

        return this.#addEntry(timing instanceof SequenceTiming
            ? {name, at, sequence: timing}
            : {name, at, animation: timing instanceof AnimationTiming ? timing : AnimationTiming.of(timing)});
    }

    build(): SequenceTiming<Entries> {
        assertNotEmpty(this.#entries, errors.emptySequence);
        return createSequenceTiming(this.#entries);
    }
}

/** Named timings laid out in time, without targets or values. */
export class SequenceTiming<Entries extends SequenceTimingEntries = SequenceTimingEntries> {
    private constructor(
        readonly entries: Entries,
        license?: typeof SEQUENCE_TIMING_CONSTRUCTION_LICENSE
    ) {
        if (license !== SEQUENCE_TIMING_CONSTRUCTION_LICENSE)
            throw errors.illegalConstructor(SequenceTiming.name, SequenceTimingBuilder.name);
    }

    static builder(): SequenceTimingBuilder {
        return createSequenceTimingBuilder();
    }
}

/** A name must be unique among the entries before it, and only contain letters, digits and underscores. */
export function validateName(name: string, earlierNames: readonly string[]): void {
    assertUnique(name, earlierNames, errors.duplicateName);
    assertMatches(name, namePattern, errors.invalidName);
}

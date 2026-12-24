import {errors} from "../errors.ts";
import {assertDefined, assertNotEmpty} from "../utils/assertions.ts";
import {AnimationDefinition} from "./animation.ts";
import type {AnimationTiming, AnimationTimingOptions} from "./animation-timing.ts";
import {type At, type PositionDescriptor, createPositionDescriptor} from "./at.ts";
import type {AnimationMapping, PlatformContract, ValuesOf} from "./platform-contract.ts";
import {type SequenceTiming, type SubsequenceTimingEntry, validateName} from "./sequence-timing.ts";

/** Where an entry goes in a sequence: the name later positions refer to it by, and when it starts. */
export interface EntryPlacementOptions<Name extends string = string, Names extends string = string> {
    name?: Name;
    at?: At<Names>;
}

export type Definition<Platform extends PlatformContract = PlatformContract> = AnimationDefinition<Platform> | SequenceDefinition<Platform>;

/** An entry the author didn't name has no name here either. */
export interface AnimationDefinitionEntry<Platform extends PlatformContract = PlatformContract> {
    name: string | undefined;
    position: PositionDescriptor;
    animation: AnimationDefinition<Platform>;
}
/** An entry the author didn't name has no name here either. */
export interface SubsequenceDefinitionEntry<Platform extends PlatformContract = PlatformContract> {
    name: string | undefined;
    position: PositionDescriptor;
    sequence: SequenceDefinition<Platform>;
}

export type SequenceDefinitionEntry<Platform extends PlatformContract = PlatformContract> =
    | AnimationDefinitionEntry<Platform>
    | SubsequenceDefinitionEntry<Platform>;

export type SequenceDefinitionEntries<Platform extends PlatformContract = PlatformContract> = readonly SequenceDefinitionEntry<Platform>[];

/** A sequence timing's targets and values, keyed by entry name, with a nested mapping for each nested sequence timing. */
export type SequenceMapping<Platform extends PlatformContract, Timing extends SequenceTiming = SequenceTiming> = Timing extends SequenceTiming<infer Entries> ?
    {
        [Entry in Entries[number] as Entry['name']]: Entry extends SubsequenceTimingEntry<string, infer Subsequence extends SequenceTiming> ?
            SequenceMapping<Platform, Subsequence> :
            AnimationMapping<Platform>;
    } :
    never;

const SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE = Symbol("SequenceDefinitionConstructionLicense");

function createSequenceDefinitionBuilder(): SequenceDefinitionBuilder {
    return new (SequenceDefinitionBuilder as any)([], SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE);
}
function createSequenceDefinition<Platform extends PlatformContract>(entries: SequenceDefinitionEntries<Platform>): SequenceDefinition<Platform> {
    return new (SequenceDefinition as any)(entries, SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE);
}

/** A sequence built entry by entry, or a sequence timing given with its mapping. */
export function sequence(): SequenceDefinitionBuilder;
export function sequence<Platform extends PlatformContract, Timing extends SequenceTiming>(timing: Timing, mapping: SequenceMapping<Platform, Timing>): SequenceDefinition<Platform>;
export function sequence<Platform extends PlatformContract>(timing?: SequenceTiming, mapping?: SequenceMapping<Platform>): SequenceDefinitionBuilder | SequenceDefinition<Platform> {
    if (!timing) return createSequenceDefinitionBuilder();
    return createSequenceDefinition(createDefinitionEntries(timing, mapping));
}

/** Animations and other sequences laid out in time, ready to play any number of times. */
export class SequenceDefinition<Platform extends PlatformContract = PlatformContract> {
    private constructor(
        readonly entries: SequenceDefinitionEntries<Platform>,
        license?: typeof SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE
    ) {
        if (license !== SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE)
            throw errors.illegalConstructor(SequenceDefinition.name, sequence.name);
    }
}

type InlineEntryArgs<Platform extends PlatformContract> = [
    target: Platform["target"],
    values: ValuesOf<Platform>,
    timing: AnimationTiming | AnimationTimingOptions,
    placement?: EntryPlacementOptions
];
type DefinitionEntryArgs<Platform extends PlatformContract> = [definition: Definition<Platform>, placement?: EntryPlacementOptions];

/**
 * Builds a sequence definition; every `add` gives a new builder, and positions can refer to the entries named before them.
 * `Platform` and `Names` build up with every `add`: the platforms of the definitions added, and the names of the entries.
 */
export class SequenceDefinitionBuilder<Platform extends PlatformContract = never, Names extends string = never> {
    readonly #entries: SequenceDefinitionEntries<Platform>;

    private constructor(entries: SequenceDefinitionEntries<Platform>, license?: typeof SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE) {
        if (license !== SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE)
            throw errors.illegalConstructor(SequenceDefinitionBuilder.name, sequence.name);
        this.#entries = entries;
    }

    /** The types can't tell an inline entry's platform, so its target and values go unchecked, and `Platform` stays as it is. */
    add<Name extends string = never>(
        target: unknown,
        values: { readonly [property: string]: unknown },
        timing: AnimationTiming | AnimationTimingOptions,
        placement?: EntryPlacementOptions<Name, Names>
    ): SequenceDefinitionBuilder<Platform, Names | Name>;
    add<Added extends PlatformContract, Name extends string = never>(
        definition: Definition<Added>,
        placement?: EntryPlacementOptions<Name, Names>
    ): SequenceDefinitionBuilder<Platform | Added, Names | Name>;
    add(...args: unknown[]): SequenceDefinitionBuilder<PlatformContract, string> {
        const [definition, {name, at} = {}] = isDefinitionEntry(args) ? args : createInlineEntry(args as InlineEntryArgs<PlatformContract>);
        const earlierNames = this.#entries.flatMap(entry => entry.name ?? []);
        if (name !== undefined) validateName(name, earlierNames);
        const position = createPositionDescriptor(at, earlierNames, name ?? this.#entries.length + 1);

        const entry: SequenceDefinitionEntry = definition instanceof SequenceDefinition
            ? {name, position, sequence: definition}
            : {name, position, animation: definition};
        return new SequenceDefinitionBuilder([...this.#entries, entry], SEQUENCE_DEFINITION_CONSTRUCTION_LICENSE);
    }

    build(): SequenceDefinition<Platform> {
        assertNotEmpty(this.#entries, errors.emptySequence);
        return createSequenceDefinition(this.#entries);
    }
}

function isDefinitionEntry(args: unknown[]): args is DefinitionEntryArgs<PlatformContract> {
    return args[0] instanceof AnimationDefinition || args[0] instanceof SequenceDefinition;
}

/** The inline entry's animation, and its placement. */
function createInlineEntry<Platform extends PlatformContract>([target, values, timing, placement]: InlineEntryArgs<Platform>): [Definition<Platform>, EntryPlacementOptions | undefined] {
    return [new AnimationDefinition<Platform>(target, values, timing), placement];
}

/** The definitions of a sequence timing's entries, made from its mapping, which must map every entry; `path` leads to a nested one in messages. */
function createDefinitionEntries<Platform extends PlatformContract>(timing: SequenceTiming, mapping: SequenceMapping<Platform> | undefined, path?: string): SequenceDefinitionEntries<Platform> {
    assertDefined(mapping, () => errors.missingMapping(path));
    return timing.entries.map((entry): SequenceDefinitionEntry<Platform> => {
        const {name, position} = entry;
        const entryPath = path ? `${path}>${name}` : name;
        const entryMapping = mapping[name];
        if ('sequence' in entry)
            return {name, position, sequence: createSequenceDefinition(createDefinitionEntries(entry.sequence, entryMapping as SequenceMapping<Platform> | undefined, entryPath))};

        assertDefined(entryMapping, () => errors.missingMapping(entryPath));
        const [target, values]: [target?: Platform["target"], values?: ValuesOf<Platform>] = Array.isArray(entryMapping) ? entryMapping : [];
        assertDefined(target, () => errors.incompleteMapping(entryPath));
        assertDefined(values, () => errors.incompleteMapping(entryPath));
        return {name, position, animation: new AnimationDefinition<Platform>(target, values, entry.animation)};
    });
}

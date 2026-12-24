import type {PositionOffset} from "./definition/at.ts";
import {isProduction} from "./utils/environment.ts";

/** Every error the library throws, told apart by its name. */
export class AnimationError extends Error {
    constructor(name: string, message: string) {
        super(message);
        this.name = name;
    }
}

type OffsetKind = keyof PositionOffset;

const offsetKindLabels: { readonly [Kind in OffsetKind]: string } = {
    referenceFraction: "shares of the reference duration (`%`)",
    selfFraction: "shares of the entry's own duration (`=%`)",
    seconds: "seconds"
};

/** An entry by its name, or by its place in the sequence, from 1, when it has none. */
type EntryLabel = string | number;

const entryLabelOf = (entry: EntryLabel) => typeof entry === 'number' ? `Entry ${entry}` : `Entry "${entry}"`;

const invalidPosition = (name: string, at: string, reason: string) => new AnimationError(name, `Can't read the position "${at}": ${reason}`);

/** Every error by its name. The methods don't use `this`, so an assertion can take one as its callback. */
export const errors = {
    // Values
    noValues: (property: string) =>
        new AnimationError("NoValues", `"${property}" has no values. Give it at least one that isn't \`null\`.`),
    offsetOutOfRange: (property: string, offset: string) =>
        new AnimationError("OffsetOutOfRange", `"${property}" has a value at "${offset}", which isn't an offset. Offsets go from 0 to 1.`),

    // Timing
    invalidDelay: (delay: unknown) =>
        new AnimationError("InvalidDelay", `A delay must be a finite number or a function, not ${delay}.`),
    invalidRepeatCount: (repeat: unknown) =>
        new AnimationError("InvalidRepeatCount", `A repeat count must be a number, not ${repeat}. Use \`Infinity\` to repeat forever.`),
    invalidRepeatDelay: (repeatDelay: unknown) =>
        new AnimationError("InvalidRepeatDelay", `A repeat delay must be a finite number, not ${repeatDelay}.`),
    unknownRepeatMode: (repeatModes: readonly string[], repeatMode: unknown) =>
        new AnimationError("UnknownRepeatMode", `"${repeatMode}" isn't a repeat mode. Use one of ${repeatModes.map(mode => `"${mode}"`).join(', ')}.`),

    // Entries
    duplicateName: (name: string) =>
        new AnimationError("DuplicateName", `An entry named "${name}" already exists in this sequence. Give this one another name.`),
    invalidName: (name: string) =>
        new AnimationError("InvalidName", `"${name}" can't name an entry. Use only letters, digits and underscores.`),
    emptySequence: () =>
        new AnimationError("EmptySequence", "A sequence needs at least one entry. Add one before building it."),

    // Positions
    unknownReference: (entry: EntryLabel, reference: string) =>
        new AnimationError("UnknownReference", `${entryLabelOf(entry)}'s position refers to "${reference}", which isn't the name of an earlier entry.`),
    infinitePosition: (entry: EntryLabel, at: string | number) =>
        new AnimationError("InfinitePosition", `${entryLabelOf(entry)}'s position is ${at}. Its offsets must be finite numbers.`),
    nameBeforeSequenceMark: (at: string, mark: string) =>
        invalidPosition("NameBeforeSequenceMark", at, `\`${mark}\` takes no name before it.`),
    offsetWithoutSign: (at: string) =>
        invalidPosition("OffsetWithoutSign", at, "offsets need a sign, such as `+0.2`."),
    offsetWithoutAmount: (at: string, sign: string) =>
        invalidPosition("OffsetWithoutAmount", at, `\`${sign}\` needs an amount after it.`),
    equalsWithoutPercent: (at: string) =>
        invalidPosition("EqualsWithoutPercent", at, "`=` only goes with `%`, such as `+=50%`."),
    invalidOffsetAmount: (at: string, amount: string) =>
        invalidPosition("InvalidOffsetAmount", at, `"${amount}" isn't a number.`),
    repeatedOffsetKind: (at: string, kind: OffsetKind) =>
        invalidPosition("RepeatedOffsetKind", at, `it has two offsets in ${offsetKindLabels[kind]}; add them into one.`),
    misorderedOffsets: (at: string, order: readonly OffsetKind[]) =>
        invalidPosition("MisorderedOffsets", at, `offsets go in this order: ${order.map(kind => offsetKindLabels[kind]).join(', then ')}.`),

    // Mappings
    missingMapping: (path?: string) =>
        new AnimationError("MissingMapping", path ? `"${path}" has no mapping. Map every entry of the sequence timing.` : "A sequence timing needs a mapping of its entries."),
    incompleteMapping: (path: string) =>
        new AnimationError("IncompleteMapping", `The mapping of "${path}" needs a target and values, as \`[target, values]\`.`),

    // Constructors
    illegalConstructor: (className: string, creator: string) =>
        new AnimationError("IllegalConstructor", isProduction() ? "Illegal constructor" : `Use ${creator} to create a ${className}.`)
};

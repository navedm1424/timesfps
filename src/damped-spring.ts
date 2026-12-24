import {ROUNDING_TOLERANCE} from "./constants.ts";
import type {Offset, Seconds} from "./types.ts";
import {solveMonotone} from "./utils/math.ts";

/** The closed-form motion of one damping regime, as the signed distance from the target. */
interface SpringMotion {
    displacementAt(time: Seconds): number;
    velocityAt(time: Seconds): number;
    /** The first time after `after` at which the velocity is 0, if there's one. */
    nextTurningTime(after: Seconds): Seconds | undefined;
    /** The first time after `after` at which the acceleration is 0, if there's one. */
    nextInflectionTime(after: Seconds): Seconds | undefined;
}

const startDisplacement = -1;

/** Swings around the target with a shrinking amplitude. */
class UnderdampedMotion implements SpringMotion {
    readonly #decayRate: number;
    readonly #frequency: number;
    readonly #cosineAmount: number;
    readonly #sineAmount: number;
    /** The velocity is proportional to `cos(frequency·t + velocityPhase)`. */
    readonly #velocityPhase: number;
    /** The acceleration is proportional to `cos(frequency·t + accelerationPhase)`: each derivative of a decaying cosine is one shifted back by `atan2(frequency, decayRate)`. */
    readonly #accelerationPhase: number;

    constructor(naturalFrequency: number, dampingRatio: number, initialVelocity: number) {
        this.#decayRate = dampingRatio * naturalFrequency;
        this.#frequency = naturalFrequency * Math.sqrt(1 - dampingRatio * dampingRatio);
        this.#cosineAmount = startDisplacement;
        this.#sineAmount = (initialVelocity + this.#decayRate * startDisplacement) / this.#frequency;
        this.#velocityPhase = Math.atan2(this.#velocitySineAmount(), this.#velocityCosineAmount());
        this.#accelerationPhase = this.#velocityPhase - Math.atan2(this.#frequency, this.#decayRate);
    }

    displacementAt(time: Seconds): number {
        const angle = this.#frequency * time;
        return Math.exp(-this.#decayRate * time) * (this.#cosineAmount * Math.cos(angle) + this.#sineAmount * Math.sin(angle));
    }

    velocityAt(time: Seconds): number {
        const angle = this.#frequency * time;
        return Math.exp(-this.#decayRate * time) * (this.#velocityCosineAmount() * Math.cos(angle) - this.#velocitySineAmount() * Math.sin(angle));
    }

    nextTurningTime(after: Seconds): Seconds {
        return this.#nextZeroTime(this.#velocityPhase, after);
    }

    nextInflectionTime(after: Seconds): Seconds {
        return this.#nextZeroTime(this.#accelerationPhase, after);
    }

    /** The first time after `after` at which `cos(frequency·t + phase)` is 0. */
    #nextZeroTime(phase: number, after: Seconds): Seconds {
        const halfPeriod = Math.PI / this.#frequency;
        const zerosBefore = Math.floor((this.#frequency * after + phase - Math.PI / 2) / Math.PI);
        let time = (Math.PI / 2 - phase + (zerosBefore + 1) * Math.PI) / this.#frequency;
        while (time <= after + halfPeriod * ROUNDING_TOLERANCE) time += halfPeriod;
        return time;
    }

    #velocityCosineAmount(): number {
        return this.#sineAmount * this.#frequency - this.#decayRate * this.#cosineAmount;
    }

    #velocitySineAmount(): number {
        return this.#cosineAmount * this.#frequency + this.#decayRate * this.#sineAmount;
    }
}

/** The fastest approach that doesn't swing past the target, unless pushed. */
class CriticallyDampedMotion implements SpringMotion {
    readonly #naturalFrequency: number;
    readonly #linearAmount: number;

    constructor(naturalFrequency: number, initialVelocity: number) {
        this.#naturalFrequency = naturalFrequency;
        this.#linearAmount = initialVelocity + naturalFrequency * startDisplacement;
    }

    displacementAt(time: Seconds): number {
        return Math.exp(-this.#naturalFrequency * time) * (startDisplacement + this.#linearAmount * time);
    }

    velocityAt(time: Seconds): number {
        const displacementFactor = startDisplacement + this.#linearAmount * time;
        return Math.exp(-this.#naturalFrequency * time) * (this.#linearAmount - this.#naturalFrequency * displacementFactor);
    }

    nextTurningTime(after: Seconds): Seconds | undefined {
        return this.#nextZeroTime(1, after);
    }

    nextInflectionTime(after: Seconds): Seconds | undefined {
        return this.#nextZeroTime(2, after);
    }

    /** The first time after `after` at which the derivative of the given order, `(−ω)ⁿ·e^(−ω·t)·(startDisplacement + linearAmount·t − n·linearAmount/ω)`, is 0, if there's one. */
    #nextZeroTime(order: 1 | 2, after: Seconds): Seconds | undefined {
        if (this.#linearAmount === 0) return undefined;
        const time = (order * this.#linearAmount - this.#naturalFrequency * startDisplacement) / (this.#naturalFrequency * this.#linearAmount);
        return time > after ? time : undefined;
    }
}

/** Creeps towards the target as the sum of a slow and a fast decay. */
class OverdampedMotion implements SpringMotion {
    readonly #slowRate: number;
    readonly #fastRate: number;
    readonly #slowAmount: number;
    readonly #fastAmount: number;
    /** How soon after `after` a turning or inflection time is only rounding noise, a billionth of the motion's time scale. */
    readonly #negligibleTime: Seconds;

    constructor(naturalFrequency: number, dampingRatio: number, initialVelocity: number) {
        this.#negligibleTime = ROUNDING_TOLERANCE / naturalFrequency;
        const spread = naturalFrequency * Math.sqrt(dampingRatio * dampingRatio - 1);
        this.#slowRate = -dampingRatio * naturalFrequency + spread;
        this.#fastRate = -dampingRatio * naturalFrequency - spread;
        this.#slowAmount = (initialVelocity - this.#fastRate * startDisplacement) / (this.#slowRate - this.#fastRate);
        this.#fastAmount = startDisplacement - this.#slowAmount;
    }

    displacementAt(time: Seconds): number {
        return this.#slowAmount * Math.exp(this.#slowRate * time) + this.#fastAmount * Math.exp(this.#fastRate * time);
    }

    velocityAt(time: Seconds): number {
        return this.#slowAmount * this.#slowRate * Math.exp(this.#slowRate * time) + this.#fastAmount * this.#fastRate * Math.exp(this.#fastRate * time);
    }

    nextTurningTime(after: Seconds): Seconds | undefined {
        return this.#nextZeroTime(1, after);
    }

    nextInflectionTime(after: Seconds): Seconds | undefined {
        return this.#nextZeroTime(2, after);
    }

    /** The first time after `after` at which the derivative of the given order, `slowAmount·slowRateⁿ·e^(slowRate·t) + fastAmount·fastRateⁿ·e^(fastRate·t)`, is 0, if there's one. */
    #nextZeroTime(order: 1 | 2, after: Seconds): Seconds | undefined {
        const ratio = -(this.#fastAmount * this.#fastRate ** order) / (this.#slowAmount * this.#slowRate ** order);
        if (!(ratio > 0)) return undefined;
        const time = Math.log(ratio) / (this.#slowRate - this.#fastRate);
        return time > after + this.#negligibleTime ? time : undefined;
    }
}

/** Each time `nextTimeAfter` gives after 0, before `until`, in order. */
function timesBefore(until: Seconds, nextTimeAfter: (after: Seconds) => Seconds | undefined): Seconds[] {
    const times: Seconds[] = [];
    for (let time = nextTimeAfter(0); time !== undefined && time < until; time = nextTimeAfter(time))
        times.push(time);
    return times;
}

/** Apple's mapping: a positive bounce lowers the damping ratio from 1, and a negative one raises it past 1. */
function calcDampingRatio(bounce: number): number {
    return bounce >= 0 ? 1 - bounce : 1 / (1 + bounce);
}

const maxRestingRounds = 16;

/** A mass on a damped spring that starts at offset 0 and is pulled towards 1, in closed form throughout. */
export class DampedSpring {
    readonly #motion: SpringMotion;

    constructor(
        readonly naturalFrequency: number,
        readonly dampingRatio: number,
        readonly initialVelocity: number = 0
    ) {
        if (!(naturalFrequency > 0 && Number.isFinite(naturalFrequency)))
            throw new RangeError(`A spring's natural frequency must be positive, not ${naturalFrequency}.`);
        if (!(dampingRatio > 0 && Number.isFinite(dampingRatio)))
            throw new RangeError(`A spring needs a positive damping ratio to come to rest, not ${dampingRatio}.`);

        this.#motion = dampingRatio < 1 ? new UnderdampedMotion(naturalFrequency, dampingRatio, initialVelocity)
            : dampingRatio === 1 ? new CriticallyDampedMotion(naturalFrequency, initialVelocity)
            : new OverdampedMotion(naturalFrequency, dampingRatio, initialVelocity);
    }

    /** From stiffness, damping and mass, as in `m·x″ = −k·x − c·x′`. */
    static physical(stiffness: number, damping: number, mass: number, initialVelocity: number): DampedSpring {
        return new DampedSpring(Math.sqrt(stiffness / mass), damping / (2 * Math.sqrt(stiffness * mass)), initialVelocity);
    }

    /** Shaped by `bounce`, swinging once, before damping, in `visualDuration`. */
    static visual(visualDuration: Seconds, bounce: number, initialVelocity: number): DampedSpring {
        return new DampedSpring(2 * Math.PI / visualDuration, calcDampingRatio(bounce), initialVelocity);
    }

    /**
     * Shaped by `bounce`, and coming within `restDelta` of its target for good exactly at `duration`.
     * Its rest time shrinks in proportion as its natural frequency grows, except that the velocity, in offset per second, changes meaning with it; a few rounds settle that.
     */
    static restingAt(duration: Seconds, bounce: number, initialVelocity: number, restDelta: Offset): DampedSpring {
        const dampingRatio = calcDampingRatio(bounce);
        const calcNaturalFrequency = (naturalFrequency: number) =>
            new DampedSpring(1, dampingRatio, initialVelocity / naturalFrequency).restTime(restDelta) / duration;

        let naturalFrequency = new DampedSpring(1, dampingRatio).restTime(restDelta) / duration;
        for (let round = 0; round < maxRestingRounds; round++) {
            const next = calcNaturalFrequency(naturalFrequency);
            if (Math.abs(next - naturalFrequency) <= naturalFrequency * 1e-12) break;
            naturalFrequency = next;
        }
        return new DampedSpring(naturalFrequency, dampingRatio, initialVelocity);
    }

    positionAt(time: Seconds): Offset {
        return 1 + this.#motion.displacementAt(time);
    }

    velocityAt(time: Seconds): number {
        return this.#motion.velocityAt(time);
    }

    /** From the equation of motion, `x″ = −ω₀²·x − 2ζω₀·x′`. */
    accelerationAt(time: Seconds): number {
        const {naturalFrequency, dampingRatio} = this;
        return -naturalFrequency * naturalFrequency * this.#motion.displacementAt(time)
            - 2 * dampingRatio * naturalFrequency * this.#motion.velocityAt(time);
    }

    /** The times after 0 at which the velocity is 0, before `until`, in order. */
    turningTimes(until: Seconds): Seconds[] {
        return timesBefore(until, after => this.#motion.nextTurningTime(after));
    }

    /** The times after 0 at which the acceleration is 0, before `until`, in order. */
    inflectionTimes(until: Seconds): Seconds[] {
        return timesBefore(until, after => this.#motion.nextInflectionTime(after));
    }

    /** When the spring comes within `restDelta` of its target for good. */
    restTime(restDelta: Offset): Seconds {
        const displacementAt = (time: Seconds) => this.#motion.displacementAt(time);
        if (Math.abs(displacementAt(0)) <= restDelta) return 0;

        // Between turning times the spring only moves one way, so it enters the rest band once, after the last swing that leaves it.
        let lastSwingOut: Seconds = 0;
        let next = this.#motion.nextTurningTime(lastSwingOut);
        while (next !== undefined && Math.abs(displacementAt(next)) > restDelta) {
            lastSwingOut = next;
            next = this.#motion.nextTurningTime(lastSwingOut);
        }

        let settled = next;
        if (settled === undefined) {
            let reach = Math.PI / this.naturalFrequency;
            while (Math.abs(displacementAt(lastSwingOut + reach)) > restDelta) reach *= 2;
            settled = lastSwingOut + reach;
        }
        const bandEdge = Math.sign(displacementAt(lastSwingOut)) * restDelta;
        return solveMonotone(displacementAt, time => this.#motion.velocityAt(time), bandEdge, lastSwingOut, settled);
    }
}

import type {Frame} from "./spring-recording";

/** Slow enough to interrupt by hand, and bouncy enough for its momentum to show. */
export const slowSpring = {type: "spring", stiffness: 30, damping: 4, mass: 1} as const;

export interface Motion {
    position: number;
    /** In pixels per second. */
    velocity: number;
}

/**
 * Finds the position and velocity the box had at `time`, by least squares, as those whose spring towards `target` passes closest to the frames,
 * which can come before or after `time`. The spring is solved here from its physics, not by Motion.
 */
export function motionAt(time: number, frames: readonly Frame[], target: number): Motion {
    const {stiffness, damping, mass} = slowSpring;
    const decay = damping / (2 * mass);
    const frequency = Math.sqrt(stiffness / mass - decay ** 2);

    // A spring's distance from its target is the sum of what its distance and its velocity at `time` each contribute.
    let distanceSquared = 0, velocitySquared = 0, product = 0, distanceTotal = 0, velocityTotal = 0;
    for (const {time: frameTime, x} of frames) {
        const seconds = (frameTime - time) / 1000;
        const envelope = Math.exp(-decay * seconds);
        const fromVelocity = envelope * Math.sin(frequency * seconds) / frequency;
        const fromDistance = envelope * Math.cos(frequency * seconds) + decay * fromVelocity;
        distanceSquared += fromDistance ** 2;
        velocitySquared += fromVelocity ** 2;
        product += fromDistance * fromVelocity;
        distanceTotal += fromDistance * (x - target);
        velocityTotal += fromVelocity * (x - target);
    }
    const determinant = distanceSquared * velocitySquared - product ** 2;
    return {
        position: target + (distanceTotal * velocitySquared - velocityTotal * product) / determinant,
        velocity: (velocityTotal * distanceSquared - distanceTotal * product) / determinant
    };
}

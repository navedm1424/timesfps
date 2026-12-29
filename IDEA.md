# Conceiving TimesFPS

This document works its way from a simple question, what an animation is, to the design of a function that creates one. In between, it looks at how animations happen in software, how programmers prefer to write them, and what it takes to get from one to the other.

## What is an animation?

Ask anyone what an animation is, and the picture that comes to mind is of something moving. That is how we generally understand animation: something moves.

That something moves within the world, and the language of our world is mathematics. We describe what we see in numbers: where a thing is, how large it is, how far it has turned, how bright it is. When the thing moves, it's one of those numbers that changes.

Technically, then, what moves is a value, and that value belongs to a system of values: a subject, or a target. Within that system, the value is a property.

## The questions an animation answers

To exist, an animation has to answer a number of questions:

- **What is moving?** The property. This is the most important question of all.
- **What does the property belong to?** The subject, or the target.
- **What values does it move through?** Its stops.
- **How does it move?** The easing, or the timing function.
- **When does it move?** Its position, or start time.
- **For how long does it move?** Its duration.
- **What moves it?** The timeline.

## How animations happen in software

### Timelines

In the real world, what moves a value is time. In software, the idea is broader: any number that changes can be a timeline. Time is one such number. Your scroll position is another, and so is the position of your pointer. Map the pointer's position to a value, and you see an animation as you move the pointer.

### Tracks

What maps the timeline to a value is a track. A track belongs to one property of one target, and brings together all the animations of that property. Each animation covers a range of the timeline, and has the stops its value moves through and the timing functions that carry it from one stop to the next.

Whatever plays the animation, call it a player or an engine, reads the timeline's current number, looks it up on the track, and gets the value the property should have at that point.

For this to work, a track can't leave any question open. Every animation on it sits exactly where it belongs: when it moves, for how long, how, and through which stops are all settled.

## How programmers write animations

Is that how a programmer writes animations, though? It isn't. We could design an API that asks for the bare tracks, but writing them by hand would be painful, because it isn't how we think about motion.

Things move in relation to one another. One animation starts when another ends, or halfway through it. A list of elements appears one after the other, each a little later than the last. A group of animations repeats as a whole, inside a larger sequence. On a bare track, each of these relationships becomes a set of absolute positions that the programmer has to calculate, and calculate again whenever a single duration changes.

A programmer wants to describe the relationships. A player needs the absolute answers. Much of what follows is about getting from one to the other.

## The ergonomic layer

This is why animation libraries have a convenience layer: a wide range of utilities that let programmers express animations the way they think about them.

Some of these utilities shape **when something moves, and for how long**. They don't always ask for a direct answer. They ask for something easier to give, and work out the answer from that:

- With a **sequence**, the programmer says where an animation sits relative to another, with reference to either that animation's duration or its own.
- With a **stagger**, a single animation affects many elements, and the programmer says how their start times are spread out.
- With a **spring**, the programmer gives its parameters, and the duration is worked out from them.

Others shape **what moves, and through which values**:

- A **target** can be given as a selector in place of the actual element, simply because it's more ergonomic.
- A value's **stops** can take many forms, such as a single value or an array of values. Given an array, the API can work out the offsets itself, or accept them along with the stops.

None of these utilities exist on a track. They exist for the programmer, and so they have to be resolved before anything can be played.

## Points of customization and extension

Nothing so far is specific to the web. Different platforms have different kinds of targets, those targets have different kinds of properties, and those properties take different kinds of values. A general animation library can't know them all in advance, so the API, the resolution process, and the pipeline as a whole have to be designed to allow for customization.

Some points of extension concern **what is animated**:

- What kinds of targets there are.
- What kinds of properties those targets have.
- What kinds of values those properties take.
- How those values interpolate.

Others concern **what drives the animation**:

- What the timeline is.
- What the easing is, including custom easings.

The rest concern **how the answers are given**, which is to say the ergonomic layer itself:

- How a target is received. For example, as a selector instead of the actual element.
- How the easing is received. For example, as a spring configuration instead of the actual easing function.
- How the position and duration of an animation within a given timeline are received.

## From an ergonomic API to something playable

What the programmer gives us are animation definitions, which can be any arrangement of values, expressed through any number of utilities. What a player needs are tracks. How do we get from one to the other?

The first thing that comes to mind is **grouping**. A track holds every animation of one property on one target, so we have to group by target and property: collect all the definitions that animate the same property on the same target, place them on the same track, and work out how they relate to one another, including where they overlap.

But we can't group what we don't yet know. Before we group, we have to **resolve**:

- **Targets.** Every target has to be known, or there is nothing to group by.
- **Timing.** Every animation needs its duration and its position worked out, or it can't be placed on a track.
- **Delays and staggers.** These affect the position of each animation, and a stagger does so separately for each target.
- **Groups.** There can be sequences, nested sequences, nested repeats, and so on. The duration of each group has to be worked out, along with the position of the group and of every element in it.

Not everything has to be resolved at once, however. Some things are constant and can be settled as soon as a definition is written. Others are dynamic and have to wait. A few can't be settled until the tracks exist. That order gives us the pipeline.

## The pipeline

### 1. Definition

The definition layer resolves whatever is constant, and brings it into a uniform shape. A value's stops, for instance, can be given in several different forms, and every later stage is simpler if it only has to deal with one.

It works on the shape of what it receives, not the meaning. The kinds of properties and values are customizable, so the definition layer doesn't resolve those.

### 2. Resolution

The resolve stage takes care of whatever is dynamic. It strips away the ergonomic utilities and settles the three things that grouping depends on: the targets, when each value moves, and for how long.

It doesn't have to settle how a value moves, because track creation doesn't need to know.

### 3. Track creation

With the targets, positions, and durations in hand, this stage groups the animations by target and property, and places each one on its track.

### 4. Completing the tracks

Once the tracks exist, we can resolve what was left open: any missing values, the stops each animation takes, and its timing function.

This has to wait until after track creation because some of these answers depend on where an animation lands on its track. A missing starting value, for example, can depend on the animation that comes before it, and so can the initial velocity of a spring.

### 5. Transformation

The properties a programmer animates aren't always the ones the platform understands. This stage applies any transformations the properties need, such as combining several values into a single one.

### 6. Assignment

There can be many different engines, and not every engine suits every property. This stage decides which engine animates which property.

### 7. Playback

Each engine receives its tracks, reads the timeline, and plays them.

## Designing an `animate` function

With all of this in mind, let's design the function at the front of the pipeline: one that animates something. I picture it taking three arguments:

```
animate(target, properties, options)
```

1. **The target.** What does the value belong to?
2. **The properties.** Which values move, and through which stops?
3. **The options.** When do the values move, for how long, and how?

### Why three arguments?

An argument doesn't have to answer just one question. A single object can answer many, as the third argument does. So why not go further, and merge the second and third arguments into one, as many libraries do?

The reason is that names can clash. The third argument might have an option called `duration`, which says how long something moves. But a target might also have a property called `duration`, and in a single object the two would collide.

A library made only for the web could live with this, since it knows which properties it's dealing with. We're designing a general and customizable one, where a target can be anything and its properties can have any name.

Hence the separation. The options will never clash with one another, and neither will the names of a target's own properties. A clash is only possible between the two groups, so we keep the two groups apart.

### The third argument depends on the timeline

The shape of the third argument depends heavily on the timeline. Asking when and for how long a value moves means one thing when the animation is driven by time, and quite another when it's driven by scroll position. In the first case, the answers are moments and durations. In the second, they're positions and distances.

The third argument is also where much of the ergonomic layer lives. There are many ways to arrive at the answers it provides, and, like the timeline itself, they are open to extension.

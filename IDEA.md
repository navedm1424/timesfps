# Conceiving TimesFPS

## What is an animation?

What is an animation? Ask someone that question, and the picture that comes to mind is of something moving. It could also be something changing in size or color. What these have in common is a visual change, and that is how we generally understand animation.

The word itself is worth a closer look. "Animate," as an adjective, means "alive." In fact, it comes from the Latin animātus, meaning "filled with breath or life", which traces back to anima, meaning "breath, soul, life", and the Proto-Indo-European root for "to breathe". That's exactly where "animal" comes from. Naturally, it seems that animation is synonymous with life.

Perhaps the way we know something is alive is by seeing whether it changes. Where nothing changes, nothing lives. Stasis signals death. A tree buds, grows, and sheds its leaves; when the seasons pass and nothing about it changes, we say it's dead. An ember brightens and fades; when its glow is gone for good, it's a dead ember. A traffic light turns from red to green; when it no longer changes, it's dead too.

A lack of change isn't always death, though. If you persist in your goals, that's a lack of change, but it isn't death. If you hold firm to your morals, that's a lack of change, but it isn't death. Stability is also reliability. There are fundamental realities that have always been true. The more fundamental something is, the less it changes over time. Then again, if you don't go anywhere with your goals, if you don't fight for your morals, if your stability isn't ultimately bringing about change, that's as good a signal of death as any.

I can't resist a little philosophy now and then. The point is that animations don't pertain to the fundamental truths about something; they have to do with visual, superficial changes.

Let's turn to the mathematical and technical side. Everything that changes does so within the world, and the language of our world is mathematics. We describe what we see in numbers: where a thing is, how large it is, how far it has turned, how bright it is. When the thing changes, so does one of those numbers. Something has to drive that change, and in our world, that something is time. Without time, there's no change. One change can drive another change, such as your hand moving an object it's holding. The original driver is always time.

Put this together with what the word itself tells us, and we arrive at a technical definition of an animation: a value changing, driven by another changing value. That ties in with the traditional definition, too: a rapid sequence of static images, each slightly different from the last, that creates the illusion of movement. What changes is the image, and what drives the change is time.

## The questions an animation answers

A particular animation has to answer five questions:

- **What is changing?** That's the value.
- **When does it change?** The start time.
- **How does it change?** This can include the keyframes the value moves through, the easing, a value expression, or all of these.
- **For how long does it change?** The duration.
- **What drives the change?** The timeline.

## How animations happen in software

### Timelines

Earlier, we established that time is the original driver of change, and that one change can drive another. In software, then, any number that changes can be a timeline. Time is one, and so are your scroll position and the position of your pointer. Map the pointer's position to a value, and you see an animation as you move the pointer. The pointer's position is the timeline in that example.

### Tracks

What maps the timeline to a value is a track. A track belongs to one value, which we'll call its target, and brings together all the animations of that value. Each animation covers a range of the timeline, and tells us how the value changes, through keyframes, timing functions, or value expressions.

Whatever plays the animation, call it a player or an engine, reads the timeline's current number, looks it up on the track, and gets the value the target should have at that point.

For this to work, a track can't leave any question open. Every animation on it sits exactly where it belongs: when its value changes, for how long, and how are all settled.

## How programmers write animations

Is that how a programmer writes animations? We could design an API that asks for the bare tracks, but writing them by hand would be painful, because it isn't how we think about change.

Things change in relation to one another. One value starts changing when another stops, or when another is halfway through its change. A list of elements appears one after the other, each a little later than the last. A group of animations repeats as a whole, inside a larger sequence. On a bare track, each of these relationships becomes a set of absolute positions that the programmer has to calculate, and calculate again whenever a single duration changes.

A programmer wants to describe the relationships; a good API lets them do that. A player needs the absolute answers, and that's what the implementation derives from the programmer's descriptions.

## The ergonomic layer

This is why animation libraries have a convenience layer: a wide range of utilities that let programmers express animations the way they naturally think about change.

Some of these utilities shape **when something changes, and for how long**. They don't always ask for a direct answer. They ask for something easier to give, and work out the answer from that:

- With a **sequence**, the programmer says where an animation sits relative to another, with reference to either that animation's duration or its own.
- With a **stagger**, a single animation affects many targets, and the programmer says how their start times are spread out.
- With a **spring**, the programmer gives its parameters, and the duration and timing function are worked out from them.

Others shape **what changes, and through which values**:

- On the web, a selector can stand in for the actual element, simply because it's more ergonomic.
- A value's **keyframes** can take many forms, such as a single value or an array of values. Given an array, the API can work out the offsets itself, or accept them along with the keyframes.

None of these utilities exist on a track. They exist for the programmer, and so they have to be resolved before anything can be played.

## Points of customization and extension

Usually, a value belongs to a system of values, a subject, the way a property belongs to an element. Different platforms have different kinds of subjects, those subjects have different kinds of properties, and those properties take different kinds of values. A general animation library can't know them all in advance, so the API, the resolution process, and the pipeline as a whole have to be designed to allow for customization.

Some points of extension concern **what is animated**:

- What kinds of subjects there are.
- What kinds of properties those subjects have.
- What kinds of values those properties take.
- How those values interpolate.

Others concern **what drives the change, and how it unfolds**:

- What the timeline is.
- What the easing is, including custom easings.

The rest concern **how the answers are given**, which is to say the ergonomic layer itself:

- How a subject is received. For example, as a selector instead of the actual element.
- How the easing is received. For example, as a spring configuration instead of the actual easing function.
- How the start time and duration of an animation within a given timeline are received.

## From an ergonomic API to something playable

What the programmer gives us are descriptions of animations, which can be arranged in any way, and expressed through any number of utilities. What a player needs are tracks. How do we get from one to the other?

The first thing that comes to mind is **grouping**. A track holds every animation on one target value, so we have to group by target: collect all the descriptions that concern the same target value, place them on the same track, and work out how they relate to one another, including where they overlap.

But we can't group what we don't yet know. Before we group, we have to **resolve**:

- **Targets.** Every target has to be known, or there is nothing to group by. Values from different systems, on different platforms, have to be identified in a uniform way.
- **Timing.** Every animation needs its duration and its start time worked out, or it can't be placed on a track.
- **Delays and staggers.** These affect the start time of each animation, and a stagger does so separately for each target.
- **Groups.** There can be sequences, nested sequences, nested repeats, and so on. The duration of each group has to be worked out, along with the start time of the group and of every element in it.
- **And more.**

Not everything has to be resolved at once, however. Some things are constant and can be settled as soon as a description is written. Others are dynamic and have to wait. A few can't be settled until the tracks exist. That order gives us the pipeline.

## The pipeline

### 1. Description

The description layer resolves whatever is constant, and brings it into a uniform shape. Regardless of the number of ways the API can receive them, there's always a target and at least one of three things: keyframes, easing, and value expression. The arguments can be customized 

It works on the shape of what it receives, not the meaning. The kinds of properties and values are customizable, so the description layer doesn't resolve those.

### 2. Resolution

The resolve stage takes care of whatever is dynamic. It strips away the ergonomic utilities and settles the three things that grouping depends on: the targets, when each value moves, and for how long.

It doesn't have to settle how a value moves, because track creation doesn't need to know.

### 3. Track creation

With the targets, positions, and durations in hand, this stage groups the animations by target and property, and places each one on its track.

### 4. Completing the tracks

Once the tracks exist, we can resolve what was left open: any missing values, the keyframes each animation takes, and its timing function.

This has to wait until after track creation because some of these answers depend on where an animation lands on its track. A missing starting value, for example, can depend on the animation that comes before it, and so can the initial velocity of a spring.

### 5. Transformation

The properties a programmer animates aren't always the ones the platform understands. This stage applies any transformations the properties need, such as combining several values into a single one.

### 6. Assignment

There can be many different engines, and not every engine suits every property. This stage decides which engine animates which property.

### 7. Playback

Each engine receives its tracks, reads the timeline, and plays them.
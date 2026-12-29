# What is an animation?

Ask anyone what an animation is, and the picture that comes to mind is of something moving. That is how we generally understand animation: something moves.

That something moves within the world. So how do we understand the world? How do we read it, how do we translate it? What language does it speak? The language of our world is mathematics: numbers, values. We have assigned a number to everything that moves. What moves, then, is a value, and that value belongs to a subject. An animation is a value that moves.

Things move in relation to one another, and that is often how we describe their motion. A player, on the other hand, needs every answer about that motion already worked out. Much of what follows is about getting from one to the other.

## The questions an animation answers

To exist, an animation has to answer a number of questions:

- **What is moving?** The property. This is the most important question of all.
- **What does the property belong to?** The subject, or the target.
- **What values does the property move through?** Its stops.
- **How does it move?** The easing curve, the motion.
- **What moves the value?** The timeline. In the real world, that's time. In animations on the web, and in software in general, the idea can be broadened to anything that moves a value. It can be the position of your pointer: we map that position to a value, and you see an animation as you move the pointer. It can also be your scroll position.
- **When does the value move?**
- **For how long does it move?** The duration.

## Three arguments

Now, let's design a function that animates something. I picture it taking three arguments:

1. **The target.** What does the value belong to?
2. **The property values.** What moves? Which property's value is changing, and what stops does that value go through?
3. **The one that answers several questions at once.** When does the value move, for how long, and how?

### Why three?

Why not one argument for each question? A single object can answer many questions. Why not merge the second and third arguments, then, as many libraries do?

It comes down to how objects work in programming. Names can clash. The third argument might have an option called `duration`, which answers how long something moves. But the target might also have a property called `duration`, and in a single object the two would collide.

Hence the separation. The options that describe when and for how long something moves will never clash with one another, and neither will the names of a target's own properties. A clash is only possible between the two groups.

### The third argument depends on the timeline

The shape of the third argument, meaning how the API receives its answers, depends heavily on the timeline. Asking a user when and for how long a value moves is very different when the animation is driven by scroll position than when it is driven by the document timeline, which is time itself.

## The ergonomic layer

On top of these three arguments, there is room for a convenience layer: a wide range of ergonomic utilities.

For example, the API could accept a selector in place of the actual target, simply because it's more ergonomic. It could also accept a value's stops in many different forms: a single value, or an array of values. Given an array, it could work out the offsets itself, or accept them along with the stops.

These utilities also shape how we ask when something moves and for how long. We don't always ask the user for direct answers. We give them options, and work out the answers from those:

- With a spring, the user gives us its parameters, and we work out the duration.
- With a sequence, the user tells us where an animation sits relative to another, with reference to either that animation's duration or its own.

If we stripped all of these utilities away, we would be left with an API that asks the user for the track itself. But that isn't really how things work. Things move in relation to one another. That is why these utilities exist, and why they have to be resolved.

## From definitions to tracks

How do we turn all of this into something we can hand to a player, or an engine: the thing that reads the timeline's value and maps it to a track?

A player needs a target, the properties to animate, and the tracks associated with those properties. A track brings together all the animations of one property on one target, with every answer worked out. Each animation sits exactly where it belongs: when it moves, for how long, how, and through which stops are all settled.

What we have instead are animation definitions, which can be any arrangement of values, expressed through any number of convenience utilities. Getting from these definitions to tracks takes a lot of work.

The first thing that comes to mind is grouping. We have to group by target and property: collect every definition that animates the same property on the same target, and place them all on the same track. We also have to work out how they relate to one another, including where they overlap.

So there is a track creation stage in the middle, and a lot has to be worked out before it can do its job:

- **Groups.** There can be sequences, nested sequences, nested repeats, and so on. These are all essentially ergonomic utilities. The duration of each group has to be worked out, along with the position of the group and of every element in it.
- **Timing.** In fact, every animation needs its duration and its position, meaning its start time, worked out.
- **Delays and staggering.** A single animation can affect many elements, which calls for staggering. The utilities for delays and staggers have to be worked out too.
- **Targets.** Every target has to be known before we create the tracks.

This suggests another stage before track creation. Let's call it the resolve stage. The definition layer passes its output to the resolve stage, which strips away the ergonomic utilities and resolves a great deal along the way. The definition layer can resolve a lot by itself, too. More on that below.

## Points of extension

Much of this is customizable, so the API, the workflow, the resolution process, and the pipeline as a whole have to be designed to allow for it. Among the points of extension are:

- What the timeline is.
- What the easing is, including custom easings.
- What kinds of targets there are.
- What kinds of properties those targets have.
- What kinds of values those properties take.
- How those values interpolate.
- How we receive a target. For example, as a selector instead of the actual element.
- How we receive the easing. For example, as a spring configuration instead of the actual easing function.
- How we receive the position and duration of an animation within a given timeline.

There are, then, many ways to arrive at the answers the third argument provides: when the value moves, for how long, and how.

## The pipeline

### Definition

The definition layer resolves whatever is constant. The kinds of properties and values we accept are customizable, so it doesn't resolve those. What it does resolve is the shape we receive them in. A value's stops, for instance, can be given in several different forms, and the definition layer can bring them all into one uniform shape.

### Resolution

The resolve stage works out the targets, when each value moves, and for how long. It doesn't have to specify how a value moves (the easing function), because track creation doesn't need to know.

### Track creation

The track creation stage needs the targets, when they move, and for how long. With those in hand, it can create the tracks.

### After track creation

Once the tracks exist, we can resolve any missing values, along with how each value moves: its easing function and the stops it takes. This can wait until after track creation because a missing value, or the velocity of a spring, can depend on where the animation eventually lands on the track.

### Assignment

Then there is the assignment stage, though there may be a better name for it. This is where we can combine different values into a single value, apply those transformations, or decide which engine animates a given property, since there can be many different engines.

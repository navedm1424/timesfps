What is an animation? Ask anybody, and the picture that comes to mind is of something moving. That's our general understanding of an animation: something moves.

Something moves inside the world. So how do we understand the world? How do we translate it, how do we read it? What is its language? The language of our world is mathematics: numbers, values. We have assigned a number to anything that moves. What moves is a value, and that value belongs to a subject.

An animation has to answer quite a few questions:
- What's moving? This is the most important question. That's the property.
- What does the property belong to? That's the subject, or the target.
- What stops does the property take? What values does it move through?
- How does it move? That's the easing curve, the motion.
- What moves the value? That's the timeline. In the real world, it's time. When we talk about animations on the web, or in software in general, this can be broadened: it can be anything that moves a value. It can be where your pointer is: we map the position of your pointer to a value, and you see an animation when you move your pointer. It can be your scroll position.
- When does the value move?
- For how long does it move? That's the duration.

An animation has to answer all of these in order to exist. Now, let's design a function that animates something. What I can picture is three arguments:
1. The subject: what does the value belong to?
2. The property values: what moves? Which property's value is changing, and what stops does that value go through?
3. The one that answers many questions: when does the value move, for how long does it move, and how does it move?

Why three arguments, and not one for each question? It basically comes down to how objects work in programming: one object can answer many questions. Then why aren't the second and third arguments one argument? Many libraries take that approach. But that, too, has to do with how objects work: names can overlap. To answer the question of how long something moves, which we call the duration, there can be an option called `duration`. But the subject can have a property called `duration` as well, and in a single object the two would collide. Hence the separation. Within the third argument, the names of the things that answer the questions (when something moves, for how long it moves) would never overlap with each other. Within the second, the names of a subject's different properties certainly wouldn't either. It's only between the two that there can be an overlap.

So we have these three arguments. How the API receives the answers in the third one, its shape, depends a lot on what the timeline is. If you're animating with scroll position, the way you'd ask a user when and for how long their value moves would be very different from how you'd ask the same questions if you were animating with the document timeline (time itself).

Three arguments, and on top of them there can be a lot of ergonomic utilities, a convenience layer. For example, you could take the selector of a target instead of the actual target, just because it's more ergonomic, and there can be many things like that. You could take the stops of the value in many different forms: a single value, or an array of values. With an array of values, you could work out the offsets yourself, or you could take the offsets along with the stops.

How do you take this form to something you can give to a player, an engine: the thing that actually reads the value of the timeline and maps it to a track? A player needs a target, the properties that are to be animated, and the tracks associated with those properties.

What we have, though, can be any arrangement of values, with many, many convenience utilities in the API. We have to take these descriptions, these animation definitions, to tracks, and there are many things we need to do to get there.

Take the questions I listed about when something moves and for how long. We don't always ask the user to give us direct answers to them. We give them options. They can give us spring parameters, and we work out the duration from those. With a sequence API, we ask the user where and when an animation moves relative to another animation, with reference to that animation's duration or its own. We give the user these options, and we work out the values, the answers.

In a track, all of these answers are worked out. Every animation is situated where it needs to be situated: when it moves, for how long it moves, how it moves, and the stops its value takes. Every single thing.

So we have to take it from this form to that form, and there can be many things involved. One that immediately comes to mind is grouping. We have to group by target and property: collect all of the animation definitions that animate the same property on the same target, and put them on the same track. We also have to work out how they relate to each other, the overlaps and everything.

So there is this track creation stage in the middle, but it needs a lot before it can do its job, especially when there are groups. Sometimes we have sequences, nested sequences, nested repeats, and so on. All of these are basically ergonomic utilities, and we have to work them out.

If we stripped away all of the ergonomic utilities, we'd have an API that asks the user for the track itself. But that's not really how things work. Things move in relation to one another, hence these utilities, and hence the work of resolving them.

If there are groups, the duration of each group needs to be worked out before the track creation stage, and so do the positions of each group and each element in it. In fact, the durations, positions and start times of every animation need to be worked out before then.

There can be utilities for delays and for staggering. One animation can affect many elements, so there has to be a stagger, and the utilities for it need to be worked out too. And the targets, all of the targets, need to be worked out before we create the tracks.

So it seems there is a stage before the track creation stage. Let's call it the resolve stage. We have the definition layer, and we give its output to the resolve stage, which resolves many things and strips away the ergonomic utilities. The definition layer can also resolve a lot of things itself.

There are also many things we are making customizable, such as the timeline, the kinds of targets, and the kinds of properties those targets have. These are all points of extension. The easing is another: we can take a custom easing. A lot is customizable here, so we have to design the API, the workflow, the whole resolution process, the whole pipeline, in a way that allows for these customizations.

Many things can be customized:
- What is the timeline?
- What is the easing?
- What kinds of targets are there?
- What kinds of properties do those targets have?
- What kinds of values do those properties take?
- How do those values interpolate?
- How many ways can we receive a target? For example, we can take a selector instead of the actual element.
- How do we receive the easing? For example, we can take a spring configuration instead of the actual easing function.
- How do we receive the position and duration of an animation inside a given timeline?

So there are many ways we can determine what the third argument answers: when the value moves, for how long it moves, and how it moves.

The definition layer resolves the things that are constant. The kinds of properties and the kinds of values we take are customizable, so it doesn't resolve those, but it does resolve the shape we take them in. We talked about the different ways we can take the value stops: the definition layer can bring those different forms to one uniform shape.

The resolve stage resolves the targets, when the value moves, and for how long it moves. It doesn't have to specify how something moves (the easing function), because the track creation stage doesn't need that. It needs the targets, when they move, and for how long they move. With those, the track creation stage can actually create the tracks.

After that, we can resolve the missing values, if there are any, and how the value moves: the easing function and the stops it takes. All of those can be resolved after the track creation stage. Because a missing value and the velocity of a spring can depend on where the animation eventually lands on the track.

Then there is the assignment stage (there may be a better name, I don't know). This is where we can combine different values into a single value, make those transformations, or decide which engine animates a given property, because there can be many different engines.

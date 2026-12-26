# TimesFPS

The spec for the whole library, for the people who work on it.

## Purpose

### Why it exists

Springs are a crucial part of animation. It's a shame, then, that the web gives you no good way to run them natively, and you have to reach for JavaScript instead. You can approximate a spring with CSS's `linear()`, but the motion isn't fluid, and CSS alone can't interrupt it without losing the spring's momentum.

Then it occurred to me that a good native solution was possible after all: a spline of cubic Bézier easings. I sketched a few diagrams in a rough notebook and thought through the logic, and it made sense. So I got onto my laptop and started implementing it, and it worked.

Along the way, I kept noticing other things that are perfectly possible with the Web Animations API (WAAPI), but that it doesn't make easy: sequencing and orchestration, repeat delays, mirrored repeats. Each of them takes painful keyframe calculations.

That's why TimesFPS exists. It's native-first, and it takes the pain out of what the platform can already do.

### How it compares

There are great animation libraries out there already, and they have many of these advanced features. The biggest difference is how much of the work they hand to the browser.

- **Motion** is a hybrid. It runs many animations natively, including springs and sequences, and falls back to JavaScript for the rest. The same feature can be native in one case and not in another.
- **GSAP** runs its animations in JavaScript, updating them on every frame.
- **Anime.js** is built around a JavaScript engine, with a lighter WAAPI version alongside it that covers fewer features.

This matters because an animation driven by JavaScript shares the main thread with everything else on the page, so it can stutter when the page is busy. A native animation can be hardware-accelerated and stay smooth, as long as it animates something the browser can composite, such as `transform` or `opacity`.

**TimesFPS differs in three ways:**

- **Native is the rule.** If WAAPI can do it, TimesFPS does it with WAAPI, every time. A custom JavaScript engine covers only what WAAPI can't.
- **Springs are real curves.** Motion and Anime.js approximate a spring with straight segments, using `linear()`. TimesFPS fits it with a spline of cubic Béziers, so the motion stays fluid.
- **Sequences can be arranged more precisely.** An entry's position can combine part of its own duration, part of another entry's and a fixed time, so you can even align two entries by their centers. GSAP's position syntax takes one offset at a time.

### Who it serves

TimesFPS serves four kinds of people. These are roles, so one person can hold several.

| Persona | Who they are | What they need |
|---|---|---|
| **End user** | Uses the library in their own code | An intuitive API they can start using from the README alone, whether they're new to animation or moving from another library |
| **Extender** | Builds on the library: adds capabilities, writes plugins, or wraps it in another tool | Stable extension points that are as easy to use as the public API |
| **Library developer** | Works on the library itself, as a contributor, maintainer or reviewer | Readable, consistent code, with tests that let them change it with confidence |
| **Operator** | Runs software built with the library in production, without touching its API | Errors that say what went wrong and how to fix it, without needing to know the library |

Extenders and library developers are also how the library grows, so making their work easy pays off for everyone.

#### What everyone needs

- **Performance.** Animations run predictably, without jank.
- **Footprint.** You download only the parts you use, the size never grows without a stated reason, and nothing leaks memory.
- **Stable versioning.** Upgrading doesn't break production.

#### When their needs conflict

When needs conflict, **the end user comes first, then the extender, then the library developer.** The operator's needs rarely compete with theirs, because clear errors help everyone.

## Scope

**TimesFPS is for animations that run on a native timeline.** A timeline is what moves an animation forward, and it's what decides which animations are in scope.

### In scope

Any animation that runs on a native timeline is in scope. The platform has two kinds right now:

- **The document timeline,** where time moves the animation.
- **The scroll or view timeline,** where scrolling does.

Animations like these can be precomputed: the whole motion is known up front, and the timeline only decides how far along it is.

How the animation is played doesn't change this. WAAPI plays everything it can. What it can't animate, such as an SVG's `viewBox`, a JavaScript engine plays on the same timelines, in the same way.

**Targets can be anything, and one sequence can mix them.** A Three.js object can move in the same sequence as elements on the page. WAAPI can only animate elements, so the JavaScript engine plays the rest. Without this, sequences would be incomplete.

### Out of scope

Any animation that needs a timeline the platform doesn't have is out of scope. An animation steered by the pointer is one example, because there's no native timeline that follows the pointer.

What counts is what moves the animation, not what starts it. An animation that starts on a press or a hover but then runs on time is in scope.

**TimesFPS describes motion and plays it.** You design an animation or a sequence, and it runs it on WAAPI or the JavaScript engine. Working out *what* should move and *when*, by watching the page or keeping track of elements, belongs to systems built on top.

Layout animations are one example. Noticing that the layout changed, matching the element that left with the one that replaced it, and handling nested elements all belong to such a system. It then calls TimesFPS to play the motion.

### When the platform changes

The scope follows the platform. **If a new native timeline arrives, the animations that run on it come into scope.** If there's a native pointer timeline tomorrow, pointer-steered animations belong here too.

## Concepts

You describe motion with a **definition**, and playing it gives you a **playback**. *When* things move is a **timing**, which knows nothing about *what* moves, so one timing can serve many definitions.

| | Animation | Sequence |
|---|---|---|
| **Timing** | How one motion unfolds in time | How several motions are arranged in time |
| **Definition** | What moves, through which values, and with what timing | Several definitions, arranged in time |

### Definitions

- **Definition:** a reusable description of motion. It names its targets, so you reuse it by playing it again, not by pointing it at something else.
- **Animation definition:** any number of properties, on one or more targets, moving through values on the same easing.
- **Sequence definition:** several definitions played as one. It can contain other sequences.
- **Target:** what a definition animates. It can be anything, not only an element on the page.
- **Value:** what a property is at some point in the motion. A start or end you leave out is the **value underneath**, which is what the property would be without the animation.

### Timing

- **Easing:** how something moves from one value to the next. A spring is an easing.
- **Transition:** anything that a duration and an easing can be worked out from.
- **Repeat:** playing the motion again after its first run. It can start over, play backwards every other time (**reverse**), or swap its values every other time (**mirror**), which keeps the easing running forwards.
- **Stagger:** how delays differ between the targets of one animation definition.
- **Animation timing:** a transition, with its delay and repeats.
- **Sequence timing:** several timings, and the position of each.

### Sequences

- **Entry:** one item in a sequence, with a position and, optionally, a name that later positions can refer to.
- **Position:** where an entry starts within its sequence.

### Playback

- **Playback:** a definition being played. It's what you play, pause, reverse and seek.
- **Timeline:** what moves a playback forward, such as time passing or the page scrolling.

## Behavior

These are the defaults, as seen from the outside.

### Defining

- **One easing per animation definition.** Giving properties different easings in one call makes a sequence, with one animation definition for each easing.

### Playing

- **Every play is a separate playback,** even of the same definition.
- **Targets and left-out values are worked out on each play, then fixed.** What changes on the page before a play counts. What changes during it doesn't: a new element that matches stays still, and a start value stays what it was.
- **Reverse retraces the motion.** The playback turns around on the spot and goes back exactly the way it came, even with a spring.

### What a property shows

| When | What shows |
|---|---|
| Before its first animation, including any delay | That animation's start value, or an older playback's animation if one already shows there |
| In a gap between two of its animations in a sequence | The earlier one's final value |
| After its last animation | That animation's final value |

The playback **holds** these values, so ordinary styles don't show through until it's cancelled.

### When animations overlap

When two animations move the same property of the same target, **the later one covers the earlier one, but doesn't stop it.** The earlier one keeps running underneath, and its other properties still show.

It's covered only once the later one's delay ends. **During the delay, the earlier one stays visible.**

- **In one sequence,** if the later one ends first, the earlier one shows again, wherever it is by then.
- **In separate playbacks,** if the later one ends first, it holds its final value. If you cancel it, the earlier one shows again, wherever it is by then.

Once a finished playback is fully covered by later finished ones, it's gone for good, and cancelling those doesn't bring it back.

### How the later one starts

This is what happens when its delay ends, or straight away if it has none:

| Start value | Where it starts | Speed |
|---|---|---|
| **Left out** | At the value the earlier one has by then | The speed the earlier one has by then, if its easing takes an initial velocity |
| **Given** | Jumps to that value | At rest |

An initial velocity you give yourself always wins.

The value and speed "by then" are worked out when you play the later one. If the earlier one is paused or moved to another time during the delay, they don't change, so the later one can start with a jump.

### When something is wrong

- **Errors come as early as they can be known:** when you define the motion if possible, otherwise when you play it.
- **A target that matches nothing isn't an error.** The animation does nothing.

## Design

Playing a definition takes it through a fixed series of stages, and an engine then makes the motion happen. The stages aren't tied to a platform or an engine, so either can be added without redesigning them.

### The parts

- **Definitions** are the contract for what goes into the stages. They're the most abstract and stable part, and work with any platform, engine or set of easings.
- **The stages** turn a definition into motion.
- **Easing presets** are kept outside definitions, because they change often.
- **Platforms** say what can be animated: which targets they accept, how those are found, and which values they take.
- **Engines** play the result. They're separate from both definitions and platforms.

### From definition to motion

| Stage | What it does | What comes out |
|---|---|---|
| **Define** | Checks what was written and puts it in one standard form | A definition |
| **Resolve** | Finds targets, and works out delays, durations, easings and start times | A plan |
| **Compose** | Gathers everything that animates the same property of the same target, and fills in left-out values | Tracks, one per target and property |
| **Assign** | Decides which engine plays each track | Tracks matched to engines |
| **Play** | Has each engine play its tracks | A playback |

- **A plan keeps the sequence's shape.** It's a tree, because a flat list would lose which entries repeat or ease together.
- **Left-out values wait for Compose,** because the value underneath may come from another animation.

### Definitions

- **The form can change, but nothing is lost.** Repeats and values are put in a consistent form, for example. Anything that has to be derived, such as a spring's duration, waits for Resolve.
- **Nothing is looked up early.** Targets aren't found and positions stay relative, so one definition can be played many times as the page changes.
- **There's one kind of sequence definition,** whether it's built entry by entry or from a sequence timing.
- **Builders never change.** Each `add` returns a new one, so two sequences can branch from the same start.

### What's built

Define is built. The other stages and the JavaScript engine are designed but not yet built in this form.

## Alternatives considered

### Functions that play what they create

`createAnimation` and `sequence` could have started playing as soon as they were called, with an option to turn that off. Instead, they only create a definition, and `animate` plays it.

- **Reuse needs no care.** A definition is never playing, paused or finished. You can play it many times, and nest it in as many sequences as you like. Something that is already playing has a state and a place in time, so each use would need a fresh copy.
- **It's always clear what plays.** Creating never starts anything, so there's no autoplay to remember to turn off before nesting or saving something for later.
- **The simple case stays short.** `animate` also takes an animation's arguments directly, so a one-off animation is still a single call.

The cost is one more idea to learn: a definition is separate from its playback.

### A sequence written as one array

A sequence could have been a plain array of entries, as in Motion. Instead, it's built one `add` at a time, so TypeScript knows what's already in the sequence at every step.

- **Positions only accept names that exist.** An entry can be placed relative to any named entry before it, and the editor suggests those names. A misspelled name, or one that comes later, is an error as you type.
- **Reordering is safe.** Move an entry above the one it's positioned against, and it's an error straight away, not a sequence that quietly plays wrong.
- **Arrays make this much harder to offer.** All the entries are written at once, so checking each one against those before it takes convoluted types, and gives poorer suggestions and errors.
- **Entries are easier to write and read.** In an array, each entry is a nested bundle of targets, values and options. With `add`, each one is an ordinary call.

### Stopping overlapped animations, or keeping them forever

When a new animation overlaps an older one on the same property, it could have stopped the older one. Or every older one could have been kept for good, to show again whenever the newer one is cancelled. Instead, TimesFPS does what the browser does by default, which sits between the two. The exact rules are under [When animations overlap](#when-animations-overlap).

- **It works the way the browser does.** If you know which animation shows when several overlap in the browser, and when a finished one is dropped, you know it here.
- **Native and JavaScript-driven animations agree.** How an animation is played never changes what happens when it's overlapped.
- **Finished animations don't pile up in memory,** as they would if all of them were kept.
- **A sequence covers the other case.** If you want the older animation to show again when the newer one ends, put both in one sequence, where neither gets dropped.

The cost is that it may surprise people coming from Motion, where the older one stops.

### Copying another library's position syntax

Libraries disagree on what the same marks mean: `<` is the start of the previous animation in GSAP and Motion, but its end in Anime.js. So instead of copying one of them whole, TimesFPS keeps what's familiar and gives each mark one consistent meaning.

- **Two marks are a bigger jump than one.** `<` and `>` go to the start and end of the previous entry. `<<` goes all the way to the start of the sequence, and `>>` to the end of everything so far.
- **Without a mark, a position counts from the end of the previous entry,** because that's how people usually think of a sequence: one thing after another.
- **A plain number is a time from the start of the sequence.** It could have counted from the previous entry as well, but GSAP, Motion and Anime.js all use it this way, so people already expect it.

The cost is that `<` and `<<` mean something else to people coming from Anime.js.

## Constraints

Some of these are imposed on the library and some are chosen. Everything in it has to respect them either way.

### Where it runs

- **In the browser only.** Server-side use isn't supported.
- **Current browsers.** Every version of Chrome, Edge, Firefox and Safari released in the last 30 months is supported, on desktop and mobile. Anything older isn't. That's how long Baseline waits before it calls a feature widely available.

### How it's built

- **WAAPI before JavaScript.** Laborious keyframe calculation is never a reason to fall back to the JavaScript engine. Only something WAAPI can't possibly do is.
- **TypeScript.** The library is written in TypeScript.
- **No third-party dependencies.**
- **Framework-agnostic core.** It doesn't rely on any framework.
- **Tree-shakable.** An app bundles only the parts it uses.

### Performance

The target is 120 FPS, and the minimum is 60 FPS.

### Packaging

- **`package.json`** is the source of truth for the module format, the license and what's published.
- **`tsconfig.json`** is the source of truth for the TypeScript settings, including the JavaScript version the library compiles to.

## Acceptance

**Every promise in this spec that a test can check has an automated test,** run in each supported browser wherever the browser affects the result. The rest is checked like this:

| Promise | How it's checked |
|---|---|
| **Native first** | Every case the JavaScript engine plays is listed with the reason WAAPI can't. A case without a reason is a bug. |
| **Springs** | The fitted curve never strays by more than 0.1% of the distance travelled from the spring, once that's adjusted to end exactly on its final value. A person also checks them in a real browser. |
| **Ease of use** | A newcomer builds a small sequence, and someone who knows GSAP or Motion moves one of their animations over. Both use only the README. |
| **Clear errors** | Someone who doesn't know the library can read each message and say what to change. |
| **Performance** | With 100 elements moving at once, a mid-range phone holds at least 60 FPS and a 120 Hz laptop holds 120 FPS. |
| **Size** | Every release records what TimesFPS adds to an app with one simple animation, and to one that uses everything. The release notes explain any increase. |
| **Upgrades, from 1.0** | Only a major version can break the public API or the extension points, and its release notes give migration steps. |

## Open questions

- **Reduced motion.** Should the library respect the user's preference itself, or leave that to the caller?
- **Reusable timing objects.** Are they worth keeping, now that timing can also be given as plain options? A sequence timing lets one arrangement be reused with different targets, values and platforms. An animation timing adds less, because a plain options object can already be shared.
- **Size limit.** What's the most TimesFPS may add to an app? The number should come from real measurements.

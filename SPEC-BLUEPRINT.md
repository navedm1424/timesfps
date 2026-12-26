# Spec blueprint

A guide to writing a `SPEC.md` for any project.

A spec says what must be true of the project, how it works, and why. Someone new to it should be able to read the spec, predict what the project does, and change it without breaking a promise it makes.

## Sections

Each section relies only on the ones before it. Fold small ones together, split large ones, and leave out any that have nothing to say.

### 1. Purpose

What problem does this solve, and for whom? If it serves several audiences, whose needs come first when they conflict?

### 2. Scope

What does it aim for, and what does it deliberately leave out?

### 3. Concepts

Which ideas and terms does everything else rely on, and how do they relate?

### 4. Behavior

What does it do, as seen from the outside? What happens at its limits, and when something goes wrong?

### 5. Design

What are its parts, and how do they work together? Why this way?

### 6. Alternatives considered

Which other approaches were weighed, and why was each one turned down?

### 7. Constraints

What does it have to live with that it didn't choose?

### 8. Acceptance

How do we know it does what this spec says?

### 9. Open questions

What is still undecided, and what depends on the answer?

## Writing it

- **Be exact.** A goal or rule that nothing could violate says nothing.
- **Say it once.** Give each fact one home, and refer to it from elsewhere.
- **Give the reason** wherever a choice might surprise the reader.
- **Separate promises from implementation.** Make clear what can be relied on and what may change.
- **Make it easy to scan.** Someone looking for one answer shouldn't have to read the rest.

This is the definition layer of TimesFPS. It houses an abstracted version of the public API surface that the user will interact with. It abstracts out the type of targets and values. The main entry point is `createDefinitionAPI`, which takes a type argument that gives us the target types, autocompletion for the properties of the target type, and the corresponding value types. It returns two factories: one creates an animation definition and the other creates a builder for a sequence definition.

A platform can provide the type argument and it'll get the two factories that'll work with their target and value types.

The definition layer also abstracts out the easing presets which it takes from a registry inside the codebase.

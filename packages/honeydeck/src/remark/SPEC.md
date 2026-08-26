# Honeydeck Remark Transform Specification

> Observable behavior for title extraction, timeline annotation, and code highlighting transforms.

## H1 Extraction

Honeydeck extracts the first `h1` from each slide so layouts can position the title independently from body content.

Behavior:

- The first `h1` is removed from the slide body and is not rendered as part of `children`.
- The plain-text content of the `h1` (ignoring inline Markdown syntax) is stored as `vfile.data.title` for runtime metadata.
- The full rich content of the `h1` — including inline Markdown emphasis, links, code, and custom React components — is preserved so layouts can render it as a React node.
- Custom components used in the title are resolved with the same imports available to the slide body.
- Timeline-consuming components (for example `<Reveal>`) in the title are not assigned slide timeline steps; titles should not participate in the step timeline.
- Slides without an `h1` produce an empty title.



## Timeline Step Annotation

Honeydeck's remark pipeline assigns slide-local timeline metadata to built-in components before MDX is compiled.

Behavior:

- `<Reveal>` consumes one timeline step in document order and receives an internal `at` prop for runtime visibility. Author-authored `at` on `<Reveal>` is a compile error; use `<RevealWith at={n}>` for same-step synchronization.
- `<RevealGroup>` consumes one step per meaningful direct child/list item, including nested timeline gaps, and receives internal `at`/target metadata for runtime visibility. Author-authored `at` on `<RevealGroup>` is a compile error; use `<RevealWith at={n}>` for same-step synchronization.
- `<RevealWith>` consumes no timeline steps. It receives an internal resolved `at` prop based on either a same-slide `<Reveal name="...">` target or a literal numeric `at={n}` target.
- Named reveal targets are slide-local. Duplicate `<Reveal name="...">` values on the same slide are compile errors; reuse across slides is allowed.
- `<RevealWith target="...">` supports forward references to named reveals anywhere on the same slide.
- `<RevealWith>` requires exactly one of `target` or `at`; both and neither are compile errors.
- `Reveal` `name`, `RevealWith` `target`, and `RevealWith` `at` must be literal values. Empty names/targets, non-positive numeric `at`, and numeric `at` values greater than the slide's final step count are compile errors.
- `RevealWith at={n}` can target any existing slide timeline step, including code, Magic Code, `RevealGroup`, and `TimelineSteps` steps.
- Flow/block usages of `<Reveal>` and `<RevealWith>` receive an internal block wrapper marker; text/inline usages receive an internal inline wrapper marker so compiled HTML remains valid.

## Code Highlighting

### Syntax Highlighting

Honeydeck highlights fenced code blocks without author configuration. Unsupported or failed languages render as plain code using Honeydeck CSS tokens.

### Step-Through Syntax

````mdx
```ts {2|4|all}
const a = 1
const b = 2
console.log(a + b)
```
````

Syntax:

- `{2}` — highlight line 2 immediately; adds 0 timeline steps
- `{2-3}` — highlight lines 2 through 3 immediately; adds 0 timeline steps
- `{1,3}` — highlight lines 1 and 3 immediately; adds 0 timeline steps
- `{2-3|5|all}` — start with lines 2-3 active, then step to line 5, then all
- `|` separates code highlight groups; every group after the first adds one timeline step

### Line Wrapping

A fence can carry the bare `wrap` flag to keep long lines inside the block.

````mdx
```ts wrap
const message = `a very long single line that would otherwise scroll out of the slide`
```
````

Behavior:

- Without `wrap`, long lines keep the code block at its container width and scroll horizontally
- With `wrap`, long lines soft-wrap so the whole line stays visible inside the block, and long unbroken strings break as needed
- `wrap` is a metadata token outside the `{…}` group block; it is recognized in any position, including directly against the group block (`` ```ts wrap{1|2} ``)
- `wrap` combines with line highlighting and character ranges: highlighted lines stay bright across every visual row they wrap onto, and a highlighted character range keeps its dimmed neighbours on both sides of a wrap boundary
- `wrap` on a Magic Code outer fence wraps every code state of that block; `wrap` on inner fences is ignored
- Wrapping does not change highlighting, timeline steps, or the copied source text

### Character Range Syntax

A group entry can restrict the highlight to part of a line with `<line>:<from>-<to>`.

````mdx
```ts {1:7-13|2:7-13|all}
const greeting = "hi"
const audience = "deck"
```
````

Syntax:

- `{2:5-10}` — highlight characters 5 through 10 on line 2
- `{2:5}` — highlight only character 5 on line 2
- `{1,2:5-10}` — full line 1 plus characters 5 through 10 on line 2
- `{3:1-4,3:9-12}` — two character ranges on line 3
- Character positions are 1-based and inclusive, counted in the raw source line including leading whitespace
- Character ranges combine freely with full lines, line ranges, `all`, and `|` groups
- Character ranges attach to a single line number; `2-3:5-10` is not supported
- Malformed line or character specs are ignored

### Behavior

- Full-line highlighting is the default; a group entry without `:` highlights the whole line
- A line that a group highlights only through character ranges keeps full brightness, and the characters outside those ranges on that line are dimmed
- A line listed as a full line stays fully highlighted even when the same group also lists character ranges for it
- Character ranges that reach past the end of a line dim the remaining characters of that line only
- In Magic Code blocks, character ranges highlight every syntax token that overlaps the range

- Stepped code blocks show the first metadata group immediately, including at slide step 0 when the block is visible
- Each later code group adds one timeline step
- `{1|3-4|6-7|all}` starts with line 1 active, then steps to lines 3-4, then lines 6-7, then all lines
- Each active code group highlights only the specified lines (non-cumulative)
- Non-highlighted lines are dimmed (`--honeydeck-code-line-dim-opacity`)
- Dimming is applied by Honeydeck runtime markup/styles independently of Tailwind utility generation
- Changing steps fades lines and characters between dimmed and full opacity in both directions, without re-rendering the highlighted code
- Code steps participate in the same slide timeline as `Reveal`, `Fade`, `RevealGroup`, and `FadeGroup` components
- `RevealWith` and `FadeWith` never add timeline steps; they only watch existing steps through `target`
- `RevealWith`, `FadeWith`, `Fade`, and `FadeGroup` targets reject nested timeline producers
- Unsupported/failed languages render as plain code using Honeydeck CSS tokens
- Code blocks expose a hover/focus copy control that copies the original fenced code text, not the highlighted HTML

## Magic Code

Honeydeck supports **Magic Code** as built-in Markdown syntax for animated transitions between code states. Magic Code builds on Shiki Magic Code / Shiki Magic Move, but Honeydeck precompiles the highlighted token data at build time.

Canonical syntax:

`````mdx
````md magic-code {duration:500}
```ts
const count = 1
```

```ts
const count = 2
```
````
`````

Compatibility alias:

`````mdx
````md magic-move
```ts
const count = 1
```

```ts
const count = 2
```
````
`````

Rules:

- Magic Code is triggered only by an outer `md` fence whose first metadata token is `magic-code` or `magic-move`.
- `magic-code` is Honeydeck's canonical syntax. `magic-move` is a silent compatibility alias for Slidev migration.
- Documentation and generated examples use `magic-code`.
- The only supported block option is `{duration:<number>}` in milliseconds.
- The only supported block flag is `wrap`, which soft-wraps long lines in every code state of the block.
- Duration resolution is block option, then deck-level `magicCodeDuration`, then Honeydeck default `800`.
- Slide-level frontmatter does not configure Magic Code.
- Unknown outer extras/options are ignored. An explicit invalid `duration` is a compile error.
- Only inner fenced code blocks produce output. Other Markdown inside the Magic Code block is ignored.
- Zero inner code fences render nothing and add no timeline steps.
- One inner code fence renders one code state with normal Honeydeck code highlighting/step behavior.
- Two or more inner code fences render one animated code block backed by build-time precompiled Shiki Magic Move token data for Honeydeck's built-in light and dark syntax themes.
- Inner code fences keep normal Honeydeck code fence behavior, including language selection and line-highlight metadata. Character ranges highlight every syntax token they overlap, because Magic Move animates whole tokens.
- Inner code fences may use different languages, though animations are expected to look best when states use the same language.
- Magic Code uses the same visual treatment and copy affordance as normal Honeydeck code blocks.
- Copying copies the currently visible code text. Highlight-only steps copy the same code text; morph steps copy the active state's code text.

Timeline behavior:

- Each inner code fence contributes its normal line-highlight states.
- Magic Code advances through the current code state's line-highlight groups before morphing to the next code state.
- The target state's baseline line highlight is active immediately when the morph state becomes current.
- `total timeline states = sum(inner fence highlight groups)`.
- `timeline steps added = total timeline states - 1`.

Example:

`````mdx
````md magic-code
```ts {1|2}
const a = 1
const b = 2
```

```ts {all}
const sum = a + b
```
````
`````

Timeline:

1. First code state, line 1 highlighted
2. First code state, line 2 highlighted
3. Morph to second code state, all lines highlighted

### Visual Style

- Highlighted lines and characters: normal brightness
- Non-highlighted lines and characters: dimmed (reduced opacity)
- No background stripe
- Magic Code uses the same code block surface, syntax colors, typography, light/dark behavior, and copy button as normal code blocks
- Honeydeck ships the Shiki Magic Move transition CSS through its base theme CSS; deck authors do not import Magic Move CSS manually
- Magic Code does not render filename/title chrome in v1

### Theme

Code highlighting colors come from Honeydeck's built-in light/dark syntax themes, not from Honeydeck CSS tokens. Honeydeck does not expose syntax theme configuration. The `--honeydeck-code-line-dim-opacity` token controls dimming of non-highlighted lines and characters.

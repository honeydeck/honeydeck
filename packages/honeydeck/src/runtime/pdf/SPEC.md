# Honeydeck PDF Render Mode Specification

> Observable behavior for the runtime side of PDF capture: render-mode detection, document attributes, and instant motion.

## Render Mode Detection

The PDF exporter loads the deck with the `honeydeckPdfRender` query parameter:

- `?honeydeckPdfRender=final` — one final-state page per slide
- `?honeydeckPdfRender=step` — one page per timeline step
- Any other value of the parameter counts as a step capture
- No parameter means a normal interactive render

`isPdfRender()` is true for every PDF capture. `isPdfFinalRender()` is true only for `final`, and drives the `isPdfFinalRender` flag exposed through `useTimeline()` and `useTimelineSteps()`.

## Document Attributes

The app shell writes the render mode to `<html>` as `data-honeydeck-pdf-render="final"` or `data-honeydeck-pdf-render="step"` before mounting React, so the first paint is already a capture-ready render. Interactive renders carry no such attribute.

The deck publishes the slide and step it has committed to the DOM as `data-honeydeck-slide` and `data-honeydeck-step` on `<html>`. Both values are written after the DOM for that state exists, so a client that reads matching values knows the requested state is rendered. The values follow the deck's clamped slide and the requested step, including the high step index used for final-state captures.

## Instant Motion

While `data-honeydeck-pdf-render` is present:

- Honeydeck skips slide transitions entirely, including magic transitions
- CSS transitions and animations inside the document complete instantly (zero duration and zero delay)
- Magic Code renders the requested state without Magic Move animation and without its baseline delay

Together these make a capture deterministic: the exporter waits for the rendered slide/step attributes, web fonts, and a painted frame instead of waiting out animation durations.

Interactive renders keep all transitions and animations.

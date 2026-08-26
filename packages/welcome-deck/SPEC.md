# Honeydeck Welcome Specification

`@honeydeck/welcome-deck` is a private workspace package that owns the compact welcome deck used for local demos and first-impression smoke testing.

## Package role

- The welcome-deck package is not published to npm.
- It depends on the local `@honeydeck/honeydeck` workspace through `file:../honeydeck` and imports public runtime APIs through scoped `@honeydeck/honeydeck/...` paths.
- It provides a short, polished deck that highlights Honeydeck authoring, code highlighting, theme tokens, and getting started.

## Deck behavior

- `deck.mdx` is the welcome deck entrypoint.
- `styles.css` explicitly imports Tailwind and the Honeydeck Bee theme CSS.
- `layouts: "./layouts"` loads the package-local `layouts.ts` layout map.
- The package-local layout map exposes only layouts used by the deck plus the built-in `Default` layout for the runtime layouts reference page.
- Every package-local custom layout exported by the layout map provides a static `demo` export so it appears with a live preview on the layouts reference page.
- Custom layouts that render inline SVG definitions use per-instance IDs so repeated layout instances on different slides do not collide in the shared document.
- `WelcomeCover` renders the Grainient WebGL background edge-to-edge inside the slide canvas, including when Honeydeck scales the slide for audience, preview, overview, or export views. The layout sizes the background from the slide box and needs no scale-aware wrapper.
- The Grainient component sizes its canvas from the container's layout size, so the drawing buffer matches the logical slide size in every view and the gradient composition stays identical across audience, preview, overview, and PDF renders. The canvas keeps CSS sizing at `100%` so the container owns its box.

## Scripts

- `pnpm --filter @honeydeck/welcome-deck run dev` serves the welcome deck with the source Honeydeck CLI.
- `pnpm --filter @honeydeck/welcome-deck run build` builds the welcome deck into `packages/welcome-deck/dist`.
- `pnpm --filter @honeydeck/welcome-deck run pdf` exports the final-state welcome PDF.
- `pnpm --filter @honeydeck/welcome-deck run typecheck` typechecks the welcome deck and local layouts.

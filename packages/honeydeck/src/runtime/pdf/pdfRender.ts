/**
 * PDF render mode — the runtime side of `honeydeck pdf`.
 *
 * The PDF exporter loads the deck with `?honeydeckPdfRender=final|step`. The
 * runtime turns that into:
 *
 * - `data-honeydeck-pdf-render` on `<html>`, which makes every Honeydeck
 *   transition and animation instant so a screenshot cannot catch a
 *   half-finished state.
 * - `data-honeydeck-slide` / `data-honeydeck-step` on `<html>`, which the
 *   exporter waits for instead of sleeping for a fixed number of milliseconds.
 */

export type PdfRenderMode = "final" | "step";

export const PDF_RENDER_QUERY_PARAM = "honeydeckPdfRender";
export const PDF_RENDER_ATTRIBUTE = "data-honeydeck-pdf-render";
export const RENDERED_SLIDE_ATTRIBUTE = "data-honeydeck-slide";
export const RENDERED_STEP_ATTRIBUTE = "data-honeydeck-step";

/** Read the requested PDF render mode from a `location.search` string. */
export function readPdfRenderMode(search: string): PdfRenderMode | null {
	const value = new URLSearchParams(search).get(PDF_RENDER_QUERY_PARAM);
	if (value === "final") return "final";
	if (value === "step") return "step";
	// Any other present value still means "this is a PDF capture".
	return value === null ? null : "step";
}

function readLocationSearch(): string {
	if (typeof window === "undefined") return "";
	return window.location.search;
}

/** True while the deck renders for a PDF capture. */
export function isPdfRender(search: string = readLocationSearch()): boolean {
	return readPdfRenderMode(search) !== null;
}

/** True while the deck renders one final-state page per slide. */
export function isPdfFinalRender(
	search: string = readLocationSearch(),
): boolean {
	return readPdfRenderMode(search) === "final";
}

/** Write the PDF render mode to `<html>`, or remove it outside PDF renders. */
export function applyPdfRenderMode(mode: PdfRenderMode | null): void {
	const root = document.documentElement;
	if (mode === null) {
		root.removeAttribute(PDF_RENDER_ATTRIBUTE);
		return;
	}
	root.setAttribute(PDF_RENDER_ATTRIBUTE, mode);
}

/**
 * Publish the slide/step the deck has just rendered.
 *
 * Written after React commits the DOM for that state, so an automation client
 * that sees these values knows the requested state is on screen.
 */
export function applyRenderedRouteState(slide: number, step: number): void {
	const root = document.documentElement;
	root.setAttribute(RENDERED_SLIDE_ATTRIBUTE, String(slide));
	root.setAttribute(RENDERED_STEP_ATTRIBUTE, String(step));
}

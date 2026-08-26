import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyPdfRenderMode,
	applyRenderedRouteState,
	isPdfFinalRender,
	isPdfRender,
	readPdfRenderMode,
} from "./pdfRender.ts";

/** Minimal `document.documentElement` stand-in for attribute assertions. */
function withFakeDocument(
	run: (attributes: Map<string, string>) => void,
): void {
	const attributes = new Map<string, string>();
	const documentElement = {
		setAttribute: (name: string, value: string) => {
			attributes.set(name, value);
		},
		removeAttribute: (name: string) => {
			attributes.delete(name);
		},
	};

	const previous = globalThis.document;
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: { documentElement },
	});

	try {
		run(attributes);
	} finally {
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: previous,
		});
	}
}

describe("readPdfRenderMode", () => {
	it("reads the requested capture mode", () => {
		assert.equal(readPdfRenderMode("?honeydeckPdfRender=final"), "final");
		assert.equal(readPdfRenderMode("?honeydeckPdfRender=step"), "step");
	});

	it("treats any other parameter value as a step capture", () => {
		assert.equal(readPdfRenderMode("?honeydeckPdfRender=1"), "step");
		assert.equal(readPdfRenderMode("?honeydeckPdfRender="), "step");
	});

	it("returns null for interactive renders", () => {
		assert.equal(readPdfRenderMode(""), null);
		assert.equal(readPdfRenderMode("?other=1"), null);
	});
});

describe("isPdfRender / isPdfFinalRender", () => {
	it("separates final captures from step captures", () => {
		assert.equal(isPdfRender("?honeydeckPdfRender=final"), true);
		assert.equal(isPdfFinalRender("?honeydeckPdfRender=final"), true);

		assert.equal(isPdfRender("?honeydeckPdfRender=step"), true);
		assert.equal(isPdfFinalRender("?honeydeckPdfRender=step"), false);

		assert.equal(isPdfRender(""), false);
		assert.equal(isPdfFinalRender(""), false);
	});
});

describe("document attributes", () => {
	it("writes and clears the PDF render mode attribute", () => {
		withFakeDocument((attributes) => {
			applyPdfRenderMode("final");
			assert.equal(attributes.get("data-honeydeck-pdf-render"), "final");

			applyPdfRenderMode("step");
			assert.equal(attributes.get("data-honeydeck-pdf-render"), "step");

			applyPdfRenderMode(null);
			assert.equal(attributes.has("data-honeydeck-pdf-render"), false);
		});
	});

	it("publishes the rendered slide and step", () => {
		withFakeDocument((attributes) => {
			applyRenderedRouteState(4, 999);

			assert.equal(attributes.get("data-honeydeck-slide"), "4");
			assert.equal(attributes.get("data-honeydeck-step"), "999");
		});
	});
});

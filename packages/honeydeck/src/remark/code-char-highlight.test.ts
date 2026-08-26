/** Tests for the build-time character-range highlight markup. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Element } from "hast";
import {
	createCharHighlightTransformer,
	hasCharHighlights,
} from "./code-char-highlight.ts";
import type { StepGroup } from "./code-utils.ts";

function makeLine(...tokens: string[]): Element {
	return {
		type: "element",
		tagName: "span",
		properties: { class: "line" },
		children: tokens.map((token) => ({
			type: "element" as const,
			tagName: "span",
			properties: {},
			children: [{ type: "text" as const, value: token }],
		})),
	};
}

function runLine(steps: StepGroup[], line: Element, lineNumber = 1): Element {
	const transformer = createCharHighlightTransformer(steps);
	// The transformer only uses the hast node and line number.
	transformer.line?.call(
		// biome-ignore lint/suspicious/noExplicitAny: transformer context is unused here.
		{} as any,
		line,
		lineNumber,
	);
	return line;
}

function describeChildren(line: Element): string[] {
	return line.children.map((child) => {
		if (child.type !== "element") {
			return `-:${child.type === "text" ? child.value : "?"}`;
		}
		const dimGroups = child.properties?.["data-dim-groups"] ?? "-";
		const text = child.children
			.map((grandChild) =>
				grandChild.type === "text" ? grandChild.value : "?",
			)
			.join("");
		return `${dimGroups}:${text}`;
	});
}

describe("hasCharHighlights", () => {
	it("detects groups with character ranges", () => {
		assert.equal(hasCharHighlights(["all"]), false);
		assert.equal(hasCharHighlights([{ lines: [1], ranges: [] }]), false);
		assert.equal(
			hasCharHighlights([
				{ lines: [], ranges: [{ line: 1, start: 1, end: 2 }] },
			]),
			true,
		);
	});
});

describe("createCharHighlightTransformer", () => {
	it("splits tokens at range boundaries and marks dimmed pieces", () => {
		const line = runLine(
			[{ lines: [], ranges: [{ line: 1, start: 7, end: 11 }] }],
			makeLine("const", " width", " = 1280"),
		);

		assert.deepEqual(describeChildren(line), [
			"0:const",
			"0: ",
			"-:width",
			"0: = 1280",
		]);
	});

	it("tracks each group separately on the same line", () => {
		const line = runLine(
			[
				{ lines: [], ranges: [{ line: 1, start: 1, end: 5 }] },
				{ lines: [], ranges: [{ line: 1, start: 7, end: 11 }] },
			],
			makeLine("const width"),
		);

		assert.deepEqual(describeChildren(line), ["1:const", "0 1: ", "0:width"]);
	});

	it("leaves lines without character ranges untouched", () => {
		const line = runLine(
			[{ lines: [1], ranges: [{ line: 2, start: 1, end: 3 }] }],
			makeLine("const", " width"),
		);

		assert.deepEqual(describeChildren(line), ["-:const", "-: width"]);
	});

	it("ignores character ranges for lines the group highlights fully", () => {
		const line = runLine(
			[{ lines: [1], ranges: [{ line: 1, start: 1, end: 3 }] }],
			makeLine("const"),
		);

		assert.deepEqual(describeChildren(line), ["-:const"]);
	});

	it("wraps bare text so it can be dimmed", () => {
		const line: Element = {
			type: "element",
			tagName: "span",
			properties: { class: "line" },
			children: [{ type: "text", value: "plain text" }],
		};

		runLine([{ lines: [], ranges: [{ line: 1, start: 1, end: 5 }] }], line);

		assert.deepEqual(describeChildren(line), ["-:plain", "0: text"]);
	});
});

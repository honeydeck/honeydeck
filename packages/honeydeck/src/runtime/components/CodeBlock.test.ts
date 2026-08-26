import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { KeyedTokensInfo } from "@shikijs/magic-move/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CodeBlock } from "./CodeBlock.tsx";
import { parseJsonProp, type StepGroup } from "./CodeBlockShared.ts";
import {
	applyMagicCodeDimming,
	getActiveCodeStateIndex,
	getMagicCodeTransitionOptions,
	isPdfExportRender,
} from "./MagicCodeBlock.tsx";
import { applyCodeStepDimming } from "./NormalCodeBlock.tsx";

const html = [
	"<pre><code>",
	'<span class="line" data-line="1">one</span>',
	'<span class="line" data-line="2">two</span>',
	'<span class="line" data-line="3">three</span>',
	"</code></pre>",
].join("\n");

const dimStyle = /style="opacity: var\(--honeydeck-code-line-dim-opacity\);"/;

/** Step group that highlights whole lines. */
function lineGroup(...lines: number[]): StepGroup {
	return { lines, ranges: [] };
}

describe("applyCodeStepDimming", () => {
	it("dims only non-baseline lines before the first timeline step", () => {
		const result = applyCodeStepDimming(
			html,
			[lineGroup(2), lineGroup(3)],
			1,
			2,
		);

		assert.match(result, /data-line="1" data-dim="1"/);
		assert.match(result, dimStyle);
		assert.match(result, /data-line="2" data-highlight="1">two/);
		assert.match(result, /data-line="3" data-dim="1"/);
	});

	it("dims every non-highlighted line for the active code step", () => {
		const result = applyCodeStepDimming(
			html,
			[lineGroup(2), lineGroup(3)],
			2,
			2,
		);

		assert.match(result, /data-line="1" data-dim="1"/);
		assert.match(result, /data-line="2" data-dim="1"/);
		assert.match(result, dimStyle);
		assert.match(result, /data-line="3" data-highlight="1">three/);
	});

	it("keeps the final group active after the last code step", () => {
		const result = applyCodeStepDimming(
			html,
			[lineGroup(2), lineGroup(3)],
			4,
			2,
		);

		assert.match(result, /data-line="1" data-dim="1"/);
		assert.match(result, /data-line="2" data-dim="1"/);
		assert.match(result, dimStyle);
		assert.match(result, /data-line="3" data-highlight="1">three/);
	});

	it("clears dimming for all steps", () => {
		const result = applyCodeStepDimming(html, [lineGroup(2), "all"], 3, 2);

		assert.equal(result.includes('data-dim="1"'), false);
		assert.equal(result.includes('data-highlight="1"'), false);
		assert.equal(result.includes("--honeydeck-code-line-dim-opacity"), false);
	});

	it("preserves existing line styles when adding and clearing dimming", () => {
		const styledHtml =
			'<pre><code><span class="line" data-line="1" style="display: block;">one</span><span class="line" data-line="2">two</span></code></pre>';
		const dimmedHtml = applyCodeStepDimming(
			styledHtml,
			[lineGroup(2), "all"],
			1,
			2,
		);

		assert.match(
			dimmedHtml,
			/style="display: block; opacity: var\(--honeydeck-code-line-dim-opacity\);" data-dim="1"/,
		);

		const clearedHtml = applyCodeStepDimming(
			dimmedHtml,
			[lineGroup(2), "all"],
			2,
			2,
		);

		assert.match(clearedHtml, /style="display: block;"/);
		assert.equal(
			clearedHtml.includes("--honeydeck-code-line-dim-opacity"),
			false,
		);
		assert.equal(clearedHtml.includes('data-dim="1"'), false);
		assert.equal(clearedHtml.includes('data-highlight="1"'), false);
	});
});

describe("applyCodeStepDimming with character ranges", () => {
	// Mirrors the remark output: token spans carry the groups that dim them.
	const charHtml = [
		"<pre><code>",
		'<span class="line" data-line="1">',
		'<span data-dim-groups="0">const </span>',
		"<span>a</span>",
		'<span data-dim-groups="0"> = 1</span>',
		"</span>",
		'<span class="line" data-line="2">two</span>',
		"</code></pre>",
	].join("");
	const charSteps: StepGroup[] = [
		{ lines: [], ranges: [{ line: 1, start: 7, end: 7 }] },
		lineGroup(2),
	];

	it("keeps a partially highlighted line bright and dims its other characters", () => {
		const result = applyCodeStepDimming(charHtml, charSteps, 0, 2);

		assert.match(result, /data-line="1">/);
		assert.equal(result.includes('data-line="1" data-dim="1"'), false);
		assert.match(
			result,
			/data-dim-groups="0" data-dim="1" style="opacity: var\(--honeydeck-code-line-dim-opacity\);">const /,
		);
		assert.match(result, /<span>a<\/span>/);
		assert.match(result, /data-line="2" data-dim="1"/);
	});

	it("restores full-line brightness once a later group highlights the line", () => {
		const result = applyCodeStepDimming(charHtml, charSteps, 2, 2);

		assert.match(result, /data-line="1" data-dim="1"/);
		assert.match(result, /data-line="2" data-highlight="1"/);
		assert.match(result, /data-dim-groups="0">const /);
		assert.equal(result.includes('data-dim-groups="0" data-dim="1"'), false);
	});
});

describe("<CodeBlock>", () => {
	it("marks wrapped code blocks so long lines stay inside the block", () => {
		const html = renderToStaticMarkup(
			// biome-ignore lint/correctness/noChildrenProp: CodeBlock requires children in its props type.
			createElement(CodeBlock, { wrap: true, children: "code" }),
		);

		assert.match(html, /honeydeck-code-wrap/);
	});

	it("omits the wrap class by default", () => {
		const html = renderToStaticMarkup(
			// biome-ignore lint/correctness/noChildrenProp: CodeBlock requires children in its props type.
			createElement(CodeBlock, { children: "code" }),
		);

		assert.doesNotMatch(html, /honeydeck-code-wrap/);
	});
});

describe("Magic Code helpers", () => {
	const tokens = {
		code: "one\ntwo",
		tokens: [
			{ content: "one", htmlStyle: {} },
			{ content: "\n", htmlStyle: {} },
			{ content: "two", htmlStyle: {} },
		],
	} as KeyedTokensInfo;

	it("maps timeline steps to Magic Code states", () => {
		assert.equal(getActiveCodeStateIndex(3, 0, 2), 0);
		assert.equal(getActiveCodeStateIndex(3, 1, 2), 0);
		assert.equal(getActiveCodeStateIndex(3, 2, 2), 1);
		assert.equal(getActiveCodeStateIndex(3, 3, 2), 2);
		assert.equal(getActiveCodeStateIndex(3, 99, 2), 2);
	});

	it("dims Magic Code tokens by active line group", () => {
		const result = applyMagicCodeDimming(tokens, { lines: [2], ranges: [] });

		assert.equal(
			result.tokens[0]?.htmlStyle?.["--honeydeck-magic-code-token-opacity"],
			"var(--honeydeck-code-line-dim-opacity)",
		);
		assert.equal(
			result.tokens[2]?.htmlStyle?.["--honeydeck-magic-code-token-opacity"],
			"1",
		);
	});

	it("dims Magic Code tokens that no character range overlaps", () => {
		const lineTokens = {
			code: "const a = 1",
			tokens: [
				{ content: "const ", htmlStyle: {} },
				{ content: "a", htmlStyle: {} },
				{ content: " = 1", htmlStyle: {} },
			],
		} as KeyedTokensInfo;

		const result = applyMagicCodeDimming(lineTokens, {
			lines: [],
			ranges: [{ line: 1, start: 7, end: 7 }],
		});

		assert.equal(
			result.tokens[0]?.htmlStyle?.["--honeydeck-magic-code-token-opacity"],
			"var(--honeydeck-code-line-dim-opacity)",
		);
		assert.equal(
			result.tokens[1]?.htmlStyle?.["--honeydeck-magic-code-token-opacity"],
			"1",
		);
		assert.equal(
			result.tokens[2]?.htmlStyle?.["--honeydeck-magic-code-token-opacity"],
			"var(--honeydeck-code-line-dim-opacity)",
		);
	});

	it("keeps Magic Code movement and container transitions in the same window", () => {
		assert.deepEqual(getMagicCodeTransitionOptions(700, 0.5), {
			duration: 700,
			lineNumbers: false,
			animateContainer: true,
			easing: "ease-in",
			delayMove: 0,
			delayEnter: 0,
			delayLeave: 0,
			delayContainer: 0,
			globalScale: 0.5,
		});
	});

	it("can disable Magic Code container animation for PDF export", () => {
		assert.equal(
			getMagicCodeTransitionOptions(700, 1, false).animateContainer,
			false,
		);
	});

	it("detects PDF export renders from the URL query", () => {
		assert.equal(isPdfExportRender(), false);

		const previousWindow = globalThis.window;
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { location: { search: "?honeydeckPdfRender=step" } },
		});

		try {
			assert.equal(isPdfExportRender(), true);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: previousWindow,
			});
		}
	});

	it("falls back on malformed JSON props", () => {
		assert.deepEqual(parseJsonProp("not json", ["fallback"]), ["fallback"]);
	});
});

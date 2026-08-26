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
import {
	buildCodeDimmingCss,
	getActiveCodeGroupIndex,
	toCodeScopeId,
} from "./NormalCodeBlock.tsx";

/** Step group that highlights whole lines. */
function lineGroup(...lines: number[]): StepGroup {
	return { lines, ranges: [] };
}

const dim = "var(--honeydeck-code-line-dim-opacity)";

describe("buildCodeDimmingCss", () => {
	it("dims only non-baseline lines before the first timeline step", () => {
		const css = buildCodeDimmingCss(
			"scope",
			[lineGroup(2), lineGroup(3)],
			1,
			2,
		);

		assert.equal(
			css,
			[
				`[data-honeydeck-code-id="scope"] .line{opacity:${dim}}`,
				'[data-honeydeck-code-id="scope"] .line[data-line="2"]{opacity:1}',
			].join("\n"),
		);
	});

	it("activates the next group once its timeline step is reached", () => {
		const css = buildCodeDimmingCss(
			"scope",
			[lineGroup(2), lineGroup(3)],
			2,
			2,
		);

		assert.match(css, /\.line\[data-line="3"\]\{opacity:1\}/);
		assert.doesNotMatch(css, /data-line="2"/);
	});

	it("keeps the final group active after the last code step", () => {
		const css = buildCodeDimmingCss(
			"scope",
			[lineGroup(2), lineGroup(3)],
			9,
			2,
		);

		assert.match(css, /\.line\[data-line="3"\]\{opacity:1\}/);
	});

	it("emits no rules for all-line groups and for blocks without steps", () => {
		assert.equal(buildCodeDimmingCss("scope", [lineGroup(2), "all"], 2, 2), "");
		assert.equal(buildCodeDimmingCss("scope", [], 0, 0), "");
	});

	it("keeps a partially highlighted line bright and dims its other characters", () => {
		const css = buildCodeDimmingCss(
			"scope",
			[{ lines: [3], ranges: [{ line: 1, start: 7, end: 7 }] }, lineGroup(2)],
			0,
			2,
		);

		assert.equal(
			css,
			[
				`[data-honeydeck-code-id="scope"] .line{opacity:${dim}}`,
				'[data-honeydeck-code-id="scope"] .line[data-line="1"],[data-honeydeck-code-id="scope"] .line[data-line="3"]{opacity:1}',
				`[data-honeydeck-code-id="scope"] .line>span[data-dim-groups~="0"]{opacity:${dim}}`,
			].join("\n"),
		);
	});

	it("targets the active group when dimming characters", () => {
		const css = buildCodeDimmingCss(
			"scope",
			[lineGroup(1), { lines: [], ranges: [{ line: 2, start: 1, end: 3 }] }],
			2,
			2,
		);

		assert.match(css, /span\[data-dim-groups~="1"\]/);
	});
});

describe("getActiveCodeGroupIndex", () => {
	it("maps timeline steps to code highlight groups", () => {
		assert.equal(getActiveCodeGroupIndex(3, 0, 2), 0);
		assert.equal(getActiveCodeGroupIndex(3, 1, 2), 0);
		assert.equal(getActiveCodeGroupIndex(3, 2, 2), 1);
		assert.equal(getActiveCodeGroupIndex(3, 3, 2), 2);
		assert.equal(getActiveCodeGroupIndex(3, 99, 2), 2);
		assert.equal(getActiveCodeGroupIndex(1, 99, 2), 0);
	});
});

describe("toCodeScopeId", () => {
	it("makes React ids safe for attribute selectors", () => {
		assert.equal(toCodeScopeId("\u00abr0\u00bb"), "honeydeck-code-r0");
		assert.equal(toCodeScopeId("_R_1_"), "honeydeck-code-_R_1_");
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

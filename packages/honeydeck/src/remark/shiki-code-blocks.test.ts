/**
 * Tests for Phase 4 — Shiki code highlighting and step-through.
 *
 * Covers:
 *  - parseStepMeta: various meta string formats
 *  - remarkStepNumbering + remarkShikiCodeBlocks coordination: mixed
 *    Reveal/code steps → correct at/startAt values
 *  - Integration smoke test: compiling a fixture MDX file
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compile } from "@mdx-js/mdx";
import remarkFrontmatter from "remark-frontmatter";
import { hasWrapFlag } from "../remark/code-utils.ts";
import { remarkH1Extract } from "../remark/h1-extract.ts";
import {
	parseStepMeta,
	remarkShikiCodeBlocks,
} from "../remark/shiki-code-blocks.ts";
import { remarkStepNumbering } from "../remark/step-numbering.ts";

// ---------------------------------------------------------------------------
// parseStepMeta unit tests
// ---------------------------------------------------------------------------

describe("parseStepMeta", () => {
	it("returns [] for null/undefined", () => {
		assert.deepEqual(parseStepMeta(null), []);
		assert.deepEqual(parseStepMeta(undefined), []);
		assert.deepEqual(parseStepMeta(""), []);
	});

	it("returns [] for meta with no {…} block", () => {
		assert.deepEqual(parseStepMeta("show-line-numbers"), []);
	});

	it("parses a single-group meta as a baseline highlight", () => {
		assert.deepEqual(parseStepMeta("{2}"), [{ lines: [2], ranges: [] }]);
	});

	it("parses two groups", () => {
		assert.deepEqual(parseStepMeta("{2|4}"), [
			{ lines: [2], ranges: [] },
			{ lines: [4], ranges: [] },
		]);
	});

	it("parses ranges", () => {
		assert.deepEqual(parseStepMeta("{1-2|4-5}"), [
			{ lines: [1, 2], ranges: [] },
			{ lines: [4, 5], ranges: [] },
		]);
	});

	it('parses "all" group', () => {
		assert.deepEqual(parseStepMeta("{2|4-5|all}"), [
			{ lines: [2], ranges: [] },
			{ lines: [4, 5], ranges: [] },
			"all",
		]);
	});

	it("parses mixed comma + range groups", () => {
		assert.deepEqual(parseStepMeta("{1,3|2-4|all}"), [
			{ lines: [1, 3], ranges: [] },
			{ lines: [2, 3, 4], ranges: [] },
			"all",
		]);
	});

	it("parses character ranges on a single line", () => {
		assert.deepEqual(parseStepMeta("{2:5-10}"), [
			{ lines: [], ranges: [{ line: 2, start: 5, end: 10 }] },
		]);
	});

	it("parses a single character as a one-character range", () => {
		assert.deepEqual(parseStepMeta("{2:5}"), [
			{ lines: [], ranges: [{ line: 2, start: 5, end: 5 }] },
		]);
	});

	it("parses full lines and character ranges in the same group", () => {
		assert.deepEqual(parseStepMeta("{1,3:2-4,3:8-9|all}"), [
			{
				lines: [1],
				ranges: [
					{ line: 3, start: 2, end: 4 },
					{ line: 3, start: 8, end: 9 },
				],
			},
			"all",
		]);
	});

	it("ignores malformed line and character specs", () => {
		assert.deepEqual(parseStepMeta("{a|2:x|2:0|2:6-3|3}"), [
			{ lines: [], ranges: [] },
			{ lines: [], ranges: [] },
			{ lines: [], ranges: [] },
			{ lines: [], ranges: [] },
			{ lines: [3], ranges: [] },
		]);
	});
});

describe("hasWrapFlag", () => {
	it("detects a standalone wrap token", () => {
		assert.equal(hasWrapFlag("wrap"), true);
		assert.equal(hasWrapFlag("wrap {1|2}"), true);
		assert.equal(hasWrapFlag("{1|2} wrap"), true);
		assert.equal(hasWrapFlag("magic-code wrap {duration:300}"), true);
		assert.equal(hasWrapFlag("wrap{1|2}"), true);
		assert.equal(hasWrapFlag("{1|2}wrap"), true);
	});

	it("ignores missing or lookalike tokens", () => {
		assert.equal(hasWrapFlag(null), false);
		assert.equal(hasWrapFlag(undefined), false);
		assert.equal(hasWrapFlag(""), false);
		assert.equal(hasWrapFlag("{1|2}"), false);
		assert.equal(hasWrapFlag("wrapper"), false);
		assert.equal(hasWrapFlag("no-wrap"), false);
	});
});

// ---------------------------------------------------------------------------
// Integration tests: compile MDX with all remark plugins
// ---------------------------------------------------------------------------

async function compileMdx(
	source: string,
	options: { magicCodeDuration?: unknown } = {},
) {
	const vfile = await compile(source, {
		remarkPlugins: [
			remarkFrontmatter,
			remarkH1Extract,
			remarkStepNumbering,
			[remarkShikiCodeBlocks, options],
		],
		jsxImportSource: "react",
		outputFormat: "program",
	});
	return { js: String(vfile), data: vfile.data };
}

describe("remarkShikiCodeBlocks integration", () => {
	it("replaces a plain code block with a HoneydeckCodeBlock import and props", async () => {
		const { js } = await compileMdx(`
# Hello

\`\`\`typescript
const x = 1;
\`\`\`
    `);
		assert.match(
			js,
			/import \{HoneydeckCodeBlock\} from '@honeydeck\/honeydeck\/components\/code-block\/normal'/,
			"compiled output should inject the HoneydeckCodeBlock import",
		);
		assert.match(js, /stepsJson:\s*"\[\]"/);
		assert.match(js, /html:\s*"/);
		assert.match(js, /startAt:\s*0/);
		assert.match(js, /source:\s*"const x = 1;"/);
	});

	it("does NOT inject import when no code blocks are present", async () => {
		const { js } = await compileMdx(`# No code here\n\nJust text.`);
		assert.ok(
			!js.includes("HoneydeckCodeBlock"),
			"should not inject HoneydeckCodeBlock for slides without code",
		);
	});

	it("falls back cleanly for an unknown code language", async () => {
		const { js, data } = await compileMdx(`
\`\`\`not-a-real-language
const x = 1;
\`\`\`
    `);

		assert.equal(data.stepCount, 0);
		assert.match(js, /HoneydeckCodeBlock/);
		assert.match(js, /html:\s*"/);
		assert.match(js, /startAt:\s*0/);
	});

	it("step-through code block starts after earlier steps and adds one timeline step", async () => {
		const { js, data } = await compileMdx(`
import { Reveal } from '@honeydeck/honeydeck'

<Reveal>Appears at step 1</Reveal>

\`\`\`typescript {1|3}
const a = 1
const b = 2
const c = 3
\`\`\`
    `);

		assert.equal(data.stepCount, 2, "one Reveal plus one code step");
		assert.match(js, /startAt:\s*2/);
		assert.match(js, /stepsJson:\s*"\[\{\\"lines\\":\[1\]/);
	});

	it("step-through code nested inside a Reveal starts after the parent reveal", async () => {
		const { js, data } = await compileMdx(`
import { Reveal } from '@honeydeck/honeydeck'

<Reveal>
  Parent appears first

  \`\`\`typescript {1|2}
  const a = 1
  const b = 2
  \`\`\`
</Reveal>

<Reveal>After nested code</Reveal>
    `);

		assert.equal(
			data.stepCount,
			3,
			"parent Reveal + nested code step + trailing Reveal",
		);
		assert.match(js, /startAt:\s*2/, "nested code should start at step 2");
		assert.match(
			js,
			/at:\s*3/,
			"trailing Reveal should wait for nested code steps",
		);
	});

	it("plain code block emits startAt=0 and does not affect stepCount", async () => {
		const { js, data } = await compileMdx(`
\`\`\`typescript
const x = 1;
\`\`\`
    `);
		assert.equal(data.stepCount, 0, "plain code block should not add steps");
		assert.match(js, /stepsJson:\s*"\[\]"/);
		assert.match(js, /startAt:\s*0/);
	});

	it("serialises step groups into stepsJson JSON", async () => {
		const { js } = await compileMdx(`
\`\`\`typescript {2|4-5|all}
const a = 1
const b = 2
const c = 3
const d = 4
const e = 5
\`\`\`
    `);

		const match = js.match(/stepsJson:\s*"((?:\\.|[^"\\])*)"/);
		assert.ok(match, "compiled output should contain a stepsJson string");

		const encoded = JSON.parse(`"${match[1]}"`);
		assert.deepEqual(JSON.parse(encoded), [
			{ lines: [2], ranges: [] },
			{ lines: [4, 5], ranges: [] },
			"all",
		]);
	});

	it("splits token spans and marks dimmed pieces for character ranges", async () => {
		const { js, data } = await compileMdx(`
\`\`\`typescript {1:7-7|1:11-11|all}
const a = 1
const b = 2
\`\`\`
    `);

		assert.equal(data.stepCount, 2);

		const htmlMatch = js.match(/html:\s*"((?:\\.|[^"\\])*)"/);
		assert.ok(htmlMatch, "compiled output should contain highlighted html");
		const html: string = JSON.parse(`"${htmlMatch[1]}"`);

		// Group 0 highlights the "a" identifier, group 1 the "1" literal.
		assert.match(html, /data-dim-groups="0 1">const<\/span>/);
		assert.match(html, /data-dim-groups="1">a<\/span>/);
		assert.match(html, /data-dim-groups="0">1<\/span>/);
		// Lines without character ranges keep plain token markup.
		assert.doesNotMatch(html, /data-line="2"><span data-dim-groups/);
	});

	it("passes the wrap flag to the code block component", async () => {
		const { js } = await compileMdx(`
\`\`\`typescript wrap {1|2}
const a = 1
const b = 2
\`\`\`
    `);

		assert.match(js, /wrap:\s*true/);
	});

	it("combines wrapping with line and character highlight groups", async () => {
		const { js, data } = await compileMdx(`
\`\`\`typescript wrap {1|2:7-12|all}
const a = 1
const second = 2
\`\`\`
    `);

		assert.equal(data.stepCount, 2);
		assert.match(js, /wrap:\s*true/);

		const stepsMatch = js.match(/stepsJson:\s*"((?:\\.|[^"\\])*)"/);
		assert.ok(stepsMatch, "compiled output should contain stepsJson");
		assert.deepEqual(JSON.parse(JSON.parse(`"${stepsMatch[1]}"`)), [
			{ lines: [1], ranges: [] },
			{ lines: [], ranges: [{ line: 2, start: 7, end: 12 }] },
			"all",
		]);

		const htmlMatch = js.match(/html:\s*"((?:\\.|[^"\\])*)"/);
		assert.ok(htmlMatch, "compiled output should contain highlighted html");
		const html: string = JSON.parse(`"${htmlMatch[1]}"`);
		assert.match(html, /data-dim-groups="1">const<\/span>/);
	});

	it("omits the wrap flag for plain code fences", async () => {
		const { js } = await compileMdx(`
\`\`\`typescript {1|2}
const a = 1
const b = 2
\`\`\`
    `);

		assert.doesNotMatch(js, /wrap:/);
	});

	it("passes the outer wrap flag to Magic Code blocks", async () => {
		const { js } = await compileMdx(`
\`\`\`\`md magic-code wrap
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
    `);

		assert.match(js, /HoneydeckMagicCodeBlock/);
		assert.match(js, /wrap:\s*true/);
	});

	it("keeps token markup untouched without character ranges", async () => {
		const { js } = await compileMdx(`
\`\`\`typescript {1|2}
const a = 1
const b = 2
\`\`\`
    `);

		assert.doesNotMatch(js, /data-dim-groups/);
	});

	it("compiles the fixture file without errors", async () => {
		const { readFileSync } = await import("node:fs");
		const { resolve, dirname } = await import("node:path");
		const { fileURLToPath } = await import("node:url");
		const __dirname = dirname(fileURLToPath(import.meta.url));
		const source = readFileSync(
			resolve(__dirname, "fixtures/shiki-code-blocks/basic.mdx"),
			"utf-8",
		);
		const { js, data } = await compileMdx(source);
		assert.ok(
			js.includes("HoneydeckCodeBlock"),
			"fixture should produce HoneydeckCodeBlock",
		);
		// basic.mdx has one step-through block {1|3} → 1 step
		assert.equal(data.stepCount, 1, "fixture step count should be 1");
	});

	it("precompiles two-fence Magic Code to HoneydeckMagicCodeBlock", async () => {
		const { js, data } = await compileMdx(`
\`\`\`\`md magic-code {duration:500}
\`\`\`ts {1|2}
const a = 1
const b = 2
\`\`\`

\`\`\`ts {all}
const sum = a + b
\`\`\`
\`\`\`\`
    `);

		assert.equal(data.stepCount, 2);
		assert.match(js, /HoneydeckMagicCodeBlock/);
		assert.match(
			js,
			/import \{HoneydeckMagicCodeBlock\} from '@honeydeck\/honeydeck\/components\/code-block\/magic'/,
			"compiled output should inject the HoneydeckMagicCodeBlock import",
		);
		assert.match(js, /lightTokenStatesJson:\s*"/);
		assert.match(js, /darkTokenStatesJson:\s*"/);
		assert.match(js, /tokenStateIndexesJson:\s*"\[0,0,1\]"/);
		assert.match(js, /duration:\s*500/);
		assert.match(js, /startAt:\s*1/);

		const match = js.match(/stepGroupsJson:\s*"((?:\\.|[^"\\])*)"/);
		assert.ok(match, "compiled output should contain stepGroupsJson");
		const encoded = JSON.parse(`"${match[1]}"`);
		assert.deepEqual(JSON.parse(encoded), [
			{ lines: [1], ranges: [] },
			{ lines: [2], ranges: [] },
			"all",
		]);
	});

	it("renders one-fence Magic Code as a normal stepped code block", async () => {
		const { js, data } = await compileMdx(`
\`\`\`\`md magic-code
\`\`\`ts {1|2}
const a = 1
const b = 2
\`\`\`
\`\`\`\`
    `);

		assert.equal(data.stepCount, 1);
		assert.match(js, /HoneydeckCodeBlock/);
		assert.doesNotMatch(js, /HoneydeckMagicCodeBlock/);
		assert.match(js, /stepsJson:\s*"\[\{\\"lines\\":\[1\]/);
		assert.match(js, /startAt:\s*1/);
	});

	it("removes empty Magic Code blocks without adding timeline steps", async () => {
		const { js, data } = await compileMdx(`
\`\`\`\`md magic-code
This prose is ignored.
\`\`\`\`
    `);

		assert.equal(data.stepCount, 0);
		assert.doesNotMatch(js, /HoneydeckCodeBlock/);
		assert.doesNotMatch(js, /HoneydeckMagicCodeBlock/);
	});

	it("accepts magic-move as a compatibility alias", async () => {
		const { js, data } = await compileMdx(`
\`\`\`\`md magic-move
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
    `);

		assert.equal(data.stepCount, 1);
		assert.match(js, /HoneydeckMagicCodeBlock/);
	});

	it("uses deck-level Magic Code duration when a block has no override", async () => {
		const { js } = await compileMdx(
			`
\`\`\`\`md magic-code
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
    `,
			{ magicCodeDuration: 500 },
		);

		assert.match(js, /duration:\s*500/);
	});

	it("falls back to default Magic Code duration when deck-level duration is invalid", async () => {
		const { js } = await compileMdx(
			`
\`\`\`\`md magic-code
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
    `,
			{ magicCodeDuration: "fast" },
		);

		assert.match(js, /duration:\s*800/);
	});

	it("lets block Magic Code duration override the deck-level duration", async () => {
		const { js } = await compileMdx(
			`
\`\`\`\`md magic-code {duration:300}
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
    `,
			{ magicCodeDuration: 500 },
		);

		assert.match(js, /duration:\s*300/);
	});

	it("rejects invalid explicit Magic Code duration", async () => {
		await assert.rejects(
			compileMdx(`
\`\`\`\`md magic-code {duration:fast}
\`\`\`ts
const a = 1
\`\`\`

\`\`\`ts
const a = 2
\`\`\`
\`\`\`\`
      `),
			/Magic Code duration/,
		);
	});
});

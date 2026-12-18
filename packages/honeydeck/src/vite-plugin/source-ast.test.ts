import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	leadingJSDocDescriptions,
	parseSourceFile,
	topLevelDeclarations,
} from "./source-ast.ts";

function docsBeforeExport(source: string): string[] {
	const dir = mkdtempSync(join(tmpdir(), "honeydeck-source-ast-"));
	try {
		const path = join(dir, "module.tsx");
		writeFileSync(path, source);
		const file = parseSourceFile(path);
		const declaration = topLevelDeclarations(file).find(
			(entry) => entry.exported,
		);
		assert.ok(declaration, "Expected an exported declaration");
		return leadingJSDocDescriptions(file, declaration.start);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("source AST JSDoc descriptions", () => {
	it("removes the star margin but keeps extra indentation", () => {
		assert.deepEqual(
			docsBeforeExport(
				"/**\n * Intro\n *\n * ```mdx\n * <A>\n *   <B />\n * </A>\n * ```\n */\nexport function A() {}\n",
			),
			["Intro\n\n```mdx\n<A>\n  <B />\n</A>\n```"],
		);
	});

	it("stops at the first tag", () => {
		assert.deepEqual(
			docsBeforeExport(
				"/**\n * Mail a@b.c is text.\n * @example\n * <A />\n */\nexport const A = 1;\n",
			),
			["Mail a@b.c is text."],
		);
	});

	it("ignores plain block comments and comments on the previous token's line", () => {
		assert.deepEqual(
			docsBeforeExport(
				"const x = 1; /** same line */\n/* plain */\n/** Doc */\nexport function A() {}\n",
			),
			["Doc"],
		);
	});
});

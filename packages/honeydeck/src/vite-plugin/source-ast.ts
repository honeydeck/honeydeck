import { readFileSync } from "node:fs";
import {
	type Comment,
	type Declaration,
	type Directive,
	type ExportDefaultDeclarationKind,
	type ModuleExportName,
	type Program,
	type PropertyKey,
	parseSync,
	type Statement,
} from "oxc-parser";

/** A parsed TS/TSX/JS/JSX source file used by Honeydeck's static crawlers. */
export type SourceFile = {
	path: string;
	text: string;
	program: Program;
	comments: Comment[];
};

/**
 * Parses a source file with oxc. Syntax errors do not throw; the parser
 * recovers and returns as much AST as it can, so callers inspect what exists.
 * Reading a missing file throws.
 */
export function parseSourceFile(path: string): SourceFile {
	const text = readFileSync(path, "utf-8");
	const lang = path.endsWith(".tsx") || path.endsWith(".jsx") ? "tsx" : "ts";
	const result = parseSync(path, text, {
		lang,
		astType: "ts",
		sourceType: "module",
	});
	return { path, text, program: result.program, comments: result.comments };
}

/** Source text of a node, exactly as written. */
export function nodeText(
	file: SourceFile,
	node: { start: number; end: number },
): string {
	return file.text.slice(node.start, node.end);
}

/**
 * A top-level statement with `export` / `export default` unwrapped, so callers
 * can look at the declaration and still know whether it was exported.
 */
export type TopLevelDeclaration = {
	/** The declaration or expression inside the statement. */
	node: Statement | Directive | Declaration | ExportDefaultDeclarationKind;
	exported: boolean;
	/** Start of the whole statement, including `export`. JSDoc sits before it. */
	start: number;
};

export function topLevelDeclarations(file: SourceFile): TopLevelDeclaration[] {
	return file.program.body.map((statement) => {
		if (
			(statement.type === "ExportNamedDeclaration" ||
				statement.type === "ExportDefaultDeclaration") &&
			statement.declaration
		) {
			return {
				node: statement.declaration,
				exported: true,
				start: statement.start,
			};
		}
		return { node: statement, exported: false, start: statement.start };
	});
}

/** Text of an import/export specifier name (`foo` or `"foo"`). */
export function moduleExportNameText(name: ModuleExportName): string {
	return name.type === "Literal" ? name.value : name.name;
}

/**
 * Text of a static property name: identifiers, string literals, and numeric
 * literals. Computed and private names return null.
 */
export function propertyKeyText(
	key: PropertyKey,
	computed: boolean,
): string | null {
	if (computed) return null;
	if (key.type === "Identifier") return key.name;
	if (key.type === "Literal") {
		if (typeof key.value === "string") return key.value;
		if (typeof key.value === "number") return String(key.value);
	}
	return null;
}

/**
 * Descriptions of the JSDoc comments directly before `start`, in source order.
 *
 * Follows TypeScript's rules: only `/** ... *\/` comments that sit on their
 * own lines after the previous token count, and the description is the text
 * before the first `@tag`, with the leading `*` margin removed.
 */
export function leadingJSDocDescriptions(
	file: SourceFile,
	start: number,
): string[] {
	const leading: Comment[] = [];
	let cursor = start;
	for (let index = file.comments.length - 1; index >= 0; index--) {
		const comment = file.comments[index];
		if (!comment || comment.end > cursor) continue;
		if (file.text.slice(comment.end, cursor).trim() !== "") break;
		leading.unshift(comment);
		cursor = comment.start;
	}

	// Comments on the same line as the previous token belong to that token.
	const previousTokenEnd = file.text.slice(0, cursor).trimEnd().length;
	let collecting = previousTokenEnd === 0;
	let position = previousTokenEnd;
	const descriptions: string[] = [];
	for (const comment of leading) {
		if (/[\r\n]/.test(file.text.slice(position, comment.start)))
			collecting = true;
		position = comment.end;
		if (!collecting) continue;
		if (comment.type !== "Block" || !comment.value.startsWith("*")) continue;
		descriptions.push(jsDocDescription(file.text, comment));
	}
	return descriptions;
}

type JSDocState = "lineStart" | "sawAsterisk" | "text";

/**
 * Mirrors TypeScript's JSDoc comment scanner (`parseJSDocCommentWorker`) for
 * the description part: margin handling, `*` prefixes, and stopping at the
 * first tag. `{@link}` is kept as plain text.
 */
function jsDocDescription(source: string, comment: Comment): string {
	// Text between `/**` and `*/`.
	const body = comment.value.slice(1);
	const lineStart = source.lastIndexOf("\n", comment.start) + 1;
	const parts: string[] = [];
	let state: JSDocState = "sawAsterisk";
	let indent = comment.start - lineStart + 4;
	let margin: number | undefined;
	let index = 0;

	const pushText = (text: string) => {
		if (!margin) margin = indent;
		parts.push(text);
		indent += text.length;
	};

	while (isSingleLineWhitespace(body[index])) index++;
	const firstLineBreak = lineBreakAt(body, index);
	if (firstLineBreak) {
		index += firstLineBreak.length;
		state = "lineStart";
		indent = 0;
	}

	while (index < body.length) {
		const char = body[index] ?? "";
		const lineBreak = lineBreakAt(body, index);

		if (lineBreak) {
			parts.push(lineBreak);
			index += lineBreak.length;
			state = "lineStart";
			indent = 0;
			continue;
		}

		if (state === "text") {
			if (char === "@" && startsTagInText(body, index)) break;
			let end = index + 1;
			while (
				end < body.length &&
				!lineBreakAt(body, end) &&
				!(body[end] === "@" && startsTagInText(body, end))
			)
				end++;
			pushText(body.slice(index, end));
			index = end;
			continue;
		}

		if (char === "@") break;

		if (isSingleLineWhitespace(char)) {
			let end = index;
			while (isSingleLineWhitespace(body[end])) end++;
			const whitespace = body.slice(index, end);
			if (margin !== undefined && indent + whitespace.length > margin)
				parts.push(whitespace.slice(margin - indent));
			indent += whitespace.length;
			index = end;
			continue;
		}

		if (char === "*" && state === "lineStart") {
			state = "sawAsterisk";
			indent += 1;
			index++;
			continue;
		}

		state = "text";
		pushText(char);
		index++;
	}

	return parts.join("").trimEnd();
}

function lineBreakAt(text: string, index: number): string | null {
	if (text.startsWith("\r\n", index)) return "\r\n";
	const char = text[index];
	return char === "\n" || char === "\r" ? char : null;
}

function isSingleLineWhitespace(char: string | undefined): boolean {
	return char !== undefined && /^[ \t\v\f\u00a0\ufeff]$/.test(char);
}

/** Inside text, `@` starts a tag only after whitespace and before a non-space. */
function startsTagInText(text: string, index: number): boolean {
	const next = text[index + 1];
	return (
		isSingleLineWhitespace(text[index - 1]) &&
		!(next !== undefined && /\s/.test(next))
	);
}

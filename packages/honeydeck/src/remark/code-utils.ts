/** Shared helpers for Honeydeck fenced code and Magic Code remark transforms. */

import type { Code } from "mdast";

/** A 1-based, inclusive character range on a single 1-based code line. */
export type CodeCharRange = {
	line: number;
	start: number;
	end: number;
};

/**
 * A single step-through group: `'all'` for every line, or fully highlighted
 * line numbers plus character ranges for partially highlighted lines.
 */
export type StepGroup = "all" | { lines: number[]; ranges: CodeCharRange[] };

export type ParsedCodeFence = {
	lang: string;
	meta: string | null;
	value: string;
};

export type MagicCodeDurationResult =
	| { ok: true; duration: number }
	| { ok: false; message: string };

export const DEFAULT_MAGIC_CODE_DURATION = 800;

function parsePositiveInt(raw: string): number | null {
	const value = parseInt(raw.trim(), 10);
	if (Number.isNaN(value) || value < 1) return null;
	return value;
}

/** Parse a character span like `5-10` or `5` into inclusive 1-based bounds. */
function parseCharSpan(raw: string): { start: number; end: number } | null {
	const dashIdx = raw.indexOf("-");
	if (dashIdx === -1) {
		const only = parsePositiveInt(raw);
		return only === null ? null : { start: only, end: only };
	}

	const start = parsePositiveInt(raw.slice(0, dashIdx));
	const end = parsePositiveInt(raw.slice(dashIdx + 1));
	if (start === null || end === null || end < start) return null;
	return { start, end };
}

/** Parse one group entry: `3`, `3-5`, or `3:7-12`. */
function parseGroupPart(
	part: string,
	lines: number[],
	ranges: CodeCharRange[],
): void {
	const spec = part.trim();
	if (!spec) return;

	const colonIdx = spec.indexOf(":");
	if (colonIdx !== -1) {
		const line = parsePositiveInt(spec.slice(0, colonIdx));
		const span = parseCharSpan(spec.slice(colonIdx + 1).trim());
		if (line !== null && span) {
			ranges.push({ line, start: span.start, end: span.end });
		}
		return;
	}

	const dashIdx = spec.indexOf("-");
	if (dashIdx === -1) {
		const line = parsePositiveInt(spec);
		if (line !== null) lines.push(line);
		return;
	}

	const start = parsePositiveInt(spec.slice(0, dashIdx));
	const end = parsePositiveInt(spec.slice(dashIdx + 1));
	if (start === null || end === null) return;
	for (let line = start; line <= end; line++) lines.push(line);
}

/** Parse a code fence meta string like `{2|4-5|6:3-9|all}` into step groups. */
export function parseStepMeta(meta: string | null | undefined): StepGroup[] {
	if (!meta) return [];

	const match = meta.match(/\{([^}]+)\}/);
	if (!match?.[1]) return [];

	const groupStrings = match[1].split("|").filter(Boolean);
	if (groupStrings.length === 0) return [];

	return groupStrings.map((group): StepGroup => {
		const trimmed = group.trim();
		if (trimmed === "all") return "all";

		const lines: number[] = [];
		const ranges: CodeCharRange[] = [];
		for (const part of trimmed.split(",")) {
			parseGroupPart(part, lines, ranges);
		}
		return { lines, ranges };
	});
}

/** How a step group highlights one line. */
export type LineHighlightState = "full" | "partial" | "none";

/** Character ranges a group applies to one line, empty for full/no highlight. */
export function getGroupLineRanges(
	group: StepGroup,
	lineNumber: number,
): CodeCharRange[] {
	if (group === "all") return [];
	if (group.lines.includes(lineNumber)) return [];
	return group.ranges.filter((range) => range.line === lineNumber);
}

export function getLineHighlightState(
	group: StepGroup,
	lineNumber: number,
): LineHighlightState {
	if (group === "all") return "full";
	if (group.lines.includes(lineNumber)) return "full";
	if (group.ranges.some((range) => range.line === lineNumber)) return "partial";
	return "none";
}

/**
 * True when a fence carries the `wrap` flag, for example `` ```ts wrap {1|2} ``.
 *
 * Highlight groups are removed first, so `wrap` is found in any position and
 * also when it sits directly against the group block (`` ```ts wrap{1|2} ``).
 */
export function hasWrapFlag(meta: string | null | undefined): boolean {
	if (!meta) return false;

	return meta
		.replace(/\{[^}]*\}/g, " ")
		.trim()
		.split(/\s+/)
		.includes("wrap");
}

export function codeFenceGroups(meta: string | null | undefined): StepGroup[] {
	const steps = parseStepMeta(meta);
	return steps.length > 0 ? steps : ["all"];
}

export function countCodeFenceGroups(meta: string | null | undefined): number {
	if (!meta) return 0;
	const match = meta.match(/\{([^}]+)\}/);
	if (!match?.[1]) return 0;
	return match[1].split("|").filter(Boolean).length;
}

export function countCodeFenceSteps(meta: string | null | undefined): number {
	return Math.max(0, countCodeFenceGroups(meta) - 1);
}

export function isMagicCodeFence(node: Code): boolean {
	if (node.lang !== "md") return false;
	const firstMetaToken = node.meta?.trim().split(/\s+/)[0];
	return firstMetaToken === "magic-code" || firstMetaToken === "magic-move";
}

export function parseMagicCodeDuration(
	meta: string | null | undefined,
	deckDefault: unknown,
): MagicCodeDurationResult {
	const fallback =
		typeof deckDefault === "number" &&
		Number.isFinite(deckDefault) &&
		deckDefault >= 0
			? deckDefault
			: DEFAULT_MAGIC_CODE_DURATION;

	const match = meta?.match(/\{\s*duration\s*:\s*([^}]+)\}/);
	if (!match?.[1]) return { ok: true, duration: fallback };

	const raw = match[1].trim();
	const duration = Number(raw);
	if (!Number.isFinite(duration) || duration < 0) {
		return {
			ok: false,
			message: `Honeydeck Magic Code duration must be a non-negative number of milliseconds, got ${JSON.stringify(raw)}.`,
		};
	}

	return { ok: true, duration };
}

function splitFenceInfo(info: string): { lang: string; meta: string | null } {
	const trimmed = info.trim();
	if (!trimmed) return { lang: "text", meta: null };

	const firstSpace = trimmed.search(/\s/);
	if (firstSpace === -1) return { lang: trimmed, meta: null };

	return {
		lang: trimmed.slice(0, firstSpace),
		meta: trimmed.slice(firstSpace).trim() || null,
	};
}

/** Parse fenced code blocks inside an outer Markdown code fence. */
export function parseInnerCodeFences(markdown: string): ParsedCodeFence[] {
	const lines = markdown.split(/\r?\n/);
	const fences: ParsedCodeFence[] = [];

	for (let i = 0; i < lines.length; i++) {
		const opener = lines[i]?.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
		if (!opener?.[1]) continue;

		const marker = opener[1][0];
		const length = opener[1].length;
		const { lang, meta } = splitFenceInfo(opener[2] ?? "");
		const body: string[] = [];
		i++;

		for (; i < lines.length; i++) {
			const closer = lines[i]?.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
			if (
				closer?.[1] &&
				closer[1][0] === marker &&
				closer[1].length >= length
			) {
				break;
			}
			body.push(lines[i] ?? "");
		}

		fences.push({ lang, meta, value: body.join("\n") });
	}

	return fences;
}

export function countMagicCodeStates(markdown: string): number {
	return parseInnerCodeFences(markdown).reduce(
		(total, fence) => total + codeFenceGroups(fence.meta).length,
		0,
	);
}

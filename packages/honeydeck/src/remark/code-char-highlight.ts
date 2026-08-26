/**
 * Build-time markup for character-range code highlighting.
 *
 * Shiki emits one `<span>` per syntax token, so a character range usually cuts
 * through the middle of a token. This transformer splits those token spans at
 * the range boundaries of every step group and marks each resulting piece with
 * the step groups that do **not** highlight it (`data-dim-groups="0 2"`).
 *
 * The runtime (`NormalCodeBlock`) then only needs the active group index to
 * decide which pieces to dim, without parsing nested markup.
 */

import type { Element, ElementContent, Text } from "hast";
import type { ShikiTransformer } from "shiki";
import { getGroupLineRanges, type StepGroup } from "./code-utils.ts";

/** Attribute listing the step group indexes that dim a token piece. */
export const DIM_GROUPS_ATTRIBUTE = "data-dim-groups";

type PartialGroup = {
	index: number;
	/** 0-based, end-exclusive character ranges highlighted on this line. */
	ranges: { start: number; end: number }[];
};

type TokenPiece = {
	node: ElementContent;
	start: number;
	end: number;
};

function getPartialGroups(
	steps: StepGroup[],
	lineNumber: number,
): PartialGroup[] {
	return steps.flatMap((group, index) => {
		const ranges = getGroupLineRanges(group, lineNumber);
		if (ranges.length === 0) return [];
		return [
			{
				index,
				ranges: ranges.map((range) => ({
					start: range.start - 1,
					end: range.end,
				})),
			},
		];
	});
}

function getCutOffsets(groups: PartialGroup[]): number[] {
	const cuts = new Set<number>();
	for (const group of groups) {
		for (const range of group.ranges) {
			cuts.add(range.start);
			cuts.add(range.end);
		}
	}
	return [...cuts].sort((a, b) => a - b);
}

function getTextValue(node: ElementContent): string {
	if (node.type === "text") return node.value;
	if (node.type !== "element") return "";
	return node.children.map((child) => getTextValue(child)).join("");
}

/** A token piece can only be split when it wraps a single plain text child. */
function getSplittableText(node: ElementContent): string | null {
	if (node.type === "text") return node.value;
	if (node.type !== "element") return null;
	if (node.children.length !== 1) return null;

	const [child] = node.children;
	if (child?.type !== "text") return null;
	return child.value;
}

function makeTextPiece(node: ElementContent, value: string): ElementContent {
	if (node.type === "text") {
		return { type: "text", value } satisfies Text;
	}
	if (node.type !== "element") return node;

	return {
		...node,
		properties: { ...node.properties },
		children: [{ type: "text", value } satisfies Text],
	} satisfies Element;
}

function splitTokens(children: ElementContent[], cuts: number[]): TokenPiece[] {
	const pieces: TokenPiece[] = [];
	let offset = 0;

	for (const child of children) {
		const start = offset;
		const end = start + getTextValue(child).length;
		offset = end;

		const text = getSplittableText(child);
		const innerCuts = cuts.filter((cut) => cut > start && cut < end);
		if (text === null || innerCuts.length === 0) {
			pieces.push({ node: child, start, end });
			continue;
		}

		let pieceStart = start;
		for (const cut of [...innerCuts, end]) {
			pieces.push({
				node: makeTextPiece(child, text.slice(pieceStart - start, cut - start)),
				start: pieceStart,
				end: cut,
			});
			pieceStart = cut;
		}
	}

	return pieces;
}

function getDimmingGroups(piece: TokenPiece, groups: PartialGroup[]): number[] {
	return groups
		.filter(
			(group) =>
				!group.ranges.some(
					(range) => range.start < piece.end && range.end > piece.start,
				),
		)
		.map((group) => group.index);
}

function withDimGroups(
	node: ElementContent,
	dimGroups: number[],
): ElementContent {
	const value = dimGroups.join(" ");

	if (node.type === "element") {
		return {
			...node,
			properties: { ...node.properties, [DIM_GROUPS_ATTRIBUTE]: value },
		} satisfies Element;
	}

	// Wrap bare text (for example plain-text languages) so it can be dimmed.
	return {
		type: "element",
		tagName: "span",
		properties: { [DIM_GROUPS_ATTRIBUTE]: value },
		children: [node],
	} satisfies Element;
}

/**
 * Shiki transformer that prepares token spans for character-range highlighting.
 *
 * Lines that no step group highlights partially stay untouched, so plain
 * line-level highlighting keeps producing the same markup as before.
 */
export function createCharHighlightTransformer(
	steps: StepGroup[],
): ShikiTransformer {
	return {
		name: "honeydeck:char-highlight",
		line(lineNode, lineNumber) {
			const groups = getPartialGroups(steps, lineNumber);
			if (groups.length === 0) return;

			const pieces = splitTokens(lineNode.children, getCutOffsets(groups));
			lineNode.children = pieces.map((piece) => {
				if (piece.end === piece.start) return piece.node;

				const dimGroups = getDimmingGroups(piece, groups);
				if (dimGroups.length === 0) return piece.node;
				return withDimGroups(piece.node, dimGroups);
			});
		},
	};
}

/** True when any step group highlights only part of a line. */
export function hasCharHighlights(steps: StepGroup[]): boolean {
	return steps.some((group) => group !== "all" && group.ranges.length > 0);
}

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

/** How a step group highlights one line. */
export type LineHighlightState = "full" | "partial" | "none";

export function getLineHighlightState(
	group: StepGroup,
	lineNumber: number,
): LineHighlightState {
	if (group === "all") return "full";
	if (group.lines.includes(lineNumber)) return "full";
	if (group.ranges.some((range) => range.line === lineNumber)) return "partial";
	return "none";
}

/** Character ranges a group applies to one line, empty for full/no highlight. */
export function getGroupLineRanges(
	group: StepGroup,
	lineNumber: number,
): CodeCharRange[] {
	if (group === "all") return [];
	if (group.lines.includes(lineNumber)) return [];
	return group.ranges.filter((range) => range.line === lineNumber);
}

export function parseJsonProp<T>(
	value: string,
	fallback: T,
	propName?: string,
): T {
	try {
		return JSON.parse(value) as T;
	} catch (error) {
		if (propName) {
			console.warn(`Honeydeck Magic Code could not parse ${propName}.`, error);
		}
		return fallback;
	}
}

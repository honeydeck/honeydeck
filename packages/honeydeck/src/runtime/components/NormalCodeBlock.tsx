import { useId, useMemo } from "react";
import { useTimeline } from "../timeline/TimelineContext.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { parseJsonProp, type StepGroup } from "./CodeBlockShared.ts";

type HoneydeckCodeBlockProps = {
	/** Full shiki HTML output (includes the `<pre>` element). */
	html: string;
	/** JSON-encoded StepGroup[] — empty array = no step-through. */
	stepsJson: string;
	/** 1-based timeline step where group 1 activates (0 = no step-through). */
	startAt: number;
	/** Original fenced code text copied by the hover/focus copy control. */
	source?: string;
	/** Soft-wrap long lines instead of scrolling the block horizontally. */
	wrap?: boolean;
};

const DIM_VALUE = "var(--honeydeck-code-line-dim-opacity)";

/** Which step group is active for the current slide step. */
export function getActiveCodeGroupIndex(
	groupCount: number,
	stepIndex: number,
	startAt: number,
): number {
	if (groupCount <= 1) return 0;
	if (startAt > 0 && stepIndex >= startAt) {
		return Math.min(stepIndex - startAt + 1, groupCount - 1);
	}
	return 0;
}

/** Turn a React `useId()` value into a selector-safe scope id. */
export function toCodeScopeId(id: string): string {
	return `honeydeck-code-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/**
 * Build the dimming stylesheet for the active step group.
 *
 * The highlighted HTML itself never changes between steps, so line elements
 * keep their identity and the CSS opacity transitions can run. Every rule is
 * scoped to one code block through its `data-honeydeck-code-id` attribute.
 */
export function buildCodeDimmingCss(
	scopeId: string,
	steps: StepGroup[],
	stepIndex: number,
	startAt: number,
): string {
	if (steps.length === 0) return "";

	const activeGroupIndex = getActiveCodeGroupIndex(
		steps.length,
		stepIndex,
		startAt,
	);
	const activeGroup = steps[activeGroupIndex];
	if (!activeGroup || activeGroup === "all") return "";

	const scope = `[data-honeydeck-code-id="${scopeId}"]`;
	const rules = [`${scope} .line{opacity:${DIM_VALUE}}`];

	// Fully and partially highlighted lines both stay bright; inside a partially
	// highlighted line, only the characters outside the ranges are dimmed.
	const brightLines = [
		...new Set([
			...activeGroup.lines,
			...activeGroup.ranges.map((range) => range.line),
		]),
	].sort((a, b) => a - b);

	if (brightLines.length > 0) {
		const selectors = brightLines
			.map((line) => `${scope} .line[data-line="${line}"]`)
			.join(",");
		rules.push(`${selectors}{opacity:1}`);
	}

	if (activeGroup.ranges.length > 0) {
		rules.push(
			`${scope} .line>span[data-dim-groups~="${activeGroupIndex}"]{opacity:${DIM_VALUE}}`,
		);
	}

	return rules.join("\n");
}

/**
 * Renders a pre-highlighted code block and applies timeline-driven line
 * dimming for step-through walkthroughs.
 *
 * Export name matches the identifier injected by `remarkShikiCodeBlocks`:
 * `import { HoneydeckCodeBlock } from '@honeydeck/honeydeck/components/code-block/normal'`
 */
export function HoneydeckCodeBlock({
	html,
	stepsJson,
	startAt,
	source,
	wrap,
}: HoneydeckCodeBlockProps) {
	const { stepIndex } = useTimeline();
	const scopeId = toCodeScopeId(useId());

	// Parse step groups once (stepsJson is static — set at compile time)
	const steps = useMemo(
		() => parseJsonProp<StepGroup[]>(stepsJson, []),
		[stepsJson],
	);

	const dimmingCss = useMemo(
		() => buildCodeDimmingCss(scopeId, steps, stepIndex, startAt),
		[scopeId, startAt, stepIndex, steps],
	);

	// React compares `dangerouslySetInnerHTML` by object identity, so a fresh
	// object on every step would re-set innerHTML and recreate every line
	// element, which cancels the opacity transitions and flickers.
	const markup = useMemo(() => ({ __html: html }), [html]);

	return (
		<CodeBlock source={source} wrap={wrap}>
			{dimmingCss ? <style>{dimmingCss}</style> : null}
			<div
				data-honeydeck-code-id={scopeId}
				// biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki generates this highlighted HTML during MDX compilation.
				dangerouslySetInnerHTML={markup}
			/>
		</CodeBlock>
	);
}

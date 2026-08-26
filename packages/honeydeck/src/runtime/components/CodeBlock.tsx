import type { ReactNode } from "react";
import { CodeBlockCopyButton } from "./CodeBlockCopyButton.tsx";

type CodeBlockProps = {
	/** Original source copied by the hover/focus copy control. */
	source?: string;
	/** Soft-wrap long lines so the block stays inside its container. */
	wrap?: boolean;
	/** Extra classes for a specific code block implementation. */
	className?: string;
	children: ReactNode;
};

/** Shared frame for Honeydeck code block implementations. */
export function CodeBlock({
	source,
	wrap,
	className,
	children,
}: CodeBlockProps) {
	return (
		<div
			className={[
				"honeydeck-code-block group relative mb-[0.75em] overflow-hidden rounded-honeydeck font-mono text-code",
				wrap ? "honeydeck-code-wrap" : null,
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<CodeBlockCopyButton source={source} />
			{children}
		</div>
	);
}

const MAGIC_SELECTOR = "[data-magic-id]";

type MagicElementSnapshot = {
	element: HTMLElement;
	rect: DOMRect;
};

type HiddenOriginal = {
	element: HTMLElement;
	opacity: string;
	transition: string;
};

type MagicClonePlan = {
	wrapper: HTMLDivElement;
	zoomDiv: HTMLDivElement;
	fromRect: DOMRect;
	toRect: DOMRect;
	fromOpacity: number;
	toOpacity: number;
};

export type MagicTransitionOptions = {
	fromLayer: HTMLElement | null | undefined;
	toLayer: HTMLElement | null | undefined;
	duration: number;
	easing: string;
	scale: number;
	direction: 1 | -1;
};

export function startMagicTransition({
	fromLayer,
	toLayer,
	duration,
	easing,
	scale,
	direction,
}: MagicTransitionOptions): () => void {
	if (direction !== 1 || !fromLayer || !toLayer || scale <= 0) {
		return () => {};
	}

	const fromElements = collectMagicElements(fromLayer);
	const toElements = collectMagicElements(toLayer);
	const ids = new Set([...fromElements.keys(), ...toElements.keys()]);
	if (ids.size === 0) return () => {};

	const overlay = document.createElement("div");
	overlay.setAttribute("aria-hidden", "true");
	overlay.style.position = "fixed";
	overlay.style.inset = "0";
	overlay.style.pointerEvents = "none";
	overlay.style.zIndex = "90";
	overlay.style.overflow = "visible";
	overlay.style.contain = "layout style paint";

	let plans: MagicClonePlan[];
	try {
		plans = createMagicClonePlans(ids, fromElements, toElements, scale);
	} catch {
		overlay.remove();
		return () => {};
	}

	if (plans.length === 0) return () => {};
	if (typeof plans[0]?.wrapper.animate !== "function") return () => {};
	if (typeof plans[0]?.zoomDiv.animate !== "function") return () => {};

	const hiddenOriginals = hideOriginals(fromElements, toElements);
	const animations: Animation[] = [];
	let cleaned = false;
	let timeout: number | null = null;

	function cleanup() {
		if (cleaned) return;
		cleaned = true;
		if (timeout !== null) {
			window.clearTimeout(timeout);
			timeout = null;
		}
		for (const animation of animations) {
			if (animation.playState !== "finished") animation.cancel();
		}
		restoreOriginals(hiddenOriginals);
		overlay.remove();
	}

	try {
		document.body.appendChild(overlay);

		for (const plan of plans) {
			overlay.appendChild(plan.wrapper);
			const offset = alignCloneToRect(plan.wrapper, plan.fromRect);
			applyCloneFrame(
				plan.wrapper,
				plan.zoomDiv,
				plan.fromRect,
				plan.fromOpacity,
				scale,
				offset,
			);
			const cloneAnimations = animateClone({
				...plan,
				duration,
				easing,
				scale,
				offsetX: offset.x,
				offsetY: offset.y,
			});
			if (!cloneAnimations)
				throw new Error("Magic transition animation failed");
			animations.push(...cloneAnimations);
		}
	} catch {
		cleanup();
		return () => {};
	}

	void Promise.allSettled(
		animations.map((animation) => animation.finished),
	).then(cleanup);
	timeout = window.setTimeout(cleanup, duration + 50);

	return cleanup;
}

function collectMagicElements(
	root: HTMLElement,
): Map<string, MagicElementSnapshot> {
	const elements = new Map<string, MagicElementSnapshot>();
	for (const element of root.querySelectorAll<HTMLElement>(MAGIC_SELECTOR)) {
		const id = element.dataset.magicId?.trim();
		if (!id || elements.has(id)) continue;

		const rect = element.getBoundingClientRect();
		if (rect.width <= 0 && rect.height <= 0) continue;
		elements.set(id, { element, rect });
	}
	return elements;
}

function createMagicClonePlans(
	ids: Set<string>,
	fromElements: Map<string, MagicElementSnapshot>,
	toElements: Map<string, MagicElementSnapshot>,
	scale: number,
): MagicClonePlan[] {
	const plans: MagicClonePlan[] = [];
	for (const id of ids) {
		const from = fromElements.get(id);
		const to = toElements.get(id);
		if (from && to) {
			plans.push({
				...createMagicClone(to.element, to.rect, scale),
				fromRect: from.rect,
				toRect: to.rect,
				fromOpacity: 1,
				toOpacity: 1,
			});
			continue;
		}

		if (from) {
			plans.push({
				...createMagicClone(from.element, from.rect, scale),
				fromRect: from.rect,
				toRect: from.rect,
				fromOpacity: 1,
				toOpacity: 0,
			});
			continue;
		}

		if (to) {
			plans.push({
				...createMagicClone(to.element, to.rect, scale),
				fromRect: to.rect,
				toRect: to.rect,
				fromOpacity: 0,
				toOpacity: 1,
			});
		}
	}
	return plans;
}

function hideOriginals(
	fromElements: Map<string, MagicElementSnapshot>,
	toElements: Map<string, MagicElementSnapshot>,
): HiddenOriginal[] {
	const originals = new Set<HTMLElement>();
	for (const { element } of fromElements.values()) originals.add(element);
	for (const { element } of toElements.values()) originals.add(element);

	return Array.from(originals, (element) => {
		const hidden = {
			element,
			opacity: element.style.opacity,
			transition: element.style.transition,
		};
		element.style.transition = "none";
		element.style.opacity = "0";
		return hidden;
	});
}

function restoreOriginals(originals: HiddenOriginal[]) {
	for (const { element, opacity, transition } of originals) {
		element.style.opacity = opacity;
		element.style.transition = transition;
	}
}

function createMagicClone(
	source: HTMLElement,
	rect: DOMRect,
	scale: number,
): { wrapper: HTMLDivElement; zoomDiv: HTMLDivElement } {
	// Firefox mis-computes an animated `transform` on an element that also has
	// a live `zoom` (bugzilla.mozilla.org/show_bug.cgi?id=1909280), so the two
	// must never live on the same node. The wrapper only ever gets `transform`
	// (plain, unzoomed viewport pixels) and positions the clone; the nested
	// zoomDiv only ever gets `zoom` (like the slide canvas does, to fix emoji
	// rendering) and never moves on its own.
	const wrapper = document.createElement("div");
	wrapper.style.position = "fixed";
	wrapper.style.left = "0px";
	wrapper.style.top = "0px";
	wrapper.style.margin = "0";
	wrapper.style.pointerEvents = "none";
	wrapper.style.transformOrigin = "top left";
	wrapper.style.transform = transformForRect(rect, 0, 0);
	wrapper.style.opacity = "1";
	wrapper.style.overflow = "visible";
	wrapper.style.lineHeight = "0";

	const zoomDiv = document.createElement("div");
	zoomDiv.style.zoom = `${scale}`;
	zoomDiv.style.width = `${rect.width / scale}px`;
	zoomDiv.style.height = `${rect.height / scale}px`;
	zoomDiv.style.margin = "0";
	zoomDiv.style.overflow = "visible";
	zoomDiv.style.lineHeight = "0";
	wrapper.appendChild(zoomDiv);

	const clone = source.cloneNode(true) as HTMLElement;
	const sourceDisplay = window.getComputedStyle(source).display;
	copyComputedStyles(source, clone);
	clone.removeAttribute("id");
	for (const descendant of clone.querySelectorAll("[id]")) {
		descendant.removeAttribute("id");
	}
	clone.style.boxSizing = "border-box";
	clone.style.transform = "none";
	if (sourceDisplay === "inline") {
		clone.style.display = "inline";
		clone.style.width = "auto";
		clone.style.height = "auto";
	} else {
		clone.style.width = "100%";
		clone.style.height = "100%";
	}
	clone.style.margin = "0";
	clone.style.pointerEvents = "none";
	clone.style.transformOrigin = "top left";
	clone.style.verticalAlign = "top";
	zoomDiv.appendChild(clone);
	return { wrapper, zoomDiv };
}

function copyComputedStyles(source: Element, clone: Element) {
	if (!(clone instanceof HTMLElement)) return;

	const computed = window.getComputedStyle(source);
	for (let index = 0; index < computed.length; index += 1) {
		const property = computed.item(index);
		clone.style.setProperty(
			property,
			computed.getPropertyValue(property),
			computed.getPropertyPriority(property),
		);
	}

	const sourceChildren = Array.from(source.children);
	const cloneChildren = Array.from(clone.children);
	for (let index = 0; index < sourceChildren.length; index += 1) {
		const sourceChild = sourceChildren[index];
		const cloneChild = cloneChildren[index];
		if (sourceChild && cloneChild) copyComputedStyles(sourceChild, cloneChild);
	}
}

function alignCloneToRect(
	wrapper: HTMLDivElement,
	rect: DOMRect,
): { x: number; y: number } {
	const wrapperRect = wrapper.getBoundingClientRect();
	const clone = wrapper.firstElementChild?.firstElementChild ?? null;
	const cloneRect = clone?.getBoundingClientRect() ?? wrapperRect;
	// Both rects are measured viewport (zoom-inclusive) positions, so the
	// offset between them is already in plain pixels regardless of the
	// zoomDiv's `zoom` factor - no scale division needed here.
	const x = cloneRect.left - wrapperRect.left;
	const y = cloneRect.top - wrapperRect.top;
	wrapper.style.left = "0px";
	wrapper.style.top = "0px";
	wrapper.style.transform = transformForRect(rect, x, y);
	return { x, y };
}

function applyCloneFrame(
	wrapper: HTMLDivElement,
	zoomDiv: HTMLDivElement,
	rect: DOMRect,
	opacity: number,
	scale: number,
	offset: { x: number; y: number },
) {
	zoomDiv.style.width = `${rect.width / scale}px`;
	zoomDiv.style.height = `${rect.height / scale}px`;
	wrapper.style.opacity = `${opacity}`;
	wrapper.style.transform = transformForRect(rect, offset.x, offset.y);
}

function animateClone({
	wrapper,
	zoomDiv,
	fromRect,
	toRect,
	fromOpacity,
	toOpacity,
	duration,
	easing,
	scale,
	offsetX,
	offsetY,
}: MagicClonePlan & {
	duration: number;
	easing: string;
	scale: number;
	offsetX: number;
	offsetY: number;
}): Animation[] | null {
	if (
		typeof wrapper.animate !== "function" ||
		typeof zoomDiv.animate !== "function"
	) {
		return null;
	}

	// The position/opacity animation (transform) and the size animation
	// (width/height, inside the zoomed content div) must stay on separate
	// elements - see the note in createMagicClone - so they're driven by two
	// synchronized Web Animations instead of one.
	const wrapperKeyframes: Keyframe[] = [
		{
			opacity: fromOpacity,
			transform: transformForRect(fromRect, offsetX, offsetY),
		},
		{
			opacity: toOpacity,
			transform: transformForRect(toRect, offsetX, offsetY),
		},
	];
	const zoomDivKeyframes: Keyframe[] = [
		{
			width: `${fromRect.width / scale}px`,
			height: `${fromRect.height / scale}px`,
		},
		{
			width: `${toRect.width / scale}px`,
			height: `${toRect.height / scale}px`,
		},
	];

	const options: KeyframeAnimationOptions = { duration, easing, fill: "both" };
	const fallbackOptions: KeyframeAnimationOptions = {
		duration,
		easing: "ease",
		fill: "both",
	};

	try {
		return [
			wrapper.animate(wrapperKeyframes, options),
			zoomDiv.animate(zoomDivKeyframes, options),
		];
	} catch {
		try {
			return [
				wrapper.animate(wrapperKeyframes, fallbackOptions),
				zoomDiv.animate(zoomDivKeyframes, fallbackOptions),
			];
		} catch {
			return null;
		}
	}
}

/**
 * Positions the (unzoomed) clone wrapper on a measured viewport rect. The
 * wrapper never carries `zoom`, so its transform is always in plain viewport
 * pixels - no scale math required.
 */
function transformForRect(
	rect: DOMRect,
	offsetX: number,
	offsetY: number,
): string {
	const x = rect.left - offsetX;
	const y = rect.top - offsetY;
	return `translate(${x}px, ${y}px)`;
}

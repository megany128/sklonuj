import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

/** How the cards of the stack leave and arrive, shared by every kind of card. */

function still(): boolean {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A finished card is thrown off the stack: 1 to the right, -1 to the left. */
export function throwOff(_node: Element, { side }: { side: number }): TransitionConfig {
	if (still()) return { duration: 120, css: (t) => `opacity: ${t}` };
	return {
		duration: 280,
		easing: cubicOut,
		css: (t, u) =>
			`transform: translate(${side * u * 72}%, ${u * -3}%) rotate(${side * u * 9}deg); opacity: ${1 - u * u}; pointer-events: none`
	};
}

/** The next card comes up from the stack into place. */
export function dealIn(_node: Element): TransitionConfig {
	if (still()) return { duration: 160, css: (t) => `opacity: ${t}` };
	return {
		duration: 340,
		delay: 40,
		easing: cubicOut,
		css: (t, u) =>
			`transform: translateY(${u * 14}px) scale(${1 - u * 0.05}); opacity: ${Math.min(1, t * 1.6)}`
	};
}

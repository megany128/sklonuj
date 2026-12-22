/**
 * Shared rules for the drill cards' window-level keyboard shortcuts, so a
 * shortcut never takes a key away from the control the learner is on.
 */

/** Marks a card's own submit / continue / next control: the card handles Enter and Space on it. */
export const OWN_CONTROL_ATTR = 'data-drill-own';

/** Controls where every key belongs to the control (typing, option search). */
const TYPING_SELECTOR = 'select, [contenteditable]:not([contenteditable="false"])';
/** Controls that act on Enter or Space themselves. */
const ACTIVATING_SELECTOR = 'button, a[href], summary, [role="button"], [role="menuitem"]';
/** Floating panels outside the card that keep their own focus. */
const POPOVER_SELECTOR = '[data-modal], [role="dialog"], [role="listbox"], [role="menu"]';

/**
 * True when a key press is not the drill card's to handle: it happened in a
 * modal, a modal dialog is open (focus may still be on the button that opened
 * it), or it is aimed at a focused control that handles the key itself
 * (Enter/Space on a button or link, any key in a select or editable region).
 * A disabled control does nothing with the key, and a card's own control
 * (`data-drill-own`) is left to the card.
 */
export function keyBelongsElsewhere(e: KeyboardEvent): boolean {
	const target = e.target instanceof Element ? e.target : null;
	if (target?.closest('[data-modal]')) return true;
	if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return true;
	if (target === null) return false;
	if (target.closest(TYPING_SELECTOR)) return true;
	if (e.key !== 'Enter' && e.key !== ' ') return false;
	const control = target.closest(ACTIVATING_SELECTOR);
	if (control === null || control.matches(':disabled')) return false;
	return !control.hasAttribute(OWN_CONTROL_ATTR);
}

/** True when focus sits in a popover, menu or dialog outside `card`, which must keep it. */
export function focusHeldByPopover(card: Element | null | undefined): boolean {
	const active = document.activeElement;
	if (active === null || active === document.body) return false;
	if (card?.contains(active)) return false;
	return active.closest(POPOVER_SELECTOR) !== null;
}

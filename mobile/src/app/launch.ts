/**
 * Opening the app lands on a question, not on a screen with a button to press.
 * That happens once per launch and again after a real absence, never when the
 * learner walks back to Today on purpose.
 */

/** Back within this time, the app is where it was left. */
export const AWAY_LONG_ENOUGH_MS = 5 * 60 * 1000;

let claimed = false;

/** True the first time it is asked after the app starts, false ever after. */
export function claimLaunch(): boolean {
	if (claimed) return false;
	claimed = true;
	return true;
}

/** Whether coming back to the front should open on a card. */
export function opensOnCard(input: {
	onToday: boolean;
	reviewedToday: boolean;
	awayMs: number;
}): boolean {
	return input.onToday && !input.reviewedToday && input.awayMs >= AWAY_LONG_ENOUGH_MS;
}

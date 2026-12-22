import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

/** True inside the iOS app, false in a browser during development. */
export const isNative = Capacitor.isNativePlatform();

function quietly(run: () => Promise<void>): void {
	if (!isNative) return;
	// Haptics are decoration: a device that refuses them must not break a tap.
	run().catch(() => {});
}

/** A light tick for a tap that changes something (a toggle, a level). */
export function hapticTap(): void {
	quietly(() => Haptics.impact({ style: ImpactStyle.Light }));
}

/** A firmer knock for the one deliberate step: starting a review, a streak landing. */
export function hapticThud(): void {
	quietly(() => Haptics.impact({ style: ImpactStyle.Medium }));
}

/** The grading result: a success buzz or the error double-knock. */
export function hapticResult(correct: boolean): void {
	quietly(() =>
		Haptics.notification({ type: correct ? NotificationType.Success : NotificationType.Error })
	);
}

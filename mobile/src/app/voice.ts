/**
 * Speech from the phone's own Czech voice. The website's recordings are not
 * used in the app: they would need the network and a commercial licence, and
 * the system voice works offline.
 */
function czechVoice(): SpeechSynthesisVoice | null {
	if (typeof speechSynthesis === 'undefined') return null;
	const voices = speechSynthesis.getVoices();
	return (
		voices.find((v) => v.lang === 'cs-CZ') ??
		voices.find((v) => v.lang.toLowerCase().startsWith('cs')) ??
		null
	);
}

/** Voices load asynchronously; asking once early makes the first tap speak. */
export function warmUpVoice(): void {
	if (typeof speechSynthesis === 'undefined') return;
	speechSynthesis.getVoices();
}

export function canSpeakCzech(): boolean {
	return czechVoice() !== null;
}

export function speakCzech(text: string): void {
	const trimmed = text.trim();
	const voice = czechVoice();
	// No Czech voice: stay silent. Czech read by an English voice teaches the
	// wrong sounds.
	if (trimmed === '' || voice === null) return;
	speechSynthesis.cancel();
	const utterance = new SpeechSynthesisUtterance(trimmed);
	utterance.voice = voice;
	utterance.lang = voice.lang;
	utterance.rate = 0.92;
	speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
	if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

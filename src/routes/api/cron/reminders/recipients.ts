export interface Recipients {
	/** Addresses to remind. */
	emails: string[];
	/**
	 * Students who should be reminded but whose address lookup failed. While
	 * this is above zero the assignment is not reminded at all: sending to the
	 * rest and setting its flag would leave these students without a reminder
	 * for good, and sending to the rest without the flag would mail them twice.
	 */
	lookupFailed: number;
}

/**
 * Who to remind for one assignment, from the students who have not finished
 * it. A student who has not opted in is skipped; one whose lookup succeeded
 * but who has no address has nothing to send to and does not hold the
 * reminder back; one whose lookup failed does.
 */
export function planRecipients(
	incompleteStudentIds: readonly string[],
	eligibleIds: ReadonlySet<string>,
	emailById: ReadonlyMap<string, string>,
	failedIds: ReadonlySet<string>
): Recipients {
	const emails: string[] = [];
	let lookupFailed = 0;
	for (const studentId of incompleteStudentIds) {
		if (!eligibleIds.has(studentId)) continue;
		if (failedIds.has(studentId)) {
			lookupFailed++;
			continue;
		}
		const email = emailById.get(studentId);
		if (email) emails.push(email);
	}
	return { emails, lookupFailed };
}

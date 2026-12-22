/**
 * Escape a value for interpolation into an HTML email body or attribute.
 * Every user-supplied string (class names, assignment titles, display names)
 * must go through this before it reaches an email template.
 */
export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

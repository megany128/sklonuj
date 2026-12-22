// The validator is pure, so it lives in utils where the auth page can use it
// too; server routes keep importing it from here.
export { safeRedirectPath } from '$lib/utils/safe-redirect';

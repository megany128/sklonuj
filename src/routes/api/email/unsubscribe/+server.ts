/**
 * Email unsubscribe endpoint. The logic lives in
 * `$lib/server/email-unsubscribe` (`handleUnsubscribeRequest`):
 *
 *   GET  — the link in the email footer. Checks the signature and shows a
 *          confirmation page whose button POSTs; changes nothing itself.
 *   POST — unsubscribes. Used by that button and by the RFC 8058 one-click
 *          request (`List-Unsubscribe-Post: List-Unsubscribe=One-Click`).
 */
import { handleUnsubscribeRequest } from '$lib/server/email-unsubscribe';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => handleUnsubscribeRequest('GET', url);

export const POST: RequestHandler = ({ url }) => handleUnsubscribeRequest('POST', url);

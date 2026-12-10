import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import type { ClarificationConversation } from '@/features/workitem/clarification/types';

/**
 * Entering the clarification panel first resolves "the work item's latest conversation" (work item 57463).
 *
 * MSW runtime handlers prioritize later registrations, and the `:conversationId` detail handler would
 * also match `latest` as a conversation id. So this registration must happen **after** the test's own
 * detail handler (call sites are kept in each test file's render helper, right after mockSquads / mockPanel).
 */
export const LATEST_CLARIFICATION_PATH =
  '/api/workitems/:workitemId/clarification-conversations/latest';

export function latestConversationResponse(
  data: Partial<ClarificationConversation> | null,
) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

/** Default "this work item has no conversations": existing test behavior stays unchanged. */
export function mockLatestClarificationConversation(
  data: Partial<ClarificationConversation> | null = null,
) {
  server.use(http.get(LATEST_CLARIFICATION_PATH, () => latestConversationResponse(data)));
}

/** Latest-conversation query failure: the frontend must degrade silently without showing an error. */
export function failLatestClarificationConversation(status = 500) {
  server.use(http.get(LATEST_CLARIFICATION_PATH, () => HttpResponse.json(
    { success: false, code: '10000', message: 'latest failed', traceId: null, data: null },
    { status },
  )));
}

package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.common.web.ConversationEventBoundedResponse;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.conversation.dto.ClarificationAttachmentVO;
import com.aliyun.autowonder.conversation.dto.ClarificationConversationRequest;
import com.aliyun.autowonder.conversation.dto.ClarificationConversationVO;
import com.aliyun.autowonder.conversation.dto.ClarificationTurnRequest;
import com.aliyun.autowonder.conversation.dto.ConversationEventDisplayDtos;
import com.aliyun.autowonder.conversation.dto.ElicitationReplyRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;

@RestController
@RequestMapping("/api/workitems/{workitemId}/clarification-conversations")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view Work item clarification conversations", actionKey = "access.action.view_work_item_clarification_conversations")
public class WorkitemClarificationConversationController {

    private final WorkitemClarificationConversationService service;
    private final ConversationTurnEventService turnEventService;
    private final ConversationCommandsService commandsService;
    private final ClarificationAttachmentService attachmentService;
    private final ConversationEventDisplayReadService displayReadService;
    private final ConversationEventBoundedResponse boundedResponse;

    public WorkitemClarificationConversationController(
            WorkitemClarificationConversationService service,
            ConversationTurnEventService turnEventService,
            ConversationCommandsService commandsService,
            ClarificationAttachmentService attachmentService,
            ConversationEventDisplayReadService displayReadService,
            ConversationEventBoundedResponse boundedResponse) {
        this.service = service;
        this.turnEventService = turnEventService;
        this.commandsService = commandsService;
        this.attachmentService = attachmentService;
        this.displayReadService = displayReadService;
        this.boundedResponse = boundedResponse;
    }

    @GetMapping
    public Result<List<ClarificationConversationVO>> list(
            @PathVariable Long workitemId,
            @RequestParam Long agentId) {
        long tenantId = currentWorkspaceId();
        return Result.ok(service.listConversations(tenantId, workitemId, agentId));
    }

    @PostMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "create a Work item clarification conversation", actionKey = "access.action.create_a_work_item_clarification_conversation")
    public Result<ClarificationConversationVO> create(
            @PathVariable Long workitemId,
            @RequestBody ClarificationConversationRequest request) {
        long tenantId = currentWorkspaceId();
        return Result.ok(service.createConversation(tenantId, workitemId, request.getAgentId()));
    }

    /** The latest clarification conversation for the work item; returns data=null when none exists (the frontend uses this to distinguish "no record" from "query failed"). */
    @GetMapping("/latest")
    public Result<ClarificationConversationVO> latest(@PathVariable Long workitemId) {
        return Result.ok(service.getLatestConversation(currentWorkspaceId(), workitemId));
    }

    @GetMapping("/{conversationId}")
    public void getBounded(@PathVariable Long workitemId, @PathVariable Long conversationId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, get(workitemId, conversationId));
    }

    public Result<ClarificationConversationVO> get(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId) {
        long tenantId = currentWorkspaceId();
        return Result.ok(service.getConversation(tenantId, workitemId, conversationId));
    }

    @GetMapping("/{conversationId}/events")
    public void events(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @RequestParam(defaultValue = "0") Long afterId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        boundedResponse.write(request, response, Result.ok(
                turnEventService.listEventsAfterBounded(tenantId, conversationId, afterId, 200)));
    }

    @PostMapping("/{conversationId}/turns")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "send a Work item clarification message", actionKey = "access.action.send_a_work_item_clarification_message")
    public Result<Void> submitTurn(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @RequestBody ClarificationTurnRequest request) {
        long tenantId = currentWorkspaceId();
        service.submitTurn(tenantId, workitemId, conversationId, currentUserId(),
                request.getContent(), request.getClientMessageId(),
                request.getAttachmentIds());
        return Result.ok(null);
    }

    @PostMapping("/{conversationId}/attachments")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "upload Work item clarification attachments", actionKey = "access.action.upload_work_item_clarification_attachments")
    public Result<ClarificationAttachmentVO> uploadAttachment(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @RequestParam("file") MultipartFile file) {
        return Result.ok(attachmentService.upload(currentWorkspaceId(), workitemId,
                conversationId, currentUserId(), file));
    }

    @DeleteMapping("/{conversationId}/attachments/{attachmentId}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "delete Work item clarification attachments", actionKey = "access.action.delete_work_item_clarification_attachments")
    public Result<Boolean> deleteAttachment(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable Long attachmentId) {
        attachmentService.delete(currentWorkspaceId(), workitemId, conversationId,
                currentUserId(), attachmentId);
        return Result.ok(true);
    }

    /** Serve only bitmaps confirmed by server-side sniffing; a client-declared Content-Type must not buy inline execution. */
    @GetMapping("/{conversationId}/attachments/{attachmentId}/preview")
    public ResponseEntity<byte[]> previewAttachment(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable Long attachmentId) {
        try {
            ClarificationAttachmentService.AttachmentContent content = attachmentService.read(
                    currentWorkspaceId(), workitemId, conversationId, attachmentId);
            if (content.attachment().getPreviewable() == null
                    || content.attachment().getPreviewable() != 1) {
                throw new BizException(ErrorCode.NOT_FOUND);
            }
            return ResponseEntity.ok()
                    .contentType(MediaType.valueOf(content.attachment().getContentType()))
                    .header("X-Content-Type-Options", "nosniff")
                    .header("Content-Security-Policy", "sandbox")
                    .header(HttpHeaders.CACHE_CONTROL, "private, max-age=300")
                    .body(content.bytes());
        } catch (BizException ex) {
            return attachmentError(ex);
        }
    }

    /** Always serve as an attachment to prevent types like HTML/SVG from executing inline in the browser. */
    @GetMapping("/{conversationId}/attachments/{attachmentId}/download")
    public ResponseEntity<byte[]> downloadAttachment(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable Long attachmentId) {
        try {
            ClarificationAttachmentService.AttachmentContent content = attachmentService.read(
                    currentWorkspaceId(), workitemId, conversationId, attachmentId);
            return ResponseEntity.ok()
                    .contentType(MediaType.APPLICATION_OCTET_STREAM)
                    .header(HttpHeaders.CONTENT_DISPOSITION,
                            contentDisposition(content.attachment().getName()))
                    .header("X-Content-Type-Options", "nosniff")
                    .body(content.bytes());
        } catch (BizException ex) {
            return attachmentError(ex);
        }
    }

    @PostMapping("/{conversationId}/turns/{turnId}/cancel")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "stop a Work item clarification reply", actionKey = "access.action.stop_a_work_item_clarification_reply")
    public Result<Void> cancelTurn(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable Long turnId) {
        long tenantId = currentWorkspaceId();
        service.cancelTurn(tenantId, workitemId, conversationId, turnId);
        return Result.ok(null);
    }

    /** Answering drives the pending Agent to continue this turn, so it is a write operation. */
    @PostMapping("/{conversationId}/elicitations/{requestId}/reply")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "answer a Work item clarification question card", actionKey = "access.action.answer_a_work_item_clarification_question_card")
    public Result<Void> replyElicitation(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable String requestId,
            @RequestBody ElicitationReplyRequest request) {
        long tenantId = currentWorkspaceId();
        service.replyElicitation(tenantId, workitemId, conversationId, requestId,
                request.getAction(), request.getContent(), currentUserId());
        return Result.ok(null);
    }

    /**
     * Fetch all events of a turn for on-demand loading of "view execution details" on historical turns.
     * The existing GET /events only supports afterId with a cap of 200 and cannot fetch a whole turn.
     */
    @GetMapping("/{conversationId}/turns/{turnId}/events")
    public void turnEvents(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId,
            @PathVariable Long turnId,
            @RequestParam(required = false) Long afterId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        boundedResponse.write(request, response, Result.ok(afterId == null
                ? turnEventService.listEventsByTurnBounded(tenantId, conversationId, turnId)
                : turnEventService.listPlatformEventsByTurnPage(tenantId, conversationId, turnId, afterId, 500).rows()));
    }

    @GetMapping("/{conversationId}/turns/{turnId}/events/page")
    public void turnEventPage(
            @PathVariable Long workitemId, @PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(defaultValue = "0") long afterId,
            @RequestParam(defaultValue = "500") int limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        boundedResponse.write(request, response, Result.ok(
                turnEventService.listPlatformEventsByTurnPage(tenantId, conversationId, turnId, afterId, limit)));
    }

    /** Bounded summary list: shared by work item clarification history details and activity recovery. */
    @GetMapping("/{conversationId}/turns/page")
    public void turnPage(@PathVariable Long workitemId, @PathVariable Long conversationId,
            @RequestParam(required = false) Long beforeTurnId,
            @RequestParam(required = false) Long afterTurnId,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.turnPage(
                currentWorkspaceId(), workitemId, conversationId, beforeTurnId, afterTurnId, limit)));
    }

    @GetMapping("/{conversationId}/turns/{turnId}/questions/page")
    public void questionPage(@PathVariable Long workitemId, @PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(required = false) Long beforeId, @RequestParam(required = false) Long afterId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.questionPage(
                currentWorkspaceId(), workitemId, conversationId, turnId, beforeId, afterId)));
    }
    @GetMapping("/{conversationId}/turns/{turnId}/questions/{id}/content")
    public void questionContent(@PathVariable Long workitemId, @PathVariable Long conversationId, @PathVariable Long turnId,
            @PathVariable Long id, @RequestParam(required = false) String cursor,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.questionContent(
                currentWorkspaceId(), workitemId, conversationId, turnId, id, cursor)));
    }
    @GetMapping("/{conversationId}/turns/{turnId}/content")
    public void turnContent(@PathVariable Long workitemId, @PathVariable Long conversationId,
            @PathVariable Long turnId, @RequestParam(required = false) String cursor,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.turnContent(
                currentWorkspaceId(), workitemId, conversationId, turnId, cursor)));
    }

    /** Bounded summary list: shared by work item clarification history details and activity recovery. */
    @GetMapping("/{conversationId}/turns/{turnId}/event-summaries")
    public void eventSummaries(
            @PathVariable Long workitemId, @PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        ConversationEventDisplayDtos.SummaryPage page = displayReadService.readSummaries(
                tenantId, conversationId, turnId, cursor, limit);
        boundedResponse.write(request, response, Result.ok(page));
    }

    /** Segmented full content: re-validates work item/conversation/turn/event ownership on every call. */
    @GetMapping("/{conversationId}/turns/{turnId}/event-summaries/{eventId}/content")
    public void eventContent(
            @PathVariable Long workitemId, @PathVariable Long conversationId, @PathVariable Long turnId,
            @PathVariable Long eventId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String projectionVersion,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        ConversationEventDisplayDtos.ContentSegment segment = displayReadService.readContentSegment(
                tenantId, conversationId, turnId, eventId, cursor, projectionVersion);
        boundedResponse.write(request, response, Result.ok(segment));
    }

    /** Trigger the commands probe when a conversation is opened; idempotent dedup lives in the service. Read-only capability; does not change conversation state. */
    @PostMapping("/{conversationId}/commands/refresh")
    public Result<Void> refreshCommands(
            @PathVariable Long workitemId,
            @PathVariable Long conversationId) {
        long tenantId = currentWorkspaceId();
        service.verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        commandsService.refresh(tenantId, conversationId);
        return Result.ok(null);
    }

    private long currentWorkspaceId() {
        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId == null) {
            throw new IllegalStateException("not authenticated");
        }
        return workspaceId;
    }

    private long currentUserId() {
        Long userId = AutoWonderContext.get().getUserId();
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return userId;
    }

    private ResponseEntity<byte[]> attachmentError(BizException ex) {
        HttpStatus status;
        if (ErrorCode.UNAUTHORIZED.getCode().equals(ex.getCode())) {
            status = HttpStatus.UNAUTHORIZED;
        } else if (ErrorCode.CLARIFICATION_ATTACHMENT_NOT_FOUND.getCode().equals(ex.getCode())
                || ErrorCode.NOT_FOUND.getCode().equals(ex.getCode())) {
            status = HttpStatus.NOT_FOUND;
        } else if (ErrorCode.CLARIFICATION_ATTACHMENT_FORBIDDEN.getCode().equals(ex.getCode())) {
            status = HttpStatus.FORBIDDEN;
        } else {
            status = HttpStatus.BAD_REQUEST;
        }
        String message = SystemMessages.render(ex.getMessageKey(), ex.getMessageArgs(), ex.getMessage());
        return ResponseEntity.status(status)
                .contentType(MediaType.TEXT_PLAIN)
                .header("X-Content-Type-Options", "nosniff")
                .body(message.getBytes(StandardCharsets.UTF_8));
    }

    private String contentDisposition(String name) {
        String safe = name == null || name.isBlank() ? "file" : name.replace('\r', '_').replace('\n', '_');
        String ascii = safe.replaceAll("[^\\x20-\\x7E]", "_").replace("\"", "_");
        String encoded = URLEncoder.encode(safe, StandardCharsets.UTF_8).replace("+", "%20");
        return "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + encoded;
    }
}

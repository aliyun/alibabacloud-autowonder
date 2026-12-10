package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.common.web.ConversationEventBoundedResponse;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.conversation.dto.ConversationEventDisplayDtos;
import com.aliyun.autowonder.conversation.dto.ElicitationReplyRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationPatchRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationVO;
import com.aliyun.autowonder.conversation.dto.PlatformTurnRequest;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;

/**
 * Platform assistant conversation entry point.
 *
 * <p>Workspace membership is checked per request by {@link RequireWorkspaceAccess}, and conversation
 * ownership is then checked by {@link PlatformConversationAccessService}: reads and writes are admitted
 * only for the Owner, writes only for the Owner personally — workspace admins are no exception.
 */
@RestController
@RequestMapping("/api/platform/conversations")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view Platform assistant conversations", actionKey = "access.action.view_platform_assistant_conversations")
public class PlatformConversationController {

    @org.springframework.beans.factory.annotation.Autowired
    private PlatformPageContextService pageContextService;
    @org.springframework.beans.factory.annotation.Autowired
    private PlatformConversationImageService images;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ConversationEventDisplayReadService displayReadService;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ConversationEventBoundedResponse boundedResponse;
    private final PlatformConversationService service;
    private final ConversationTurnEventService turnEventService;
    private final ConversationCommandsService commandsService;

    public PlatformConversationController(PlatformConversationService service,
            ConversationTurnEventService turnEventService,
            ConversationCommandsService commandsService) {
        this.service = service;
        this.turnEventService = turnEventService;
        this.commandsService = commandsService;
    }

    @GetMapping
    public Result<List<PlatformConversationVO>> list(
            @RequestParam(required = false) Boolean archived,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Integer pageSize,
            @RequestParam(required = false) Integer page) {
        // The list shows only your own conversations; the ownership condition is pushed down into SQL, not left to caller discipline.
        return Result.ok(service.list(currentWorkspaceId(), currentUserId(),
                archived, keyword, pageSize, page));
    }

    @PostMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "create a Platform assistant conversation", actionKey = "access.action.create_a_platform_assistant_conversation")
    public Result<PlatformConversationVO> create(@RequestBody PlatformConversationRequest request) {
        return Result.ok(service.create(currentWorkspaceId(), currentUserId(),
                request.getAgentId(), request.getTitle()));
    }

    @GetMapping("/{conversationId}")
    public void getBounded(@PathVariable Long conversationId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, get(conversationId));
    }

    public Result<PlatformConversationVO> get(@PathVariable Long conversationId) {
        return Result.ok(service.get(currentWorkspaceId(), conversationId, currentUserId()));
    }

    /**
     * Renaming and archiving must take effect in the same transaction: split into two service calls,
     * the first commits and the second throws, leaving the conversation half-updated while the client
     * receives a failure response.
     *
     * <p>Also unifies the response shape to conversation metadata — previously only the "neither field
     * supplied" case went through get() and returned the full body with turns and pending cards, which
     * was inconsistent with the rename-only and archive-only responses.
     */
    @PatchMapping("/{conversationId}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "update a Platform assistant conversation", actionKey = "access.action.update_a_platform_assistant_conversation")
    public Result<PlatformConversationVO> patch(@PathVariable Long conversationId,
            @RequestBody PlatformConversationPatchRequest request) {
        return Result.ok(service.patch(currentWorkspaceId(), conversationId, currentUserId(),
                request.getTitle(), request.getArchived()));
    }

    @DeleteMapping("/{conversationId}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "delete a Platform assistant conversation", actionKey = "access.action.delete_a_platform_assistant_conversation")
    public Result<Void> delete(@PathVariable Long conversationId) {
        service.delete(currentWorkspaceId(), conversationId, currentUserId());
        return Result.ok(null);
    }

    @GetMapping("/{conversationId}/turns/page")
    public void turnPage(@PathVariable Long conversationId,
            @RequestParam(required = false) Long beforeTurnId,
            @RequestParam(required = false) Long afterTurnId,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.turnPage(
                currentWorkspaceId(), conversationId, currentUserId(), beforeTurnId, afterTurnId, limit)));
    }

    @GetMapping("/{conversationId}/turns/{turnId}/questions/page")
    public void questionPage(@PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(required = false) Long beforeId, @RequestParam(required = false) Long afterId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.questionPage(
                currentWorkspaceId(), conversationId, currentUserId(), turnId, beforeId, afterId)));
    }
    @GetMapping("/{conversationId}/turns/{turnId}/questions/{id}/content")
    public void questionContent(@PathVariable Long conversationId, @PathVariable Long turnId, @PathVariable Long id,
            @RequestParam(required = false) String cursor,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.questionContent(
                currentWorkspaceId(), conversationId, currentUserId(), turnId, id, cursor)));
    }
    @GetMapping("/{conversationId}/turns/{turnId}/content")
    public void turnContent(@PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(required = false) String cursor,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        boundedResponse.write(request, response, Result.ok(service.turnContent(
                currentWorkspaceId(), conversationId, currentUserId(), turnId, cursor)));
    }

    @GetMapping("/{conversationId}/events")
    public void events(
            @PathVariable Long conversationId,
            @RequestParam(defaultValue = "0") Long afterId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
        boundedResponse.write(request, response, Result.ok(
                turnEventService.listEventsAfterBounded(tenantId, conversationId, afterId, 200)));
    }

    /** Fetch all events of a turn for on-demand loading of "view execution details" on historical turns. */
    @GetMapping("/{conversationId}/turns/{turnId}/events")
    public void turnEvents(
            @PathVariable Long conversationId,
            @PathVariable Long turnId,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
        boundedResponse.write(request, response, Result.ok(
                turnEventService.listEventsByTurnBounded(tenantId, conversationId, turnId)));
    }

    @GetMapping("/{conversationId}/turns/{turnId}/events/page")
    public void turnEventPage(
            @PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(defaultValue = "0") long afterId, @RequestParam(defaultValue = "500") int limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
        boundedResponse.write(request, response, Result.ok(
                turnEventService.listPlatformEventsByTurnPage(tenantId, conversationId, turnId, afterId, limit)));
    }

    /** Bounded summary list: reads derived results only, never touching the large raw payloads. */
    @GetMapping("/{conversationId}/turns/{turnId}/event-summaries")
    public void eventSummaries(@PathVariable Long conversationId, @PathVariable Long turnId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
        ConversationEventDisplayDtos.SummaryPage page = displayReadService.readSummaries(
                tenantId, conversationId, turnId, cursor, limit);
        boundedResponse.write(request, response, Result.ok(page));
    }

    /** Segmented full content: re-validates tenant/conversation/turn/event ownership on every call. */
    @GetMapping("/{conversationId}/turns/{turnId}/event-summaries/{eventId}/content")
    public void eventContent(@PathVariable Long conversationId, @PathVariable Long turnId,
            @PathVariable Long eventId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) String projectionVersion,
            HttpServletRequest request, HttpServletResponse response) throws IOException {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
        ConversationEventDisplayDtos.ContentSegment segment = displayReadService.readContentSegment(
                tenantId, conversationId, turnId, eventId, cursor, projectionVersion);
        boundedResponse.write(request, response, Result.ok(segment));
    }

    @PostMapping("/{conversationId}/images")
    public Result<PlatformConversationImageService.Image> uploadImage(@PathVariable Long conversationId,
            @RequestParam("file") org.springframework.web.multipart.MultipartFile file) throws java.io.IOException {
        var conversation = service.get(currentWorkspaceId(),conversationId,currentUserId());
        if(conversation.getArchivedAt()!=null) throw new com.aliyun.autowonder.common.error.BizException(com.aliyun.autowonder.common.error.ErrorCode.PARAM_INVALID);
        return Result.ok(images.upload(currentWorkspaceId(),currentUserId(),conversationId,file));
    }

    @PostMapping("/{conversationId}/turns")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "send a Platform assistant message", actionKey = "access.action.send_a_platform_assistant_message")
    public Result<Void> submitTurn(@PathVariable Long conversationId,
            @RequestBody PlatformTurnRequest request) {
        service.verifyReadable(currentWorkspaceId(), conversationId, currentUserId());
        String context = pageContextService.snapshot(currentWorkspaceId(), currentUserId(), conversationId,
                request.getPagePath());
        if (request.getImageIds()!=null && !request.getImageIds().isEmpty())
            context = images.attach(context,currentWorkspaceId(),currentUserId(),conversationId,request.getImageIds());
        service.submitTurn(currentWorkspaceId(), conversationId, currentUserId(),
                request.getContent(), request.getClientMessageId(), context);
        return Result.ok(null);
    }

    @PostMapping("/{conversationId}/turns/{turnId}/cancel")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "stop a Platform assistant reply", actionKey = "access.action.stop_a_platform_assistant_reply")
    public Result<Void> cancelTurn(@PathVariable Long conversationId, @PathVariable Long turnId) {
        service.cancelTurn(currentWorkspaceId(), conversationId, currentUserId(), turnId);
        return Result.ok(null);
    }

    /** Answering drives the pending Agent to continue this turn, so it is a write operation. */
    @PostMapping("/{conversationId}/elicitations/{requestId}/reply")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "answer a Platform assistant question card", actionKey = "access.action.answer_a_platform_assistant_question_card")
    public Result<Void> replyElicitation(@PathVariable Long conversationId,
            @PathVariable String requestId,
            @RequestBody ElicitationReplyRequest request) {
        service.replyElicitation(currentWorkspaceId(), conversationId, currentUserId(),
                requestId, request.getAction(), request.getContent());
        return Result.ok(null);
    }

    /** Trigger the commands probe when a conversation is opened; idempotent dedup lives in the service. Read-only capability; does not change conversation state. */
    @PostMapping("/{conversationId}/commands/refresh")
    public Result<Void> refreshCommands(@PathVariable Long conversationId) {
        long tenantId = currentWorkspaceId();
        service.verifyReadable(tenantId, conversationId, currentUserId());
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
            throw new IllegalStateException("not authenticated");
        }
        return userId;
    }
}

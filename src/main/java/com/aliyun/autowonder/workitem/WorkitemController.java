package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.PageResult;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.guidance.GuidanceService;
import com.aliyun.autowonder.workitem.dto.AddCommentRequest;
import com.aliyun.autowonder.workitem.dto.AssignRequest;
import com.aliyun.autowonder.workitem.dto.CommentVO;
import com.aliyun.autowonder.workitem.dto.CreateWorkitemRequest;
import com.aliyun.autowonder.workitem.dto.DeliveryProgressVO;
import com.aliyun.autowonder.workitem.dto.EventVO;
import com.aliyun.autowonder.workitem.dto.ParticipantVO;
import com.aliyun.autowonder.workitem.dto.ScheduledStartRequest;
import com.aliyun.autowonder.workitem.dto.TimelineItemVO;
import com.aliyun.autowonder.workitem.dto.TransitionRequest;
import com.aliyun.autowonder.workitem.dto.UpdateContentRequest;
import com.aliyun.autowonder.workitem.dto.UpdateTagsRequest;
import com.aliyun.autowonder.workitem.dto.WatchStateVO;
import com.aliyun.autowonder.workitem.dto.WorkitemOwningWorkspaceVO;
import com.aliyun.autowonder.workitem.dto.WorkitemVO;
import javax.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@RestController
@RequestMapping("/api/workitems")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view Work items", actionKey = "access.action.view_work_items")
public class WorkitemController {

    private final WorkitemService workitemService;
    private final GuidanceService guidanceService;
    private final WorkitemWatcherService workitemWatcherService;
    private final WorkitemOwningWorkspaceResolver owningWorkspaceResolver;

    public WorkitemController(WorkitemService workitemService, GuidanceService guidanceService,
            WorkitemWatcherService workitemWatcherService,
            WorkitemOwningWorkspaceResolver owningWorkspaceResolver) {
        this.workitemService = workitemService;
        this.guidanceService = guidanceService;
        this.workitemWatcherService = workitemWatcherService;
        this.owningWorkspaceResolver = owningWorkspaceResolver;
    }

    @PostMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "create a Work item", actionKey = "access.action.create_a_work_item")
    public Result<WorkitemVO> create(@RequestBody CreateWorkitemRequest req) {
        return Result.ok(workitemService.create(req, currentWorkspaceId(), currentUserId()));
    }

    @GetMapping("/{id}")
    public Result<WorkitemVO> get(@PathVariable("id") Long id) {
        WorkitemVO workitem;
        try {
            workitem = workitemService.get(id);
        } catch (BizException ex) {
            // Not found in the current workspace does not mean the work item does not exist:
            // the link may come from another workspace (ticket 55699).
            // Ownership resolution performs its own permission check; only when the user may access
            // the target workspace do we switch to a hint carrying workspace information.
            // Otherwise keep the original "work item not found" and leak nothing about inaccessible workspaces.
            if (!ErrorCode.WORKITEM_NOT_FOUND.getCode().equals(ex.getCode())) {
                throw ex;
            }
            Optional<WorkitemOwningWorkspaceVO> owning =
                    owningWorkspaceResolver.resolve(id, currentUserId(), currentWorkspaceId());
            if (!owning.isPresent()) {
                throw ex;
            }
            throw new WorkitemInOtherWorkspaceException(id, owning.get().getWorkspaceId(),
                    owning.get().getWorkspaceName());
        }
        workitemWatcherService.applyWatchState(workitem, currentWorkspaceId(), currentUserId());
        return Result.ok(workitem);
    }

    /**
     * createdFrom/createdTo are advanced creation-time filter bounds (ISO-8601 instants):
     * the former is an inclusive lower bound, the latter an exclusive upper bound.
     * creatorIds is the advanced creator filter (local creator_id, comma-separated positive integers); absent means no filter.
     * tagConditions is the tag logic condition (JSON array string, supports AND/OR/IN/NOT); absent means no filter.
     * squadIds is the advanced delivery squad filter (comma-separated positive integer ids, multi-value OR);
     * unassignedSquad means show only "no squad assigned". The two are mutually exclusive;
     * attribution counts dispatches and clarification/PRD conversations by current squad membership; absent means no filter.
     * statusCategories is the workbench multi-category filter (comma-separated, same basis as paging/count),
     * mineScopes is the union of personal relations, sortBy=UPDATED sorts by last update time descending;
     * when all three are absent the existing list behavior is preserved.
     */
    @GetMapping
    public Result<PageResult<WorkitemVO>> list(
            @RequestParam(value = "workType", required = false) String workType,
            @RequestParam(value = "statusNodeId", required = false) Long statusNodeId,
            @RequestParam(value = "statusCategory", required = false) String statusCategory,
            @RequestParam(value = "statusCategories", required = false) String statusCategories,
            @RequestParam(value = "assigneeType", required = false) String assigneeType,
            @RequestParam(value = "assigneeRef", required = false) Long assigneeRef,
            @RequestParam(value = "pendingDecisionOnly", defaultValue = "false") boolean pendingDecisionOnly,
            @RequestParam(value = "mineScope", required = false) String mineScope,
            @RequestParam(value = "mineScopes", required = false) String mineScopes,
            @RequestParam(value = "sortBy", required = false) String sortBy,
            @RequestParam(value = "keyword", required = false) String keyword,
            @RequestParam(value = "tag", required = false) String tag,
            @RequestParam(value = "scheduledStart", required = false) String scheduledStart,
            @RequestParam(value = "createdFrom", required = false) String createdFrom,
            @RequestParam(value = "createdTo", required = false) String createdTo,
            @RequestParam(value = "creatorIds", required = false) List<Long> creatorIds,
            @RequestParam(value = "tagConditions", required = false) String tagConditions,
            @RequestParam(value = "squadIds", required = false) String squadIds,
            @RequestParam(value = "unassignedSquad", defaultValue = "false") boolean unassignedSquad,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        PageResult<WorkitemVO> result = workitemService.list(workType, statusNodeId, statusCategory, assigneeType,
                assigneeRef, pendingDecisionOnly, mineScope, currentWorkspaceId(), currentUserId(), keyword, tag,
                scheduledStart, createdFrom, createdTo, creatorIds, tagConditions, squadIds, unassignedSquad,
                statusCategories, mineScopes, sortBy, page, size);
        workitemWatcherService.applyWatchState(result.getList(), currentWorkspaceId(), currentUserId());
        return Result.ok(result);
    }

    /** Existing tags of the current workspace, for filter and edit suggestions; the literal path takes precedence over /{id} matching. */
    @GetMapping("/tag-options")
    public Result<List<String>> listTagOptions() {
        return Result.ok(workitemService.listTagOptions(currentWorkspaceId()));
    }

    @PostMapping("/{id}/transition")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "transition a Work item", actionKey = "access.action.transition_a_work_item")
    public Result<WorkitemVO> transition(@PathVariable("id") Long id, @RequestBody TransitionRequest req) {
        if (req.getToNodeId() == null) {
            throw new BizException(ErrorCode.ILLEGAL_TRANSITION);
        }
        return Result.ok(workitemService.transition(id, req.getToNodeId(), currentWorkspaceId(), currentUserId(),
                req.getFromNodeId(), req.getExpectedVersion(), req.getReason()));
    }

    @PutMapping("/{id}/assignee")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "assign a Work item", actionKey = "access.action.assign_a_work_item")
    public Result<WorkitemVO> assign(@PathVariable("id") Long id, @RequestBody AssignRequest req) {
        return Result.ok(workitemService.assign(id, req.getAssigneeType(), req.getAssigneeRef(),
                req.getSdlcId(), req.getSquadId(), req.getScheduledStartAt(), req.getRestartToken(),
                currentWorkspaceId(), currentUserId()));
    }

    @PutMapping("/{id}/scheduled-start")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "adjust a Work item scheduled start time", actionKey = "access.action.adjust_a_work_item_scheduled_start_time")
    public Result<WorkitemVO> updateScheduledStart(@PathVariable("id") Long id,
            @RequestBody ScheduledStartRequest req) {
        return Result.ok(workitemService.updateScheduledStart(id, req.getScheduledStartAt(),
                Boolean.TRUE.equals(req.getExecuteNow()), currentWorkspaceId(), currentUserId()));
    }

    @PutMapping("/{id}/tags")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "update Work item tags", actionKey = "access.action.update_work_item_tags")
    public Result<WorkitemVO> updateTags(@PathVariable("id") Long id, @RequestBody UpdateTagsRequest req) {
        return Result.ok(workitemService.updateTags(id, req.getTags(), currentWorkspaceId(), currentUserId()));
    }

    @PutMapping("/{id}/content")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "update Work item content", actionKey = "access.action.update_work_item_content")
    public Result<WorkitemVO> updateContent(@PathVariable("id") Long id, @RequestBody UpdateContentRequest req) {
        return Result.ok(workitemService.updateContent(id, req.getTitle(), req.getContentMd(),
                currentWorkspaceId(), currentUserId()));
    }

    @DeleteMapping("/{id}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "delete a Work item", actionKey = "access.action.delete_a_work_item")
    public Result<Void> delete(@PathVariable("id") Long id) {
        workitemService.delete(id, currentWorkspaceId(), currentUserId());
        return Result.ok(null);
    }

    @GetMapping("/recycled")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "view the Work item recycle bin", actionKey = "access.action.view_workitem_recycle_bin")
    public Result<PageResult<WorkitemVO>> listRecycled(
            @RequestParam(value = "workType", required = false) String workType,
            @RequestParam(value = "assigneeType", required = false) String assigneeType,
            @RequestParam(value = "assigneeRef", required = false) Long assigneeRef,
            @RequestParam(value = "keyword", required = false) String keyword,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return Result.ok(workitemService.listRecycled(workType, assigneeType, assigneeRef, keyword,
                currentWorkspaceId(), page, size));
    }

    @PostMapping("/{id}/restore")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "restore a Work item", actionKey = "access.action.restore_a_work_item")
    public Result<WorkitemVO> restore(@PathVariable("id") Long id) {
        return Result.ok(workitemService.restore(id, currentWorkspaceId(), currentUserId()));
    }

    @PostMapping("/{id}/comments")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "add a Work item comment", actionKey = "access.action.add_a_work_item_comment")
    @Transactional
    public Result<CommentVO> addComment(@PathVariable("id") Long id, @RequestBody AddCommentRequest req) {
        long tenantId = currentWorkspaceId();
        long userId = currentUserId();
        CommentVO comment = workitemService.addComment(id, req.getContentMd(), req.getTargetHumanIds(), tenantId, userId);
        guidanceService.createForComment(tenantId, id, comment.getId(), req.getContentMd(),
                req.getTargetAgentIds(), userId);
        return Result.ok(comment);
    }

    @GetMapping("/{id}/comments")
    public Result<List<CommentVO>> listComments(@PathVariable("id") Long id) {
        return Result.ok(workitemService.listComments(id));
    }

    @GetMapping("/{id}/timeline")
    public Result<List<EventVO>> timeline(@PathVariable("id") Long id) {
        return Result.ok(workitemService.timeline(id));
    }

    @GetMapping("/{id}/unified-timeline")
    public Result<List<TimelineItemVO>> unifiedTimeline(@PathVariable("id") Long id) {
        List<TimelineItemVO> timeline = workitemService.getUnifiedTimeline(id);
        guidanceService.attachInteractionStatuses(currentWorkspaceId(), id, timeline);
        return Result.ok(timeline);
    }

    @GetMapping("/{id}/unified-timeline/window")
    public Result<List<TimelineItemVO>> timelineWindow(@PathVariable("id") Long id,
            @RequestParam(value = "page", defaultValue = "0") int page, HttpServletResponse response) {
        List<TimelineItemVO> window = workitemService.getTimelineWindow(id, page);
        // Reply nesting removes rows; pagination must use the raw window's lookahead.
        boolean hasMore = window.size() > 50;
        if (hasMore) window = new java.util.ArrayList<>(window.subList(0, 50));
        response.setHeader("X-Timeline-Has-More", Boolean.toString(hasMore));
        guidanceService.attachInteractionStatuses(currentWorkspaceId(), id, window);
        return Result.ok(window);
    }

    @GetMapping("/{id}/delivery-progress")
    public Result<DeliveryProgressVO> deliveryProgress(@PathVariable("id") Long id) {
        return Result.ok(workitemService.getDeliveryProgress(id, currentWorkspaceId()));
    }

    @GetMapping("/{id}/participants")
    public Result<List<ParticipantVO>> participants(@PathVariable("id") Long id) {
        return Result.ok(workitemService.getParticipants(id, currentWorkspaceId()));
    }

    @GetMapping("/{id}/mention-candidates")
    public Result<List<ParticipantVO>> mentionCandidates(@PathVariable("id") Long id,
            @RequestParam(value = "q", required = false) String q,
            @RequestParam(value = "limit", defaultValue = "50") int limit) {
        return Result.ok(workitemService.getMentionCandidates(id, currentWorkspaceId(), q, limit));
    }

    /** Watch work item progress. Watching is a personal subscription and grants no work item write permission, so the class-level READ_ONLY applies. */
    @PostMapping("/{id}/watch")
    public Result<WatchStateVO> watch(@PathVariable("id") Long id) {
        return Result.ok(workitemWatcherService.follow(id, currentWorkspaceId(), currentUserId()));
    }

    /** Unwatch. Idempotent like watching; unwatching a nonexistent watch returns the not-watching state. */
    @DeleteMapping("/{id}/watch")
    public Result<WatchStateVO> unwatch(@PathVariable("id") Long id) {
        return Result.ok(workitemWatcherService.unfollow(id, currentWorkspaceId(), currentUserId()));
    }

    @GetMapping("/{id}/watchers")
    public Result<List<ParticipantVO>> watchers(@PathVariable("id") Long id) {
        return Result.ok(workitemWatcherService.listWatchers(id, currentWorkspaceId()));
    }

    private long currentUserId() {
        Long uid = AutoWonderContext.get().getUserId();
        if (uid == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return uid;
    }

    private long currentWorkspaceId() {
        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId == null) {
            throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        }
        return workspaceId;
    }
}

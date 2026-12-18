package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.artifact.ArtifactDao;
import com.aliyun.autowonder.artifact.ArtifactDO;
import com.aliyun.autowonder.artifact.ArtifactService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchStatus;
import com.aliyun.autowonder.dispatch.ExecutionSourceType;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.workitem.dto.WorkitemVO;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Human decisions return to the verified originating worker, never to a client-supplied target. */
@Service
public class HumanActionService {
    private final WorkitemDao workitems;
    private final WorkitemEventDao events;
    private final DispatchDao dispatches;
    private final AgentDao agents;
    private final ArtifactDao artifacts;
    private final ArtifactService artifactService;
    private final WorkitemService service;
    private final StatusNodeDao nodes;

    public HumanActionService(WorkitemDao workitems, WorkitemEventDao events, DispatchDao dispatches,
            AgentDao agents, ArtifactDao artifacts, ArtifactService artifactService,
            WorkitemService service, StatusNodeDao nodes) {
        this.workitems = workitems; this.events = events; this.dispatches = dispatches;
        this.agents = agents; this.artifacts = artifacts; this.artifactService = artifactService;
        this.service = service; this.nodes = nodes;
    }

    public record Document(long id, String name, String contentMd) { }
    public record Action(long eventId, long dispatchId, int expectedVersion, long returnAgentId,
            String returnAgentName, String summaryMd, List<Document> documents, boolean canContinue,
            String blockedReason) { }
    public record ContinueRequest(Long eventId, Integer expectedVersion, String response) { }

    public Action get(long id, long workspaceId) {
        WorkitemDO w = requireWorkitem(workitems.findById(id), workspaceId);
        Action action = resolve(w, workspaceId);
        if (action == null) return null;
        List<Document> docs = new ArrayList<>();
        String summary = action.summaryMd();
        for (ArtifactDO a : artifacts.listByDispatch(workspaceId, action.dispatchId())) {
            if (!Objects.equals(a.getTenantId(), workspaceId) || !Objects.equals(a.getWorkitemId(), id)
                    || !Objects.equals(a.getDispatchId(), action.dispatchId())
                    || ExecutionSourceType.valueOrWorkitem(a.getSourceType()) != ExecutionSourceType.WORKITEM
                    || a.getName() == null || !a.getName().matches("(?:artifacts/output/)?handoff/[^/]+[.]md")
                    || a.getSize() == null || a.getSize() < 0 || a.getSize() > 65536) continue;
            boolean isSummary = a.getName().endsWith("/summary.md");
            if (!isSummary && docs.size() >= 8) continue;
            try {
                String text = new String(artifactService.getPreviewContent(a.getId(), workspaceId).getBytes(), StandardCharsets.UTF_8);
                if (isSummary) {
                    if (summary == null || summary.isBlank()) summary = text;
                } else docs.add(new Document(a.getId(), a.getName(), text));
            } catch (RuntimeException unavailable) {
                // A missing report must not hide the source or guess a decision. Show it as unavailable.
                docs.add(new Document(a.getId(), a.getName(), null));
            }
        }
        boolean hasInstructions = (summary != null && !summary.isBlank())
                || docs.stream().anyMatch(d -> d.contentMd() != null && !d.contentMd().isBlank());
        return new Action(action.eventId(), action.dispatchId(), action.expectedVersion(), action.returnAgentId(),
                action.returnAgentName(), summary, docs, action.canContinue() && hasInstructions,
                !hasInstructions ? message("instructions_missing") : action.blockedReason());
    }

    @Transactional
    public WorkitemVO complete(long id, long workspaceId, long userId, ContinueRequest request) {
        if (request == null || request.eventId() == null || request.expectedVersion() == null
                || request.response() == null || request.response().trim().isEmpty() || request.response().length() > 8000)
            throw problem("response_required");
        WorkitemDO w = requireWorkitem(workitems.findByIdForUpdate(id, workspaceId), workspaceId);
        String response = request.response().trim();
        String hash = sha256(response);
        // Durable per-handoff receipt, checked under the same workitem lock. Retry never dispatches twice.
        for (WorkitemEventDO e : events.listByWorkitem(id)) {
            if (!WorkitemEventType.EXECUTION_CONTROL.code().equals(e.getEventType())) continue;
            JSONObject detail = detail(e);
            if ("HUMAN_ACTION_CONTINUE".equals(detail.getString("origin"))
                    && Objects.equals(detail.getLong("humanActionEventId"), request.eventId())) {
                if (!Objects.equals(e.getActorRef(), userId) || !hash.equals(detail.getString("responseSha256")))
                    throw problem("stale");
                return service.get(id);
            }
        }
        if (!"HUMAN".equals(w.getAssigneeType()) || !Objects.equals(w.getAssigneeRef(), userId)) {
            throw problem("stale");
        }
        Action action = get(id, workspaceId);
        if (action == null || action.eventId() != request.eventId()
                || !Objects.equals(w.getVersion(), request.expectedVersion())) throw problem("stale");
        if (!action.canContinue()) {
            throw problem("stale");
        }
        // Persist the user's actual statement, not an invented approval or a successful validation.
        String comment = message("response_heading") + "\n\n" + response + "\n\n"
                + SystemMessages.render("workitem.human_action.return_note", new Object[]{action.returnAgentName(), action.dispatchId()},
                    "Returned to originating worker for verification");
        service.addComment(id, comment, workspaceId, userId);
        WorkitemVO result = service.assign(id, "AGENT", action.returnAgentId(), null, null, null,
                "human-action-" + action.eventId(), workspaceId, userId);
        WorkitemEventDO receipt = new WorkitemEventDO();
        receipt.setTenantId(workspaceId); receipt.setWorkitemId(id);
        receipt.setEventType(WorkitemEventType.EXECUTION_CONTROL.code());
        receipt.setActorType("HUMAN"); receipt.setActorRef(userId);
        JSONObject d = new JSONObject(); d.put("action", "START"); d.put("phase", "CONFIRMED");
        d.put("origin", "HUMAN_ACTION_CONTINUE"); d.put("humanActionEventId", action.eventId());
        d.put("sourceDispatchId", action.dispatchId()); d.put("agentId", action.returnAgentId());
        d.put("responseSha256", hash); receipt.setDetailJson(d.toJSONString()); events.insert(receipt);
        return result;
    }

    private Action resolve(WorkitemDO w, long workspaceId) {
        if (!"HUMAN".equals(w.getAssigneeType()) || w.getAssigneeRef() == null) return null;
        var node = w.getStatusNodeId() == null ? null : nodes.findById(w.getStatusNodeId());
        if (node == null || WorkitemClassificationEvaluator.isFinishedCategory(node.getCategory())) return null;
        WorkitemEventDO latest = events.listByWorkitem(w.getId()).stream()
                .filter(e -> "ASSIGN".equals(e.getEventType()))
                .max(Comparator.comparing(WorkitemEventDO::getId)).orElse(null);
        if (latest == null || !"AGENT".equals(latest.getActorType()) || latest.getActorRef() == null
                || !"HUMAN".equals(detail(latest).getString("toType"))
                || !String.valueOf(w.getAssigneeRef()).equals(latest.getToVal())) return null;
        List<DispatchDO> rows = dispatches.listByWorkitem(workspaceId, w.getId());
        JSONObject assignment = detail(latest);
        Long explicitSource;
        try {
            explicitSource = assignment.getLong("sourceDispatchId");
        } catch (RuntimeException invalidSource) {
            return null;
        }
        if (assignment.containsKey("sourceDispatchId") && explicitSource == null) return null;
        DispatchDO source = rows.stream().filter(d -> Objects.equals(d.getAgentId(), latest.getActorRef())
                && Objects.equals(d.getTenantId(), workspaceId) && Objects.equals(d.getWorkitemId(), w.getId())
                && d.executionSourceType() == ExecutionSourceType.WORKITEM
                && (explicitSource != null ? explicitSource.equals(d.getId())
                    : d.getGmtCreate() != null && latest.getGmtCreate() != null && !d.getGmtCreate().after(latest.getGmtCreate())))
                .max(Comparator.comparing(DispatchDO::getId)).orElse(null);
        if (source == null) return null;
        AgentDO agent = agents.findById(source.getAgentId());
        if (agent == null || !Objects.equals(agent.getTenantId(), workspaceId)) return null;
        boolean busy = rows.stream().anyMatch(d -> !DispatchStatus.isTerminal(d.getStatus()));
        boolean available = "ONLINE".equals(agent.getStatus()) && !busy;
        return new Action(latest.getId(), source.getId(), w.getVersion(), agent.getId(), agent.getName(),
                assignment.getString("reason"), List.of(), available,
                busy ? message("busy") : available ? null : message("unavailable"));
    }

    private WorkitemDO requireWorkitem(WorkitemDO w, long workspaceId) {
        if (w == null || !Objects.equals(w.getTenantId(), workspaceId) || Integer.valueOf(1).equals(w.getIsDeleted()))
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        return w;
    }
    private static JSONObject detail(WorkitemEventDO e) {
        try { JSONObject value = e.getDetailJson() == null ? null : JSON.parseObject(e.getDetailJson()); return value == null ? new JSONObject() : value; }
        catch (RuntimeException ignored) { return new JSONObject(); }
    }
    private static String message(String key) {
        return SystemMessages.render("workitem.human_action." + key, new Object[0], key);
    }
    private static BizException problem(String key) {
        return BizException.keyed(ErrorCode.PARAM_INVALID, "workitem.human_action." + key, new Object[0], key);
    }
    private static String sha256(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}

package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.dispatch.*;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.notification.NotifyEvent;
import com.aliyun.autowonder.notification.NotifyService;
import com.aliyun.autowonder.sdlc.SdlcDao;
import com.aliyun.autowonder.workitem.*;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Component;

import java.util.*;

import static com.aliyun.autowonder.listener.ListenerRules.require;

@Component
class ListenerActions {
    private final AgentSdlcResolver resolver;
    private final AgentRoleResolver roles;
    private final SdlcDao flows;
    private final DispatchDao dispatches;
    private final DispatchWorkflowSnapshotStore snapshots;
    private final HandoffService handoffs;
    private final NotifyService notifications;
    private final WorkitemCommentDao comments;

    ListenerActions(AgentSdlcResolver resolver, AgentRoleResolver roles, SdlcDao flows,
                    DispatchDao dispatches, DispatchWorkflowSnapshotStore snapshots, @Lazy HandoffService handoffs,
                    NotifyService notifications, WorkitemCommentDao comments) {
        this.resolver=resolver;
        this.roles=roles;
        this.flows=flows;
        this.dispatches=dispatches;
        this.snapshots=snapshots;
        this.handoffs=handoffs;
        this.notifications=notifications;
        this.comments=comments;
    }

    record Target(long agent,long flow,long step) {}

    Target target(long workspace, JSONObject route) {
        String agentRef=route.getString("agentRef");
        Long agent=agentRef.matches("[1-9][0-9]*") ? Long.valueOf(agentRef) : roles.resolveOnlineAgentId(workspace,agentRef);
        require(agent!=null,"agentRef");
        Long id=resolver.resolveSdlcId(workspace,agent);
        var flow=id==null?null:flows.findById(id);
        String ref=route.getString("sdlcRef");
        require(flow!=null && Objects.equals(flow.getTenantId(),workspace) && Set.of("ENABLED","ACTIVE").contains(flow.getStatus())
                && (ref.equals(String.valueOf(id)) || ref.equals(flow.getName())),"sdlcRef");
        var entry=resolver.firstStep(workspace,id);
        require(entry!=null && !"active_listener".equals(entry.getKind()),"entryStep");
        return new Target(agent,id,entry.getId());
    }

    private Target continuation(ListenerRuns.Run run, JSONObject route) {
        var source=dispatches.findById(run.dispatch);
        var snapshot=snapshots.find(run.workspace,run.dispatch);
        require(source!=null && snapshot!=null && snapshot.fencedBy()==null,"dispatchId");
        var wait=run.data.getJSONObject("wait");
        var frozen=new JSONObject(snapshot.workflow());
        require(frozen.getJSONObject("listenerWait").get("workflowDigest").equals(wait.get("workflowDigest")),"workflowDigest");
        if ("continue".equals(route.get("action")) && !wait.containsKey("continueStepId")) return null;
        var next=frozen.getJSONArray("listenerPlan").toJavaList(JSONObject.class).stream()
                .filter(s->"continue".equals(route.get("action")) ? s.getLong("id").equals(wait.getLong("continueStepId"))
                        : route.getString("stepCode").equals(s.get("code"))).findFirst()
                .orElseThrow(()->ListenerService.error("STEP_NOT_FOUND","stepCode"));
        require(!"active_listener".equals(next.get("kind")),"stepCode");
        return new Target(source.getAgentId(),snapshot.sdlcId(),next.getLongValue("id"));
    }

    Long perform(WorkitemDO work, List<ListenerRuns.Run> group, JSONObject route, String actionId) {
        var run=group.getFirst();
        String action=route.getString("action");
        boolean timeout="request_human_review".equals(action);
        String key=timeout ? "listener.timeout" : "listener.events";
        String detail=summary(group,route);
        Object[] args={String.valueOf(work.getId()),detail};
        String content=SystemMessages.render(key,args,key);
        if ("handoff".equals(action) && route.get("instruction") instanceof String text && !text.isBlank()) {
            content+="\n\n"+text;
        }
        if ("notify".equals(action) || timeout) {
            Long human="HUMAN".equals(work.getAssigneeType())?work.getAssigneeRef():work.getAssignOperatorId();
            if (human==null || human<=0) human=work.getCreatorId();
            require(human!=null && human>0,"recipient");
            NotifyEvent event=new NotifyEvent();
            event.setTenantId(run.workspace);
            event.setType("WORKITEM_INPUT_REQUIRED");
            event.setTitleKey("listener.title");
            event.setTitle(SystemMessages.render("listener.title",null,"listener.title"));
            event.setContentKey(key);
            event.setContentArgs(args);
            event.setContent(content);
            event.setLink("/workitems/"+run.workitem+"?workspaceId="+run.workspace);
            event.setRefType("WORKITEM");
            event.setRefId(run.workitem);
            event.setRecipientIds(List.of(human));
            notifications.notify(event);
            if (timeout) {
                var result=handoffs.handle(run.workspace,run.workitem,run.dispatch,String.valueOf(human),"HUMAN");
                require(result.status()==HandoffResult.Status.HUMAN_ASSIGNED,"humanHandoff");
            }
            return null;
        }
        WorkitemCommentDO comment=new WorkitemCommentDO();
        comment.setTenantId(run.workspace);
        comment.setWorkitemId(run.workitem);
        comment.setAuthorType("SYSTEM");
        comment.setAuthorRef(0L);
        comment.setContentMd(content);
        comments.insert(comment);
        if ("comment".equals(action)) return null;
        var target="handoff".equals(action)?target(run.workspace,route):continuation(run,route);
        if (target==null) return null;
        return handoffs.listenerHandoff(run.workspace,run.workitem,run.dispatch,target.agent,target.flow,target.step,actionId);
    }

    // Acknowledgements cover exactly the references in this batch. Re-query the rest
    // before the next handoff, so a discussion resolved in the meantime is not replayed.
    static String summary(List<ListenerRuns.Run> group,JSONObject route) {
        if ("request_human_review".equals(route.get("action"))) return "";
        int limit="notify".equals(route.get("action")) ? 830 : 6000;
        StringJoiner text=new StringJoiner("; ");
        for (var run:group) {
            var events=run.data.getJSONArray("pending");
            if (events==null) continue;
            var sent=new ArrayList<JSONObject>();
            var fields=run.data.getJSONObject("target");
            String target=String.join(" / ",fields.values().stream().map(String::valueOf).toList());
            if (target.length()>256) target=run.id;
            for (var event:events.toJavaList(JSONObject.class)) {
                String id=Objects.toString(event.get("id"),event.getString("key"));
                String line=target+" #"+id+" "+Objects.toString(event.get("summary"),"");
                if (text.length()+line.length()+2>limit) break;
                text.add(line);
                sent.add(event);
            }
            if (sent.size()<events.size()) {
                run.due=Math.min(run.due,System.currentTimeMillis()+15000);
                run.data.put("pending",sent);
            }
        }
        String safe=text.toString().replaceAll("[<>\\[\\]`@]"," ");
        return safe;
    }
}

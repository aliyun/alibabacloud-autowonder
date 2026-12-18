package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.dispatch.AgentSdlcResolver;
import com.aliyun.autowonder.dispatch.HandoffService;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerEvents.Pending;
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
    private final SdlcDao flows;
    private final HandoffService handoffs;
    private final NotifyService notifications;
    private final WorkitemCommentDao comments;
    private final WorkitemService workitems;

    ListenerActions(AgentSdlcResolver resolver, SdlcDao flows,
                    @Lazy HandoffService handoffs, NotifyService notifications, WorkitemCommentDao comments,
                    @Lazy WorkitemService workitems) {
        this.resolver=resolver;
        this.flows=flows;
        this.handoffs=handoffs;
        this.notifications=notifications;
        this.comments=comments;
        this.workitems=workitems;
    }

    record Target(long agent,long flow,long step) {}

    Target target(long workspace, JSONObject route) {
        long agent=route.getLongValue("agentRef");
        require(agent>0,"agentRef");
        Long id=resolver.resolveSdlcId(workspace,agent);
        var flow=id==null?null:flows.findById(id);
        require(flow!=null && Objects.equals(flow.getTenantId(),workspace) && Set.of("ENABLED","ACTIVE").contains(flow.getStatus())
                && id.equals(route.getLong("sdlcRef")),"sdlcRef");
        var entry=resolver.firstStep(workspace,id);
        require(entry!=null,"entryStep");
        return new Target(agent,id,entry.getId());
    }

    Long perform(WorkitemDO work, List<Pending> group, JSONObject route, String actionId) {
        var run=group.getFirst().run();
        String action=route.getString("action");
        if ("complete".equals(action)) {
            if (!workitems.completeFromListener(work)) throw ListenerService.error("COMPLETION_BLOCKED","status");
            return null;
        }
        boolean notify="notify".equals(action);
        require(notify || Set.of("handoff","comment").contains(action),"action");
        for (String detail:summaries(group,notify?830:6000)) {
            Object[] args={String.valueOf(work.getId()),detail};
            String content=SystemMessages.render("listener.events",args,"listener.events");
            if (notify) {
                Long human="HUMAN".equals(work.getAssigneeType())?work.getAssigneeRef():work.getAssignOperatorId();
                if (human==null || human<=0) human=work.getCreatorId();
                require(human!=null && human>0,"recipient");
                NotifyEvent event=new NotifyEvent();
                event.setTenantId(run.workspace);
                event.setType("WORKITEM_INPUT_REQUIRED");
                event.setTitleKey("listener.title");
                event.setTitle(SystemMessages.render("listener.title",null,"listener.title"));
                event.setContentKey("listener.events");
                event.setContentArgs(args);
                event.setContent(content);
                event.setLink("/workitems/"+run.workitem+"?workspaceId="+run.workspace);
                event.setRefType("WORKITEM");
                event.setRefId(run.workitem);
                event.setRecipientIds(List.of(human));
                notifications.notify(event);
            } else {
                WorkitemCommentDO comment=new WorkitemCommentDO();
                comment.setTenantId(run.workspace);
                comment.setWorkitemId(run.workitem);
                comment.setAuthorType("SYSTEM");
                comment.setAuthorRef(0L);
                comment.setContentMd(content);
                comments.insert(comment);
            }
        }
        if (!"handoff".equals(action)) return null;
        var target=target(run.workspace,route);
        return handoffs.listenerHandoff(run.workspace,run.workitem,run.dispatch,target.agent,target.flow,target.step,actionId);
    }

    // Send every reference even for large batches; split the text, not the assignment.
    static List<String> summaries(List<Pending> group,int limit) {
        List<String> chunks=new ArrayList<>();
        StringJoiner text=new StringJoiner("; ");
        for (Pending pending:group) {
            var run=pending.run();
            var fields=run.data.getJSONObject("target");
            var event=pending.event();
            String target=String.join(" / ",fields.values().stream().map(String::valueOf).toList());
            if (target.isBlank() || target.length()>256) target=run.id;
            String line=target+" "+event.get("type")+" #"+event.get("id")+" "+Objects.toString(event.get("summary"),"");
            line=line.replaceAll("[<>\\[\\]`@\\p{Cntrl}]"," ");
            if (line.length()>limit) line=line.substring(0,limit-1)+"…";
            if (text.length()>0 && text.length()+line.length()+2>limit) {
                chunks.add(text.toString());
                text=new StringJoiner("; ");
            }
            text.add(line);
        }
        if (text.length()>0) chunks.add(text.toString());
        return chunks;
    }
}

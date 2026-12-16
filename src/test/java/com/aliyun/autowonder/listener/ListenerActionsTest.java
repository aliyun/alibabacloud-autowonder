package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.integration.common.ExternalWorkitemLinkDao;
import com.aliyun.autowonder.statemachine.*;
import com.aliyun.autowonder.workitem.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ListenerActionsTest {
    @Mock WorkitemDao work;
    @Mock WorkitemEventDao events;
    @Mock StatusNodeDao nodes;
    @Mock StatusTransitionDao transitions;
    @Mock ApplicationEventPublisher publisher;
    @Mock DispatchDao dispatches;
    @Mock ExternalWorkitemLinkDao links;
    @InjectMocks WorkitemService workitems;

    @Test void completionUsesAnUnambiguousAllowedTransitionAndAuditsTheSystemActor() {
        var item=new WorkitemDO();
        item.setId(2L);
        item.setTenantId(1L);
        item.setStatusNodeId(3L);
        item.setTemplateId(4L);
        item.setVersion(6);
        var done=done(5L);
        when(nodes.listByTemplateId(4L)).thenReturn(List.of(done));
        assertFalse(workitems.completeFromListener(item));
        var second=done(8L);
        when(nodes.listByTemplateId(4L)).thenReturn(List.of(done,second));
        when(transitions.findByTemplateFromTo(4L,3L,5L)).thenReturn(new StatusTransitionDO());
        when(transitions.findByTemplateFromTo(4L,3L,8L)).thenReturn(new StatusTransitionDO());
        assertFalse(workitems.completeFromListener(item));
        verifyNoInteractions(events);
        when(nodes.listByTemplateId(4L)).thenReturn(List.of(done));
        when(nodes.findById(5L)).thenReturn(done);
        when(work.updateStatus(2L,1L,5L,6,null)).thenReturn(1);
        when(work.findById(2L)).thenReturn(item);
        assertTrue(workitems.completeFromListener(item));
        verify(events).insert(argThat(event -> "SYSTEM".equals(event.getActorType())
                && event.getDetailJson().contains("LISTENER") && "done".equals(event.getToVal())));
    }

    private static StatusNodeDO done(long id) {
        var node=new StatusNodeDO();
        node.setId(id);
        node.setTemplateId(4L);
        node.setTenantId(1L);
        node.setCategory("DONE");
        node.setCode("done");
        return node;
    }
}

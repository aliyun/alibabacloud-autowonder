package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.conversation.*;
import com.aliyun.autowonder.im.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.util.function.Supplier;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class WeComChannelSinkTest {
    final AgentConversationTurnDao turns = mock(AgentConversationTurnDao.class);
    final WeComBindingDao bindings = mock(WeComBindingDao.class);
    final PlatformImChannelConfigService configs = mock(PlatformImChannelConfigService.class);
    final ImDeliveryFence fence = mock(ImDeliveryFence.class);
    final WeComConnectionManager connections = mock(WeComConnectionManager.class);
    final ObjectMapper json = new ObjectMapper();
    final WeComChannelSink sink = new WeComChannelSink(turns, bindings, configs, fence, connections, json);
    AgentConversationDO conversation() throws Exception {
        when(fence.run(any())).thenAnswer(call -> ((Supplier<?>)call.getArgument(0)).get());
        var conversation = new AgentConversationDO(); conversation.setId(9L); conversation.setTenantId(2L);
        conversation.setAgentId(3L); conversation.setChannelConversationId("shared:wecom:1:group-1");
        var route = ImRouteSnapshot.shared("WECOM",1L,4L,5L,6L,2L,3L,"group-1",7L,100L);
        var turn = new AgentConversationTurnDO(); turn.setConversationId(9L);
        turn.setSourceContext(json.writeValueAsString(new WeComInboundService.Source("msg-1",conversation.getChannelConversationId(),route)));
        when(turns.findByExternalMsgId(2L,"msg-1")).thenReturn(turn);
        var binding = new WeComBinding(); binding.setId(1L); binding.setAgentId(3L); binding.setRouteVersion(5L);
        binding.setPlatformConfigId(4L); binding.setGroupId("group-1"); binding.setStatus("ENABLED");
        when(bindings.find(2L,1L,true)).thenReturn(binding);
        var config = new PlatformImChannelConfigDO(); config.setId(4L); config.setProvider("WECOM"); config.setEnabled(1); config.setRouteVersion(6L);
        when(configs.lockGroupChatForDelivery("WECOM")).thenReturn(config);
        return conversation;
    }
    @Test void checksTheOriginalRouteInsideTheFenceBeforeSending() throws Exception {
        sink.deliverReply(conversation(),"reply","msg-1");
        verify(configs).lockSelection();
        verify(connections).sendMarkdown(any(),eq("group-1"),eq("reply"));
    }
    @Test void rebindingCancelsTheOldReplyWithoutSendingToEitherAgent() throws Exception {
        var conversation=conversation(); bindings.find(2L,1L,true).setRouteVersion(8L);
        assertThrows(ImDeliveryTargetChangedException.class,()->sink.deliverReply(conversation,"reply","msg-1"));
        verifyNoInteractions(connections);
    }
    @Test void acknowledgementLossIsUnknownRatherThanSafeToRetry() throws Exception {
        var conversation=conversation();
        doThrow(new WeComTransportException("ack_timeout",true,false)).when(connections).sendMarkdown(any(),anyString(),anyString());
        assertThrows(ImDeliveryUnknownException.class,()->sink.deliverReply(conversation,"reply","msg-1"));
    }
}

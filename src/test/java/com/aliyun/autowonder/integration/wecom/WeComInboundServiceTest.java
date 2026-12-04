package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.conversation.AgentConversationService;
import com.aliyun.autowonder.im.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class WeComInboundServiceTest {
    final WeComBindingDao bindings = mock(WeComBindingDao.class);
    final AgentConversationService conversations = mock(AgentConversationService.class);
    final ImChannelAdmissionService admission = mock(ImChannelAdmissionService.class);
    final PlatformImChannelConfigService configs = mock(PlatformImChannelConfigService.class);
    final WeComConnectionManager connections = mock(WeComConnectionManager.class);
    final List<String> replies = new ArrayList<>();
    final Consumer<String> reply = replies::add;
    final ObjectMapper json = new ObjectMapper();
    final WeComInboundService inbound = new WeComInboundService(bindings, conversations, admission, configs, connections, json);
    PlatformImChannelConfigDO config() {
        var c = new PlatformImChannelConfigDO(); c.setId(4L); c.setPurpose("GROUP_CHAT"); c.setProvider("WECOM"); c.setAppKey("bot-1"); c.setEnabled(1); c.setRouteVersion(2L); return c;
    }
    void prepare(PlatformImChannelConfigDO config) {
        when(configs.selectionGeneration()).thenReturn(7L); when(admission.allowsManagement("WECOM")).thenReturn(true);
        when(configs.findGroupChat("WECOM")).thenReturn(config);
        var b = new WeComBinding(); b.setId(1L); b.setTenantId(2L); b.setAgentId(3L); b.setPlatformConfigId(4L); b.setGroupId("group-1"); b.setStatus("ENABLED"); b.setRouteVersion(5L);
        when(bindings.findGroup(4L,"group-1")).thenReturn(b); when(bindings.find(2L,1L,true)).thenReturn(b);
        when(admission.admit(eq("WECOM"),any(),any())).thenAnswer(call -> {
            ImChannelAdmissionService.ReceiptWriter writer = call.getArgument(2);
            var context = new ImChannelAdmissionService.Context("WECOM","WECOM",7L,Instant.EPOCH,config);
            if (!writer.alreadyReceived(context)) writer.persist(context);
            return null;
        });
    }
    String frame(String text) { return "{\"body\":{\"aibotid\":\"bot-1\",\"msgid\":\"message-1\",\"chattype\":\"group\",\"chatid\":\"group-1\",\"from\":{\"userid\":\"user-1\"},\"msgtype\":\"text\",\"text\":{\"content\":\""+text+"\"}}}"; }
    @Test void persistsTenantScopedTurnWithImmutableSecretFreeRouteAndDeduplicates() throws Exception {
        var c = config(); prepare(c); inbound.handle(c,7L,json.readTree(frame("hello")),reply);
        var source = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(conversations).submitTurn(eq(2L),eq(3L),eq("WECOM"),eq("shared:wecom:1:group-1"),eq("hello"),eq("wecom:4:message-1"),source.capture());
        var route = json.readValue(source.getValue(),WeComInboundService.Source.class).route();
        assertEquals(5L,route.bindingRouteVersion()); assertEquals(2L,route.configRouteVersion()); assertEquals(7L,route.selectionGeneration());
        assertFalse(source.getValue().contains("secret"));
        clearInvocations(conversations); when(conversations.hasExternalMessage(2L,"wecom:4:message-1")).thenReturn(true);
        inbound.handle(c,7L,json.readTree(frame("hello")),reply); verify(conversations,never()).submitTurn(any(),any(),anyString(),anyString(),anyString(),anyString(),anyString());
    }
    @Test void ignoresOldConnectionGenerationUnboundGroupsAndSingleChats() throws Exception {
        var c=config(); prepare(c); inbound.handle(c,6L,json.readTree(frame("hello")),reply);
        when(bindings.findGroup(4L,"group-1")).thenReturn(null); inbound.handle(c,7L,json.readTree(frame("hello")),reply);
        inbound.handle(c,7L,json.readTree(frame("hello").replace("\"group\"","\"single\"")),reply);
        verify(conversations,never()).submitTurn(any(),any(),anyString(),anyString(),anyString(),anyString(),anyString());
    }
    @Test void groupInfoDoesNotCreateAnAgentTurn() throws Exception {
        var c = config();
        prepare(c);
        for (String command : new String[]{"群信息", "@共享机器人 群信息", "@共享机器人\u2005群信息"}) {
            inbound.handle(c, 7L, json.readTree(frame(command)), reply);
        }
        assertEquals(3, replies.size());
        assertTrue(replies.stream().allMatch(content -> content.contains("group-1")));
        verifyNoInteractions(bindings, connections, conversations);
    }

    @Test void rejectsGroupInfoFromStaleConnectionsAndDoesNotMatchLongerMessages() throws Exception {
        var c = config();
        prepare(c);
        inbound.handle(c, 6L, json.readTree(frame("@共享机器人\u2005群信息")), reply);
        inbound.handle(c, 7L, json.readTree(frame("@共享机器人 群信息 附加")), reply);
        assertTrue(replies.isEmpty());
        verify(conversations).submitTurn(eq(2L), eq(3L), eq("WECOM"), eq("shared:wecom:1:group-1"),
                eq("@共享机器人 群信息 附加"), eq("wecom:4:message-1"), anyString());
    }
}

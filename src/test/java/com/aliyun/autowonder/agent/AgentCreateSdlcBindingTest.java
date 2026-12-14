package com.aliyun.autowonder.agent;

import com.aliyun.autowonder.agent.dto.AgentVO;
import com.aliyun.autowonder.agent.dto.CreateAgentRequest;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.squad.SquadService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.any;

/**
 * JSON contract of POST /api/agents: the new optional sdlcId must enter the DTO through real Jackson
 * deserialization and be passed through unchanged by the controller to the service; legacy clients
 * that omit the field keep null.
 */
class AgentCreateSdlcBindingTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @AfterEach
    void tearDown() {
        AutoWonderContext.destroy();
    }

    private AgentController controller(AgentService service) {
        AutoWonderContext.get().setCurrentWorkspaceId(100L);
        AutoWonderContext.get().setUserId(7L);
        return new AgentController(service, mock(SquadService.class));
    }

    @Test
    void createDeserializesSdlcIdFromJsonAndPassesItToService() throws Exception {
        AgentService service = mock(AgentService.class);
        AgentVO vo = new AgentVO();
        vo.setId(1L);
        when(service.create(any(CreateAgentRequest.class), eq(100L), eq(7L))).thenReturn(vo);

        CreateAgentRequest req = mapper.readValue(
                "{\"name\":\"Bind flow\",\"roleName\":\"frontend developer\",\"roleCode\":\"FRONTEND_DEV\",\"sdlcId\":7}",
                CreateAgentRequest.class);

        controller(service).create(req);

        verify(service).create(
                argThat((CreateAgentRequest r) -> Long.valueOf(7L).equals(r.getSdlcId())), eq(100L), eq(7L));
    }

    @Test
    void createKeepsLegacyPayloadWithoutSdlcIdCompatible() throws Exception {
        AgentService service = mock(AgentService.class);
        when(service.create(any(CreateAgentRequest.class), eq(100L), eq(7L))).thenReturn(new AgentVO());

        CreateAgentRequest req = mapper.readValue(
                "{\"name\":\"Legacy client\",\"roleName\":\"frontend developer\",\"roleCode\":\"FRONTEND_DEV\"}",
                CreateAgentRequest.class);

        controller(service).create(req);

        verify(service).create(
                argThat((CreateAgentRequest r) -> r.getSdlcId() == null), eq(100L), eq(7L));
    }

    @Test
    void createTreatsExplicitNullSdlcIdAsUnbound() throws Exception {
        AgentService service = mock(AgentService.class);
        when(service.create(any(CreateAgentRequest.class), eq(100L), eq(7L))).thenReturn(new AgentVO());

        CreateAgentRequest req = mapper.readValue(
                "{\"name\":\"Clear flow\",\"roleName\":\"frontend developer\",\"roleCode\":\"FRONTEND_DEV\",\"sdlcId\":null}",
                CreateAgentRequest.class);

        assertNull(req.getSdlcId());
        controller(service).create(req);

        verify(service).create(
                argThat((CreateAgentRequest r) -> r.getSdlcId() == null), eq(100L), eq(7L));
    }
}

package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.access.WorkspaceDomainReadOnlyException;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.sdlc.SdlcDO;
import com.aliyun.autowonder.sdlc.SdlcDao;
import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SdlcGenAdapterTest {

    private SdlcDao sdlcDao;
    private SdlcStepDao sdlcStepDao;
    private WorkspaceMemberDao workspaceMemberDao;
    private SdlcGenAdapter adapter;

    @BeforeEach
    void setUp() {
        sdlcDao = mock(SdlcDao.class);
        sdlcStepDao = mock(SdlcStepDao.class);
        workspaceMemberDao = mock(WorkspaceMemberDao.class);
        doAnswer(inv -> { ((SdlcDO) inv.getArgument(0)).setId(1L); return null; })
                .when(sdlcDao).insert(any(SdlcDO.class));
        adapter = new SdlcGenAdapter(sdlcDao, sdlcStepDao, new WorkspaceDomainGuard(workspaceMemberDao));
        AutoWonderContext.get().setUserId(7L);
    }

    @AfterEach
    void tearDown() {
        AutoWonderContext.destroy();
    }

    @Test
    void persistConfirmedResultIsBlockedBeforeAnyWriteWhenOperatorForbidsSdlcDomain() {
        WorkspaceMemberDO member = new WorkspaceMemberDO();
        member.setStatus(0);
        member.setIsDeleted(0);
        member.setAccessLevel("READ_WRITE");
        member.setReadOnlyDomains("[\"SDLC\"]");
        when(workspaceMemberDao.findByWorkspaceAndUser(100L, 7L)).thenReturn(member);
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        String json = "{\"name\":\"x\",\"steps\":[{\"order\":1,\"name\":\"s\",\"instructionMd\":\"i\"}]}";

        assertThrows(WorkspaceDomainReadOnlyException.class,
                () -> adapter.persistConfirmedResult(session, json));

        verify(sdlcDao, never()).insert(any(SdlcDO.class));
        verify(sdlcStepDao, never()).insert(any(SdlcStepDO.class));
    }

    @Test
    void sceneIsSdlcGen() {
        assertEquals(AiConstants.Scene.SDLC_GEN, adapter.scene());
    }

    @Test
    void validateRejectsEmptySteps() {
        String json = "{\"steps\":[]}";
        assertNotNull(adapter.validateResult(json));
    }

    @Test
    void systemPromptForcesJsonOnlyAndForbidsLocalFileOperations() {
        String prompt = adapter.buildSystemPrompt(new AiSessionDO());

        assertTrue(prompt.contains("Output only one JSON object"));
        assertTrue(prompt.contains("Do not write files"));
        assertTrue(prompt.contains("never generate Markdown files"));
        assertTrue(prompt.contains("Requirement sufficiency analysis"));
        assertTrue(prompt.contains("aone mcp"));
        assertTrue(prompt.contains("autowonder work item comments"));
    }

    @Test
    void validateAcceptsValidSteps() {
        Map<String, Object> step = new LinkedHashMap<>();
        step.put("order", 1);
        step.put("name", "Design");
        step.put("kind", "analysis");
        step.put("instructionMd", "Understand the requirements and produce an implementation plan");
        String json = JSON.toJSONString(Map.of("steps", List.of(step)));
        assertNull(adapter.validateResult(json));
    }

    @Test
    void validateAcceptsJsonEmbeddedInWeakModelText() {
        String json = """
                OK, here is the result:
                {"name":"Autowonder R&D workflow","steps":[{"order":1,"name":"Requirement sufficiency analysis","kind":"analysis","instructionMd":"Analyze whether the current context is sufficient to complete the task."}]}
                Do not write these to files.
                """;

        assertNull(adapter.validateResult(json));
    }

    @Test
    void validateAcceptsJsonWithTrailingWeakModelText() {
        String json = """
                {"name":"Autowonder R&D workflow","steps":[{"order":1,"name":"Requirement sufficiency analysis","kind":"analysis","instructionMd":"Analyze whether the current context is sufficient to complete the task."}]}
                Do not write the above content to files.
                """;

        assertNull(adapter.validateResult(json));
    }

    @Test
    void persistCreatesSdlcAndSteps() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setBizRefId(null);

        Map<String, Object> step1 = new LinkedHashMap<>();
        step1.put("order", 1);
        step1.put("name", "Design");
        step1.put("kind", "analysis");
        step1.put("instructionMd", "Understand the requirements and produce an implementation plan");
        step1.put("checklist", List.of("Confirm scope", "Identify risks"));
        step1.put("gatePolicy", Map.of("requiresReview", true));
        step1.put("required", true);
        step1.put("timeoutSeconds", 600);
        step1.put("retryBudget", 1);

        String json = JSON.toJSONString(Map.of(
                "name", "AI Generated Flow",
                "steps", List.of(step1)));

        adapter.persistConfirmedResult(session, json);

        ArgumentCaptor<SdlcDO> sdlcCap = ArgumentCaptor.forClass(SdlcDO.class);
        verify(sdlcDao).insert(sdlcCap.capture());
        assertEquals("AI Generated Flow", sdlcCap.getValue().getName());
        assertEquals("DRAFT", sdlcCap.getValue().getStatus());
        assertEquals(0, sdlcCap.getValue().getIsDefault());
        ArgumentCaptor<SdlcStepDO> cap = ArgumentCaptor.forClass(SdlcStepDO.class);
        verify(sdlcStepDao).insert(cap.capture());
        assertEquals("Design", cap.getValue().getName());
        assertEquals(1, cap.getValue().getStepOrder());
        assertEquals("analysis", cap.getValue().getKind());
        assertEquals("Understand the requirements and produce an implementation plan", cap.getValue().getInstructionMd());
        assertEquals("[\"Confirm scope\",\"Identify risks\"]", cap.getValue().getChecklistJson());
        assertEquals("{\"requiresReview\":true}", cap.getValue().getGatePolicyJson());
        assertEquals(true, cap.getValue().getRequired());
        assertEquals(600, cap.getValue().getTimeoutSeconds());
        assertEquals(1, cap.getValue().getRetryBudget());
    }
}

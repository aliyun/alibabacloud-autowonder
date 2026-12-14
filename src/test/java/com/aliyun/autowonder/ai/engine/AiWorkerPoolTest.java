package com.aliyun.autowonder.ai.engine;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiMessageDO;
import com.aliyun.autowonder.ai.AiMessageDao;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.ai.AiSessionDao;
import com.aliyun.autowonder.ai.adapter.AgentConfigGenAdapter;
import com.aliyun.autowonder.ai.adapter.SceneAdapter;
import com.aliyun.autowonder.ai.adapter.SceneRegistry;
import com.aliyun.autowonder.aiusage.AiUsageService;
import com.aliyun.autowonder.redis.RedisManager;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.websocket.NodeIdentity;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AiWorkerPoolTest {

    private AiSessionDao sessionDao;
    private AiMessageDao messageDao;
    private SceneRegistry sceneRegistry;
    private CliExecutor cliExecutor;
    private AiStreamPublisher streamPublisher;
    private RedisManager redisManager;
    private NodeIdentity nodeIdentity;
    private AiUsageService aiUsageService;
    private RepoDao repoDao;
    private RepoWorkspacePreparer repoWorkspacePreparer;
    private AiWorkerPool workerPool;

    @BeforeEach
    void setUp() {
        sessionDao = mock(AiSessionDao.class);
        messageDao = mock(AiMessageDao.class);
        sceneRegistry = mock(SceneRegistry.class);
        cliExecutor = mock(CliExecutor.class);
        streamPublisher = mock(AiStreamPublisher.class);
        redisManager = mock(RedisManager.class);
        nodeIdentity = mock(NodeIdentity.class);
        when(nodeIdentity.getNodeId()).thenReturn("node-1");
        aiUsageService = mock(AiUsageService.class);
        repoDao = mock(RepoDao.class);
        repoWorkspacePreparer = mock(RepoWorkspacePreparer.class);
        workerPool = new AiWorkerPool(sessionDao, messageDao, sceneRegistry, cliExecutor,
                streamPublisher, redisManager, nodeIdentity, aiUsageService, repoDao,
                repoWorkspacePreparer,
                2, 10);
    }

    @Test
    void executeSessionMarksFailedWhenReadBoundaryDeniesForbiddenDomain() {
        AiSessionDO session = new AiSessionDO();
        session.setId(1L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.CLARIFICATION);
        session.setCreatorId(7L);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.CLARIFICATION)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenThrow(
                new com.aliyun.autowonder.access.WorkspaceDomainReadOnlyException(
                        com.aliyun.autowonder.access.WorkspaceDomain.REPO, "create an AI session", null));

        workerPool.executeSession(session, null);

        // Terminal failure instead of staying stuck in QUEUED; no repo preparation, no CLI execution.
        verify(sessionDao).updateFailed(eq(1L), eq(100L), contains("create an AI session"), eq(0));
        verify(streamPublisher).publishStatus(1L, 100L, AiConstants.Status.FAILED);
        verifyNoInteractions(repoWorkspacePreparer);
        verifyNoInteractions(cliExecutor);
    }

    @Test
    void executeSessionRunsCliAndUpdatesResult() throws Exception {
        AiSessionDO session = new AiSessionDO();
        session.setId(1L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.CLARIFICATION);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.CLARIFICATION)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("sys prompt");
        when(adapter.buildUserPrompt(session, null)).thenReturn("user prompt");
        when(repoWorkspacePreparer.prepareMultiRepo(eq(100L), any())).thenReturn(Path.of("/tmp/aiw/1/repos"));

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("```json\n{\"solution\":\"fix it\"}\n```");
        cliResult.setExtractedJson("{\"solution\":\"fix it\"}");
        cliResult.setCliSessionId("cli-sess-1");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(1L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);
        when(sessionDao.updateCliSessionRef(eq(1L), eq(100L), eq("cli-sess-1"), eq(1)))
                .thenReturn(1);
        when(sessionDao.updateResult(eq(1L), eq(100L), anyString(),
                eq(AiConstants.Status.WAIT_USER), eq(2)))
                .thenReturn(1);
        when(messageDao.maxSeq(1L)).thenReturn(0);

        workerPool.executeSession(session, null);

        verify(sessionDao).updateCliSessionRef(eq(1L), eq(100L), eq("cli-sess-1"), eq(1));
        verify(sessionDao).updateResult(eq(1L), eq(100L), eq("{\"solution\":\"fix it\"}"),
                eq(AiConstants.Status.WAIT_USER), eq(2));
        verify(streamPublisher).publishStatus(1L, 100L, AiConstants.Status.WAIT_USER);
        verify(messageDao).insert(argThat(msg ->
                msg.getSessionId() == 1L && AiConstants.Role.AI.equals(msg.getRole())));
    }

    @Test
    void executeSessionDialogueUsesUpdateStatusInsteadOfUpdateResult() {
        AiSessionDO session = new AiSessionDO();
        session.setId(4L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.SDLC_GEN);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.SDLC_GEN)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("sys");
        when(adapter.buildUserPrompt(session, null)).thenReturn("prompt");

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("Please tell me your project type");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(4L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);
        when(messageDao.maxSeq(4L)).thenReturn(1);

        workerPool.executeSession(session, null);

        verify(sessionDao, never()).updateResult(anyLong(), anyLong(), anyString(), anyString(), anyInt());
        verify(sessionDao).updateStatus(4L, 100L, AiConstants.Status.RUNNING,
                AiConstants.Status.WAIT_USER, 1);
        verify(streamPublisher).publishStatus(4L, 100L, AiConstants.Status.WAIT_USER);
        verify(messageDao).insert(argThat(msg ->
                msg.getSessionId() == 4L
                        && msg.getSeq() == 2
                        && AiConstants.Role.AI.equals(msg.getRole())
                        && "Please tell me your project type".equals(msg.getContent())));
    }

    @Test
    void sdlcGenExecutesWithoutCliToolsToPreventLocalFileWrites() {
        AiSessionDO session = new AiSessionDO();
        session.setId(6L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.SDLC_GEN);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.SDLC_GEN)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("sys");
        when(adapter.buildUserPrompt(session, null)).thenReturn("prompt");

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("{\"name\":\"x\",\"steps\":[]}");
        cliResult.setExtractedJson("{\"name\":\"x\",\"steps\":[]}");
        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(6L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);

        workerPool.executeSession(session, null);

        verify(cliExecutor).execute(eq("prompt"), any(), eq("/tmp/aiw/6"),
                eq(""), startsWith("sys"), any());
    }

    @ParameterizedTest
    @MethodSource("agentConfigDescriptions")
    void agentConfigGenStoresDraftConsistentWithDescription(String description, String name, String roleCode,
            String responsibilityKeyword, String outputKeyword) {
        AiSessionDO session = new AiSessionDO();
        session.setId(80L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.AGENT_CONFIG_GEN);
        session.setVersion(0);

        AgentConfigGenAdapter adapter = new AgentConfigGenAdapter();
        when(sceneRegistry.get(AiConstants.Scene.AGENT_CONFIG_GEN)).thenReturn(adapter);
        when(cliExecutor.execute(anyString(), any(), eq("/tmp/aiw/80"), eq(""),
                contains("agent configuration draft generator"), any()))
                .thenAnswer(invocation -> {
                    String prompt = invocation.getArgument(0);
                    assertTrue(prompt.contains(description));
                    String draftJson = generatedAgentDraft(prompt);
                    assertNull(adapter.validateResult(draftJson));

                    CliResult cliResult = new CliResult();
                    cliResult.setExitCode(0);
                    cliResult.setFullText(draftJson);
                    cliResult.setExtractedJson(draftJson);
                    return cliResult;
                });
        when(sessionDao.updateRunning(eq(80L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);
        when(messageDao.maxSeq(80L)).thenReturn(0);

        workerPool.executeSession(session, description);

        ArgumentCaptor<String> resultCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionDao).updateResult(eq(80L), eq(100L), resultCaptor.capture(),
                eq(AiConstants.Status.WAIT_USER), eq(1));
        JSONObject draft = JSON.parseObject(resultCaptor.getValue());
        assertEquals(name, draft.getString("name"));
        assertEquals(roleCode, draft.getString("roleCode"));
        assertTrue(draft.getString("responsibilities").contains(responsibilityKeyword));
        assertTrue(draft.getString("responsibilities").contains(outputKeyword));
        verify(streamPublisher).publishResult(eq(80L), eq(100L), eq(resultCaptor.getValue()));
    }

    private static String generatedAgentDraft(String prompt) {
        if (prompt.contains("R&D requirement analysis")) {
            return agentDraftJson("R&D Requirement Analysis Assistant", "R&D Requirement Analysis Specialist", "RD_REQUIREMENT_ANALYST",
                    "Responsible for R&D requirement clarification, technical impact analysis, and task breakdown.",
                    "Analyze R&D requirements, identify the change scope, and produce implementation suggestions.");
        }
        if (prompt.contains("Operations campaign planning")) {
            return agentDraftJson("Operations Campaign Planning Assistant", "Operations Campaign Specialist", "OPS_CAMPAIGN_SPECIALIST",
                    "Responsible for Operations campaign plan generation, data tracking, and retrospective suggestions.",
                    "Break down campaign goals, generate execution checklists, and produce retrospective metrics suggestions.");
        }
        if (prompt.contains("Customer Support issue triage")) {
            return agentDraftJson("Customer Support Triage Assistant", "Customer Support Triage Specialist", "CUSTOMER_SUPPORT_TRIAGE",
                    "Responsible for triaging customer inquiries and ticket issues.",
                    "Identify customer issues by type, recommend response scripts, and flag escalation paths.");
        }
        throw new AssertionError("description was not propagated into the generation prompt: " + prompt);
    }

    private static String agentDraftJson(String name, String roleName, String roleCode,
            String businessBackground, String responsibilities) {
        return JSON.toJSONString(Map.of(
                "name", name,
                "avatarUrl", "",
                "roleName", roleName,
                "roleCode", roleCode,
                "businessBackground", businessBackground,
                "responsibilities", responsibilities,
                "missingFields", List.of(),
                "clarifyingQuestions", List.of(),
                "recommendations", Map.of(
                        "executors", List.of("general-purpose executor"),
                        "skills", List.of(roleName),
                        "memories", List.of("business knowledge base"),
                        "workflows", List.of("standard handling workflow"))));
    }

    private static Stream<Arguments> agentConfigDescriptions() {
        return Stream.of(
                Arguments.of("Create an agent for R&D requirement analysis that can break down the change scope and produce implementation suggestions",
                        "R&D Requirement Analysis Assistant", "RD_REQUIREMENT_ANALYST", "R&D requirements", "implementation suggestions"),
                Arguments.of("Create an agent for Operations campaign planning that can break down goals, generate execution checklists, and review metrics",
                        "Operations Campaign Planning Assistant", "OPS_CAMPAIGN_SPECIALIST", "campaign goals", "retrospective metrics"),
                Arguments.of("Create an agent for Customer Support issue triage that can identify issue types and recommend response scripts",
                        "Customer Support Triage Assistant", "CUSTOMER_SUPPORT_TRIAGE", "customer issues", "response scripts")
        );
    }

    @Test
    void executeSessionMarksFailed_onCliError() throws Exception {
        AiSessionDO session = new AiSessionDO();
        session.setId(2L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.CLARIFICATION);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.CLARIFICATION)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("sys");
        when(adapter.buildUserPrompt(session, null)).thenReturn("prompt");
        when(repoWorkspacePreparer.prepareMultiRepo(eq(100L), any())).thenReturn(Path.of("/tmp/aiw/2/repos"));

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(1);
        cliResult.setError("process crashed");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(2L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);

        workerPool.executeSession(session, null);

        verify(sessionDao).updateFailed(eq(2L), eq(100L), eq("process crashed"), eq(1));
        verify(streamPublisher).publishStatus(2L, 100L, AiConstants.Status.FAILED);
    }

    @Test
    void repoScanClonesRepoBeforeExecutingCli() throws Exception {
        AiSessionDO session = new AiSessionDO();
        session.setId(3L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.REPO_SCAN);
        session.setBizRefType("REPO");
        session.setBizRefId(10L);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.REPO_SCAN)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("repo sys");
        when(adapter.buildUserPrompt(eq(session), eq("/tmp/aiw/3/repo"))).thenReturn("scan /tmp/aiw/3/repo");
        when(repoWorkspacePreparer.prepare(eq(session), any())).thenReturn(Path.of("/tmp/aiw/3/repo"));

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("{\"purpose\":\"repo\",\"summaryMd\":\"# repo\"}");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(3L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);

        workerPool.executeSession(session, null);

        verify(repoWorkspacePreparer).prepare(eq(session), any());
        verify(cliExecutor).execute(eq("scan /tmp/aiw/3/repo"), any(), eq("/tmp/aiw/3/repo"),
                any(), startsWith("repo sys"), any());
    }

    @Test
    void clarificationSessionClonesMultiRepoBeforeExecutingCli() throws Exception {
        AiSessionDO session = new AiSessionDO();
        session.setId(7L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.CLARIFICATION);
        session.setBizRefType("WORKITEM");
        session.setBizRefId(10L);
        session.setVersion(0);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.CLARIFICATION)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("clarification sys");
        when(adapter.buildUserPrompt(eq(session), eq("Please help me clarify this requirement"))).thenReturn("Please help me clarify this requirement");
        when(repoWorkspacePreparer.prepareMultiRepo(eq(100L), any())).thenReturn(Path.of("/tmp/aiw/7/repos"));

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("I'll help you clarify the requirement");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), anyString(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(7L), eq(100L), eq("node-1"), any(), eq(0)))
                .thenReturn(1);
        when(messageDao.maxSeq(7L)).thenReturn(0);

        workerPool.executeSession(session, "Please help me clarify this requirement");

        verify(repoWorkspacePreparer).prepareMultiRepo(eq(100L), any());
        verify(cliExecutor).execute(eq("Please help me clarify this requirement"), any(), eq("/tmp/aiw/7/repos"),
                any(), startsWith("clarification sys"), any());
    }

    @Test
    void executeSessionResumesWithUserMessageOnMultiTurn() {
        AiSessionDO session = new AiSessionDO();
        session.setId(5L);
        session.setTenantId(100L);
        session.setScene(AiConstants.Scene.SDLC_GEN);
        session.setCliSessionRef("cli-sess-prev");
        session.setVersion(3);

        SceneAdapter adapter = mock(SceneAdapter.class);
        when(sceneRegistry.get(AiConstants.Scene.SDLC_GEN)).thenReturn(adapter);
        when(adapter.buildSystemPrompt(session)).thenReturn("sys");

        AiMessageDO userMsg = new AiMessageDO();
        userMsg.setRole(AiConstants.Role.USER);
        userMsg.setContent("Web app, 5-person team");
        AiMessageDO aiMsg = new AiMessageDO();
        aiMsg.setRole(AiConstants.Role.AI);
        aiMsg.setContent("Previous reply");
        when(messageDao.listBySession(5L)).thenReturn(List.of(aiMsg, userMsg));

        CliResult cliResult = new CliResult();
        cliResult.setExitCode(0);
        cliResult.setFullText("OK, a 5-person web team");
        cliResult.setCliSessionId("cli-sess-prev");

        when(cliExecutor.execute(anyString(), any(), anyString(), any(), any(), any()))
                .thenReturn(cliResult);
        when(sessionDao.updateRunning(eq(5L), eq(100L), eq("node-1"), eq("cli-sess-prev"), eq(3)))
                .thenReturn(1);
        when(sessionDao.updateCliSessionRef(eq(5L), eq(100L), eq("cli-sess-prev"), eq(4)))
                .thenReturn(1);
        when(messageDao.maxSeq(5L)).thenReturn(2);

        workerPool.executeSession(session, null);

        verify(adapter, never()).buildUserPrompt(any(), any());
        verify(cliExecutor).execute(
                eq("Web app, 5-person team"),
                eq("cli-sess-prev"),
                anyString(),
                any(),
                isNull(),
                any());
        verify(messageDao).insert(argThat(msg ->
                msg.getSessionId() == 5L && AiConstants.Role.AI.equals(msg.getRole())
                        && "OK, a 5-person web team".equals(msg.getContent())));
    }
}

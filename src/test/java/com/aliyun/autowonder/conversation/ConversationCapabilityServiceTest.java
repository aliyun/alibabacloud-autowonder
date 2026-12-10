package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.agent.AgentSkillDao;
import com.aliyun.autowonder.agent.PlatformAgentSeeder;
import com.aliyun.autowonder.dispatch.PackageContextAssembler;
import com.aliyun.autowonder.mcp.ConversationMcpTokenService;
import com.aliyun.autowonder.security.crypto.SecretCrypto;
import com.aliyun.autowonder.skill.SkillDao;
import com.aliyun.autowonder.squad.workflow.SquadWorkflowChannelSink;
import com.aliyun.autowonder.taskpackage.TaskPackageResult;
import com.aliyun.autowonder.taskpackage.TaskPackager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * MCP identity ownership tests for platform assistant conversations. What is guarded here is the one
 * thing this feature can never compromise on: every token issued per turn must belong to the
 * conversation Owner personally, never falling back to the Agent's creator or modifier — otherwise
 * all users share one identity and every write and audit record lands under the wrong person's name.
 *
 * The other half guards repository assembly: conversation capability assembly always goes through the
 * agent-aware 3-arg buildRepos entry, which is how the platform agent's full read-only repository set
 * enters the capability package every time.
 */
class ConversationCapabilityServiceTest {

    @Test
    void prdBrowserSelectionComesFromPersistedTurnAndIsAddedBeforePackaging() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        var conversation = conversation("WORKITEM_PRD", OWNER);
        var turns = mock(AgentConversationTurnDao.class);
        var turn = new AgentConversationTurnDO(); turn.setSubmittedUserId(OWNER);
        turn.setSourceContext("{\"browser\":{\"skillId\":9,\"url\":\"https://example.com\",\"codeOnly\":false}}");
        when(turns.findByConversationTurn(TENANT, CONVERSATION_ID, TURN_ID)).thenReturn(turn);
        var browsers = mock(com.aliyun.autowonder.prd.PrdBrowserService.class);
        var selected = new com.aliyun.autowonder.prd.PrdBrowserService.Selection(9L, "https://example.com", false);
        org.mockito.Mockito.doAnswer(call -> {
            List<Map<String, Object>> capabilities = call.getArgument(0);
            capabilities.add(Map.of("id", 9L, "type", "MCP", "name", "browser")); return null;
        }).when(browsers).addCapability(anyList(), eq(TENANT), eq(selected));
        service = new ConversationCapabilityService(bindingDao, skillDao, agentDao, contextAssembler,
                packager, tokenService, secretCrypto, turns);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "prdBrowsers", browsers);
        service.prepare(conversation, TURN_ID);
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID), eq(AGENT_ID),
                eq(AGENT_VERSION_ID), org.mockito.ArgumentMatchers.argThat(items -> items.stream().anyMatch(c -> Long.valueOf(9).equals(c.get("id")))), any(), any());
        verify(tokenService).issueForTurn(conversation, TURN_ID);
    }

    private static final long TENANT = 10002L;
    private static final long CONVERSATION_ID = 22L;
    private static final long TURN_ID = 300L;
    private static final long AGENT_ID = 40013L;
    private static final long AGENT_VERSION_ID = 88L;
    private static final long OWNER = 7001L;
    private static final long CHIEF_CREATOR = 555L;
    private static final long CHIEF_MODIFIER = 666L;

    private AgentSkillDao bindingDao;
    private SkillDao skillDao;
    private AgentDao agentDao;
    private PackageContextAssembler contextAssembler;
    private TaskPackager packager;
    private ConversationMcpTokenService tokenService;
    private SecretCrypto secretCrypto;
    private ConversationCapabilityService service;

    @BeforeEach
    void setUp() {
        bindingDao = mock(AgentSkillDao.class);
        skillDao = mock(SkillDao.class);
        agentDao = mock(AgentDao.class);
        contextAssembler = mock(PackageContextAssembler.class);
        packager = mock(TaskPackager.class);
        tokenService = mock(ConversationMcpTokenService.class);
        secretCrypto = mock(SecretCrypto.class);
        service = new ConversationCapabilityService(bindingDao, skillDao, agentDao,
                contextAssembler, packager, tokenService, secretCrypto);
        when(packager.buildConversationCapabilities(anyLong(), anyLong(), anyLong(), anyLong(),
                anyLong(), any(), any(), any())).thenReturn(bundle());
    }

    @Test
    void legacyClarificationCannotMintCreatorCredentialsForAnUnknownSender() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        assertThrows(RuntimeException.class, () -> service.prepare(conversation("WORKITEM_CLARIFICATION", null), TURN_ID));
        verify(tokenService, never()).issue(any(), anyLong());
    }

    @Test
    void persistedWebSenderSelectsTurnCredentialAndProtocolMarker() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        var turns = mock(AgentConversationTurnDao.class);
        service = new ConversationCapabilityService(bindingDao, skillDao, agentDao,
                contextAssembler, packager, tokenService, secretCrypto, turns);
        var conversation = conversation("WORKITEM_CLARIFICATION", null);
        var turn = new AgentConversationTurnDO(); turn.setSubmittedUserId(7002L);
        when(turns.findByConversationTurn(TENANT, CONVERSATION_ID, TURN_ID)).thenReturn(turn);
        when(tokenService.issueForTurn(conversation, TURN_ID)).thenReturn("scoped-token");
        var snapshot = service.prepare(conversation, TURN_ID);
        assertEquals("scoped-token", snapshot.mcpToken());
        assertEquals(1, snapshot.conversationActorProtocolVersion());
        verify(tokenService, never()).issue(any(), anyLong());
    }

    private TaskPackageResult bundle() {
        return new TaskPackageResult("oss-ref", "md5", 10L,
                "https://download/capabilities", "sha-256", "content-hash");
    }

    @Test
    void chiefWithoutCopiedSkillsReceivesOfficialCapabilities() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER).setKind(PlatformAgentSeeder.PLATFORM_KIND);
        var snapshot = service.prepare(conversation(PlatformConversationChannel.CHANNEL, OWNER), TURN_ID);
        org.junit.jupiter.api.Assertions.assertNotNull(snapshot.officialSystemPrompt());
        org.mockito.ArgumentCaptor<List<Map<String, Object>>> capabilities =
                org.mockito.ArgumentCaptor.forClass(List.class);
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), capabilities.capture(), any(), any());
        org.junit.jupiter.api.Assertions.assertTrue(capabilities.getValue().stream().anyMatch(
                item -> "official:autowonder-workitem-operator".equals(item.get("id"))));
        org.junit.jupiter.api.Assertions.assertTrue(capabilities.getValue().stream().anyMatch(
                item -> "official:autowonder-sdlc-manager".equals(item.get("id"))));
    }

    @Test
    void scopedChiefKeepsOfficialCapabilitiesAndPersistedActorTogether() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER).setKind(PlatformAgentSeeder.PLATFORM_KIND);
        var turns = mock(AgentConversationTurnDao.class);
        var resolver = new com.aliyun.autowonder.agent.ChiefEffectiveConfigResolver(
                new com.aliyun.autowonder.mcp.PlatformSkillCatalog());
        service = new ConversationCapabilityService(bindingDao, skillDao, agentDao,
                contextAssembler, packager, tokenService, secretCrypto, turns, resolver);
        var conversation = conversation(PlatformConversationChannel.CHANNEL, OWNER);
        var turn = new AgentConversationTurnDO();
        turn.setSubmittedUserId(OWNER);
        when(turns.findByConversationTurn(TENANT, CONVERSATION_ID, TURN_ID)).thenReturn(turn);
        when(tokenService.issueForTurn(conversation, TURN_ID)).thenReturn("current-actor-token");

        var snapshot = service.prepare(conversation, TURN_ID);

        assertEquals(1, snapshot.conversationActorProtocolVersion());
        assertEquals("current-actor-token", snapshot.mcpToken());
        assertEquals(resolver.resolve(List.of()).systemPrompt(), snapshot.officialSystemPrompt());
        org.junit.jupiter.api.Assertions.assertFalse(snapshot.officialSystemPrompt().contains(
                "workspace initialization entry"));
        org.junit.jupiter.api.Assertions.assertFalse(snapshot.officialSystemPrompt().contains("QODER_CLI"));
        org.junit.jupiter.api.Assertions.assertTrue(snapshot.officialSystemPrompt().contains(
                "When a task matches a provided Skill"));

        org.mockito.ArgumentCaptor<List<Map<String, Object>>> capabilities =
                org.mockito.ArgumentCaptor.forClass(List.class);
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), capabilities.capture(), any(), any());
        org.junit.jupiter.api.Assertions.assertTrue(capabilities.getValue().stream().anyMatch(
                item -> "official:autowonder-workitem-operator".equals(item.get("id"))));
        var onboarding = capabilities.getValue().stream().filter(item ->
                "official:initialize-autowonder-workspace".equals(item.get("id"))).findFirst().orElseThrow();
        String instructions = ((Map<?, ?>) onboarding.get("config")).get("instructions").toString();
        org.junit.jupiter.api.Assertions.assertTrue(instructions.contains(
                "Do not invent customer questions from tool schemas, variables placeholders or historical questionnaires"));
        org.junit.jupiter.api.Assertions.assertTrue(instructions.contains(
                "Client selection must use the built-in question tool to pop up a single-choice card"));
        org.junit.jupiter.api.Assertions.assertTrue(instructions.contains(
                "This Skill's question and execution constraints apply only to workspace initialization"));
        String customerTemplate = instructions.substring(instructions.indexOf("### Customer fill-in template"),
                instructions.indexOf("### Chief internal processing rules"));
        for (String section : List.of("1. Code repositories", "2. Build and test", "3. Database scripts", "4. Database configuration", "5. Deployment")) {
            org.junit.jupiter.api.Assertions.assertTrue(customerTemplate.contains(section));
        }
        org.junit.jupiter.api.Assertions.assertTrue(customerTemplate.contains("```text"));
        org.junit.jupiter.api.Assertions.assertTrue(customerTemplate.contains("npm ci && npm run build"));
        org.junit.jupiter.api.Assertions.assertTrue(customerTemplate.contains("sql/migrations/"));
        verify(tokenService, never()).issue(any(), anyLong());
    }

    @Test
    void chiefMissingRequiredWorkspaceExtensionFailsBeforePackaging() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER).setKind(PlatformAgentSeeder.PLATFORM_KIND);
        var binding = new com.aliyun.autowonder.agent.AgentSkillDO();
        binding.setTenantId(TENANT); binding.setSkillId(99L);
        when(bindingDao.listByVersion(AGENT_VERSION_ID)).thenReturn(List.of(binding));
        org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class,
                () -> service.prepare(conversation(PlatformConversationChannel.CHANNEL, OWNER), TURN_ID));
        org.mockito.Mockito.verifyNoInteractions(packager, tokenService);
    }

    @Test
    void restrictedChiefDoesNotReceiveOfficialIdentityOrSkills() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER).setKind(PlatformAgentSeeder.PLATFORM_KIND);
        var snapshot = service.prepare(conversation(SquadWorkflowChannelSink.CHANNEL, OWNER), TURN_ID);
        org.junit.jupiter.api.Assertions.assertNull(snapshot.officialSystemPrompt());
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), eq(List.of()), eq(List.of()), isNull());
    }

    @Test
    void backgroundInternalCallsGetNoCapabilitiesOrRepos() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER).setKind(PlatformAgentSeeder.PLATFORM_KIND);

        var snapshot = service.prepare(conversation(PlatformIntelligenceChannelSink.CHANNEL, null), TURN_ID);

        // The one-shot detection feeds untrusted titles into the prompt, so give it plain-text judgment capability only: no skills, no repositories, no platform identity.
        org.junit.jupiter.api.Assertions.assertNull(snapshot.officialSystemPrompt());
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), eq(List.of()), eq(List.of()), isNull());
        verify(tokenService).issue(any(), eq(CHIEF_CREATOR));
    }

    private AgentConversationDO conversation(String channel, Long ownerUserId) {
        AgentConversationDO row = new AgentConversationDO();
        row.setId(CONVERSATION_ID);
        row.setTenantId(TENANT);
        row.setAgentId(AGENT_ID);
        row.setAgentVersionId(AGENT_VERSION_ID);
        row.setChannel(channel);
        row.setOwnerUserId(ownerUserId);
        row.setStatus("ACTIVE");
        return row;
    }

    private AgentDO agent(Long creatorId, Long modifierId) {
        AgentDO agent = new AgentDO();
        agent.setId(AGENT_ID);
        agent.setTenantId(TENANT);
        agent.setCreatorId(creatorId);
        agent.setModifierId(modifierId);
        when(agentDao.findById(AGENT_ID)).thenReturn(agent);
        return agent;
    }

    private Map<String, Object> repoEntry(long repoId, String name, boolean writable) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("repoId", repoId);
        entry.put("name", name);
        entry.put("url", "git@example.test/" + name + ".git");
        entry.put("path", name);
        entry.put("mode", writable ? "eager" : "lazy");
        entry.put("allowCommit", writable);
        entry.put("allowPush", writable);
        entry.put("allowNetwork", true);
        return entry;
    }

    /** Core regression: neither the Chief's creator nor its modifier may become the MCP identity of a platform conversation. */
    @Test
    void platformConversationIssuesTheTokenForItsOwnerNotTheAgentIdentity() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);
        when(tokenService.issue(conversation, OWNER)).thenReturn("awconversation_owner");

        ConversationCapabilitySnapshot snapshot = service.prepare(conversation, TURN_ID);

        verify(tokenService).issue(conversation, OWNER);
        verify(tokenService, never()).issue(conversation, CHIEF_CREATOR);
        verify(tokenService, never()).issue(conversation, CHIEF_MODIFIER);
        assertEquals("awconversation_owner", snapshot.mcpToken());
    }

    /** Even with the Agent identity completely missing, the Owner must be used, proving the Owner branch does not depend on Agent fields. */
    @Test
    void platformConversationUsesOwnerEvenWhenTheAgentHasNoIdentity() {
        agent(null, null);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);

        service.prepare(conversation, TURN_ID);

        verify(tokenService).issue(conversation, OWNER);
    }

    /** When the Owner is missing, fail the whole turn rather than silently fall back to the old identity derivation. */
    @Test
    void platformConversationWithoutOwnerFailsInsteadOfFallingBack() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, null);

        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> service.prepare(conversation, TURN_ID));

        assertEquals("platform conversation owner is unavailable", thrown.getMessage());
        verify(tokenService, never()).issue(any(), anyLong());
    }

    @Test
    void platformConversationWithNonPositiveOwnerFails() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, 0L);

        assertThrows(IllegalStateException.class, () -> service.prepare(conversation, TURN_ID));
        verify(tokenService, never()).issue(any(), anyLong());
    }

    /** IM channels keep the old identity rule; web clarification tests the persisted sender separately. */
    @Test
    void legacyChannelsKeepDerivingThePrincipalFromTheAgentCreator() {
        for (String channel : new String[]{"DINGTALK"}) {
            agent(CHIEF_CREATOR, CHIEF_MODIFIER);
            AgentConversationDO conversation = conversation(channel, null);

            service.prepare(conversation, TURN_ID);

            verify(tokenService).issue(conversation, CHIEF_CREATOR);
        }
    }

    @Test
    void legacyChannelFallsBackToTheAgentModifier() {
        agent(null, CHIEF_MODIFIER);
        AgentConversationDO conversation = conversation("DINGTALK", null);

        service.prepare(conversation, TURN_ID);

        verify(tokenService).issue(conversation, CHIEF_MODIFIER);
    }

    /** Legacy channels do not change identity even when owner_user_id is written, so legacy data is not misread. */
    @Test
    void legacyChannelIgnoresAnUnexpectedOwnerColumn() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation = conversation("DINGTALK", OWNER);

        service.prepare(conversation, TURN_ID);

        verify(tokenService).issue(conversation, CHIEF_CREATOR);
        verify(tokenService, never()).issue(conversation, OWNER);
    }

    @Test
    void legacyChannelWithoutAnyAgentIdentityFails() {
        agent(null, null);
        AgentConversationDO conversation = conversation("DINGTALK", null);

        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> service.prepare(conversation, TURN_ID));

        assertEquals("conversation MCP principal is unavailable", thrown.getMessage());
        verify(tokenService, never()).issue(any(), anyLong());
    }

    /** A workflow conversation performs one isolated analysis: the identity must be the Owner, but the capability package must carry no skills or repositories. */
    @Test
    void workflowConversationKeepsTheOwnerIdentityWithoutCapabilitiesOrRepos() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(SquadWorkflowChannelSink.CHANNEL, OWNER);
        when(tokenService.issue(conversation, OWNER)).thenReturn("awconversation_owner");
        when(packager.buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), eq(List.of()), eq(List.of()), isNull()))
                .thenReturn(bundle());

        ConversationCapabilitySnapshot snapshot = service.prepare(conversation, TURN_ID);

        assertEquals("awconversation_owner", snapshot.mcpToken());
        verify(tokenService).issue(conversation, OWNER);
        verify(contextAssembler, never()).buildRepos(anyLong(), anyLong(), any());
        verify(contextAssembler, never()).buildRepoMap(anyLong(), any());
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), eq(List.of()), eq(List.of()), isNull());
    }

    @Test
    void workflowConversationWithoutOwnerFailsInsteadOfBorrowingTheAgentIdentity() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(SquadWorkflowChannelSink.CHANNEL, null);

        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> service.prepare(conversation, TURN_ID));

        assertEquals("platform conversation owner is unavailable", thrown.getMessage());
        verify(tokenService, never()).issue(any(), anyLong());
    }

    @Test
    void prepareRejectsIncompleteConversationIdentity() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO complete =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);

        assertThrows(IllegalArgumentException.class, () -> service.prepare(null, TURN_ID));
        assertThrows(IllegalArgumentException.class, () -> service.prepare(complete, null));

        AgentConversationDO noTenant = conversation(PlatformConversationChannel.CHANNEL, OWNER);
        noTenant.setTenantId(null);
        assertThrows(IllegalArgumentException.class, () -> service.prepare(noTenant, TURN_ID));

        AgentConversationDO noId = conversation(PlatformConversationChannel.CHANNEL, OWNER);
        noId.setId(null);
        assertThrows(IllegalArgumentException.class, () -> service.prepare(noId, TURN_ID));

        AgentConversationDO noAgent = conversation(PlatformConversationChannel.CHANNEL, OWNER);
        noAgent.setAgentId(null);
        assertThrows(IllegalArgumentException.class, () -> service.prepare(noAgent, TURN_ID));

        AgentConversationDO noVersion = conversation(PlatformConversationChannel.CHANNEL, OWNER);
        noVersion.setAgentVersionId(null);
        assertThrows(IllegalArgumentException.class, () -> service.prepare(noVersion, TURN_ID));

        verify(tokenService, never()).issue(any(), anyLong());
    }

    @Test
    void prepareRejectsAMissingOrCrossTenantAgent() {
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);

        when(agentDao.findById(AGENT_ID)).thenReturn(null);
        assertThrows(IllegalStateException.class, () -> service.prepare(conversation, TURN_ID));

        AgentDO foreign = new AgentDO();
        foreign.setId(AGENT_ID);
        foreign.setTenantId(TENANT + 1);
        foreign.setCreatorId(CHIEF_CREATOR);
        when(agentDao.findById(AGENT_ID)).thenReturn(foreign);
        assertThrows(IllegalStateException.class, () -> service.prepare(conversation, TURN_ID));

        verify(tokenService, never()).issue(any(), anyLong());
    }

    /** The snapshot must pass through package info and token verbatim; the capability hash is for runtime-side validation. */
    @Test
    void snapshotCarriesTheBundleIdentityAndToken() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);
        when(tokenService.issue(conversation, OWNER)).thenReturn("awconversation_owner");

        ConversationCapabilitySnapshot snapshot = service.prepare(conversation, TURN_ID);

        assertEquals(AGENT_VERSION_ID, snapshot.agentVersionId());
        assertEquals("https://download/capabilities", snapshot.downloadUrl());
        assertEquals("sha-256", snapshot.sha256());
        assertEquals("content-hash", snapshot.capabilityHash());
        assertEquals(Map.of(), snapshot.mcpSecrets());
    }

    /** Private MCP configuration must go through SecretCrypto decryption; without SecretCrypto, fail outright instead of degrading silently. */
    @Test
    void mcpSecretsAreDecryptedAndMissingSecretCryptoFails() {
        agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);
        TaskPackageResult withSecrets = bundle();
        withSecrets.setMcpSecretRefs(Map.of("ref-1", "ignored"));
        when(packager.buildConversationCapabilities(anyLong(), anyLong(), anyLong(), anyLong(),
                anyLong(), any(), any(), any())).thenReturn(withSecrets);
        when(secretCrypto.decrypt("ref-1")).thenReturn("cleartext");

        assertEquals(Map.of("ref-1", "cleartext"),
                service.prepare(conversation, TURN_ID).mcpSecrets());

        ConversationCapabilityService withoutSecretCrypto = new ConversationCapabilityService(
                bindingDao, skillDao, agentDao, contextAssembler, packager, tokenService, null);
        assertThrows(IllegalStateException.class,
                () -> withoutSecretCrypto.prepare(conversation, TURN_ID));
    }

    /** Platform agent conversations: repositories are assembled via the agent-aware 3-arg entry, and the result enters the same package build verbatim. */
    @Test
    void platformAgentConversationAssemblesReposThroughTheSharedAgentAwareEntryPoint() {
        AgentDO platform = agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        platform.setKind(PlatformAgentSeeder.PLATFORM_KIND);
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);
        List<Map<String, Object>> repos = List.of(
                repoEntry(10L, "service", false), repoEntry(11L, "client-runtime", false));
        Map<String, Object> repoMap = Map.of("boundRepoIds", List.of(10L, 11L));
        when(contextAssembler.buildRepos(TENANT, AGENT_VERSION_ID, platform)).thenReturn(repos);
        when(contextAssembler.buildRepoMap(TENANT, repos)).thenReturn(repoMap);
        when(packager.buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), anyList(), eq(repos), eq(repoMap)))
                .thenReturn(bundle());
        when(tokenService.issue(conversation, OWNER)).thenReturn("awconversation_owner");

        ConversationCapabilitySnapshot snapshot = service.prepare(conversation, TURN_ID);

        assertEquals(AGENT_VERSION_ID, snapshot.agentVersionId());
        assertEquals("https://download/capabilities", snapshot.downloadUrl());
        assertEquals("sha-256", snapshot.sha256());
        assertEquals("content-hash", snapshot.capabilityHash());
        assertEquals("awconversation_owner", snapshot.mcpToken());
        assertEquals(Map.of(), snapshot.mcpSecrets());
        verify(contextAssembler).buildRepos(TENANT, AGENT_VERSION_ID, platform);
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), anyList(), eq(repos), eq(repoMap));
        verify(secretCrypto, never()).decrypt(anyString());
    }

    /** Ordinary agent conversations reuse the same entry: bound repositories enter the same package build verbatim after assembly, never silently dropped. */
    @Test
    void normalAgentConversationForwardsItsBoundReposToTheSamePackagerCall() {
        AgentDO normal = agent(CHIEF_CREATOR, CHIEF_MODIFIER);
        normal.setKind("NORMAL");
        AgentConversationDO conversation = conversation("WORKITEM_CLARIFICATION", null);
        var turns = mock(AgentConversationTurnDao.class);
        var turn = new AgentConversationTurnDO(); turn.setSubmittedUserId(7002L);
        when(turns.findByConversationTurn(TENANT, CONVERSATION_ID, TURN_ID)).thenReturn(turn);
        service = new ConversationCapabilityService(bindingDao, skillDao, agentDao,
                contextAssembler, packager, tokenService, secretCrypto, turns);
        List<Map<String, Object>> repos = List.of(repoEntry(10L, "service", true));
        Map<String, Object> repoMap = Map.of("boundRepoIds", List.of(10L));
        when(contextAssembler.buildRepos(TENANT, AGENT_VERSION_ID, normal)).thenReturn(repos);
        when(contextAssembler.buildRepoMap(TENANT, repos)).thenReturn(repoMap);
        when(packager.buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), anyList(), eq(repos), eq(repoMap)))
                .thenReturn(bundle());
        when(tokenService.issueForTurn(conversation, TURN_ID)).thenReturn("mcp-token");

        ConversationCapabilitySnapshot snapshot = service.prepare(conversation, TURN_ID);

        assertEquals(AGENT_VERSION_ID, snapshot.agentVersionId());
        assertEquals("content-hash", snapshot.capabilityHash());
        assertEquals("mcp-token", snapshot.mcpToken());
        verify(contextAssembler).buildRepos(TENANT, AGENT_VERSION_ID, normal);
        verify(packager).buildConversationCapabilities(eq(TENANT), eq(CONVERSATION_ID), eq(TURN_ID),
                eq(AGENT_ID), eq(AGENT_VERSION_ID), anyList(), eq(repos), eq(repoMap));
    }

    /** Agent validation must precede repository assembly: cross-tenant conversations are rejected before touching the assembler, packager or token. */
    @Test
    void conversationOfAnotherTenantAgentIsRejectedBeforeRepoAssembly() {
        AgentConversationDO conversation =
                conversation(PlatformConversationChannel.CHANNEL, OWNER);
        AgentDO foreign = new AgentDO();
        foreign.setId(AGENT_ID);
        foreign.setTenantId(TENANT + 1);
        foreign.setKind(PlatformAgentSeeder.PLATFORM_KIND);
        foreign.setCreatorId(CHIEF_CREATOR);
        when(agentDao.findById(AGENT_ID)).thenReturn(foreign);

        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> service.prepare(conversation, TURN_ID));

        assertEquals("conversation agent is unavailable", thrown.getMessage());
        verify(contextAssembler, never()).buildRepos(anyLong(), anyLong(), any());
        verify(packager, never()).buildConversationCapabilities(anyLong(), anyLong(), anyLong(),
                anyLong(), anyLong(), any(), any(), any());
        verify(tokenService, never()).issue(any(), anyLong());
        verify(secretCrypto, never()).decrypt(anyString());
    }
}

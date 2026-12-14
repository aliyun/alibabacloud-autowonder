package com.aliyun.autowonder.template;

import com.aliyun.autowonder.agent.*;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.repo.RepoDO;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.sdlc.SdlcDO;
import com.aliyun.autowonder.sdlc.SdlcDao;
import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import com.aliyun.autowonder.squad.SquadDO;
import com.aliyun.autowonder.squad.SquadDao;
import com.aliyun.autowonder.squad.SquadMemberDao;
import com.aliyun.autowonder.template.dto.ApplyResultVO;
import com.aliyun.autowonder.template.dto.SquadTemplateVO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SquadTemplateServiceTest {

    SquadTemplateDao templateDao;
    SquadDao squadDao;
    SquadMemberDao squadMemberDao;
    AgentDao agentDao;
    AgentVersionDao agentVersionDao;
    AgentRepoPermDao agentRepoPermDao;
    SdlcDao sdlcDao;
    SdlcStepDao sdlcStepDao;
    RepoDao repoDao;
    WorkspaceMemberDao workspaceMemberDao;
    SquadTemplateService service;

    @BeforeEach
    void setUp() {
        templateDao = mock(SquadTemplateDao.class);
        squadDao = mock(SquadDao.class);
        squadMemberDao = mock(SquadMemberDao.class);
        agentDao = mock(AgentDao.class);
        agentVersionDao = mock(AgentVersionDao.class);
        agentRepoPermDao = mock(AgentRepoPermDao.class);
        sdlcDao = mock(SdlcDao.class);
        sdlcStepDao = mock(SdlcStepDao.class);
        repoDao = mock(RepoDao.class);
        workspaceMemberDao = mock(WorkspaceMemberDao.class);
        service = new SquadTemplateService(templateDao, squadDao, squadMemberDao,
                agentDao, agentVersionDao, agentRepoPermDao, sdlcDao, sdlcStepDao, repoDao,
                new com.aliyun.autowonder.access.WorkspaceDomainGuard(workspaceMemberDao));
    }

    @Test
    void apply_throws_before_any_write_when_operator_forbids_a_written_domain() {
        SquadTemplateDO template = new SquadTemplateDO();
        template.setId(1L);
        template.setContentJson("{\"squad\":{\"name\":\"s\"},\"agents\":[]}");
        when(templateDao.findById(1L)).thenReturn(template);
        WorkspaceMemberDO member = new WorkspaceMemberDO();
        member.setStatus(0);
        member.setIsDeleted(0);
        member.setAccessLevel("READ_WRITE");
        member.setReadOnlyDomains("[\"SDLC\"]");
        when(workspaceMemberDao.findByWorkspaceAndUser(100L, 7L)).thenReturn(member);

        assertThrows(com.aliyun.autowonder.access.WorkspaceDomainReadOnlyException.class,
                () -> service.apply(1L, 100L, 7L));

        verify(squadDao, never()).insert(any(SquadDO.class));
        verify(sdlcDao, never()).insert(any(SdlcDO.class));
        verify(agentDao, never()).insert(any(AgentDO.class));
    }

    @Test
    void list_returns_templates_for_tenant() {
        SquadTemplateDO t1 = new SquadTemplateDO();
        t1.setId(1L);
        t1.setName("独立开发者");
        t1.setDescription("One-person full-stack");
        t1.setSquadSize(1);
        t1.setIcon("solo");
        t1.setTags("recommended,fast");
        t1.setTenantId(null);

        when(templateDao.listActive(100L)).thenReturn(List.of(t1));

        List<SquadTemplateVO> result = service.list(100L);
        assertEquals(1, result.size());
        assertEquals("独立开发者", result.get(0).getName());
        assertEquals(1, result.get(0).getSquadSize());
        assertEquals(List.of("recommended", "fast"), result.get(0).getTags());
        assertTrue(result.get(0).isSystem());
    }

    @Test
    void list_handles_null_tags() {
        SquadTemplateDO t = new SquadTemplateDO();
        t.setId(2L);
        t.setName("Test");
        t.setDescription("desc");
        t.setSquadSize(2);
        t.setTags(null);
        t.setTenantId(50L);

        when(templateDao.listActive(50L)).thenReturn(List.of(t));

        List<SquadTemplateVO> result = service.list(50L);
        assertEquals(List.of(), result.get(0).getTags());
        assertFalse(result.get(0).isSystem());
    }

    @Test
    void apply_throws_when_template_not_found() {
        when(templateDao.findById(999L)).thenReturn(null);

        BizException ex = assertThrows(BizException.class,
                () -> service.apply(999L, 100L, 7L));
        assertEquals("15010", ex.getCode());
    }

    @Test
    void apply_creates_squad_and_agents() {
        SquadTemplateDO template = new SquadTemplateDO();
        template.setId(1L);
        template.setName("独立开发者");
        template.setContentJson("{\"squad\":{\"name\":\"Test Squad\",\"description\":\"Description\"},"
                + "\"agents\":[{\"name\":\"Dev\",\"roleCode\":\"FS_DEV\",\"roleName\":\"全栈开发\","
                + "\"businessBackground\":\"\",\"responsibilities\":\"Coding\","
                + "\"sdlc\":{\"name\":\"DevSDLC\",\"description\":\"Development workflow\","
                + "\"steps\":[{\"order\":1,\"name\":\"Coding\",\"kind\":\"WORK\",\"instruction\":\"Write code\"}]}}]}");

        when(templateDao.findById(1L)).thenReturn(template);
        when(repoDao.list(100L, 0, 200)).thenReturn(List.of(makeRepo(10L), makeRepo(20L)));

        doAnswer(inv -> {
            SquadDO s = inv.getArgument(0);
            s.setId(500L);
            return null;
        }).when(squadDao).insert(any(SquadDO.class));

        doAnswer(inv -> {
            SdlcDO s = inv.getArgument(0);
            s.setId(600L);
            return null;
        }).when(sdlcDao).insert(any(SdlcDO.class));

        doAnswer(inv -> {
            SdlcStepDO s = inv.getArgument(0);
            s.setId(700L);
            return null;
        }).when(sdlcStepDao).insert(any(SdlcStepDO.class));

        doAnswer(inv -> {
            AgentDO a = inv.getArgument(0);
            a.setId(800L);
            return null;
        }).when(agentDao).insert(any(AgentDO.class));

        doAnswer(inv -> {
            AgentVersionDO v = inv.getArgument(0);
            v.setId(900L);
            return null;
        }).when(agentVersionDao).insert(any(AgentVersionDO.class));

        ApplyResultVO result = service.apply(1L, 100L, 7L);

        assertEquals(500L, result.getSquadId());
        assertEquals(1, result.getAgents().size());
        assertEquals(800L, result.getAgents().get(0).getAgentId());
        assertEquals("全栈开发", result.getAgents().get(0).getRoleName());
        assertEquals("FS_DEV", result.getAgents().get(0).getRoleCode());

        verify(squadDao).insert(any(SquadDO.class));
        verify(sdlcDao).insert(any(SdlcDO.class));
        verify(sdlcStepDao).insert(any(SdlcStepDO.class));
        verify(agentDao).insert(any(AgentDO.class));
        verify(agentVersionDao).insert(any(AgentVersionDO.class));
        verify(squadMemberDao).insert(any());
        verify(agentRepoPermDao, times(2)).insert(any(AgentRepoPermDO.class));
        verify(sdlcDao).updateStatus(eq(600L), eq(100L), eq("ENABLED"), eq(700L), eq(0), eq(7L));
        verify(agentDao).updateStatus(eq(800L), eq(100L), eq("ONLINE"), eq(900L), isNull(), eq(1), eq(0), eq(7L));
    }

    /** Regression: agents created from templates must explicitly initialize kind=STANDARD (consistent with AgentService.create),
     *  otherwise the INSERT in AgentDao.xml binds SQL NULL and violates agent.kind NOT NULL (V055). */
    @Test
    void apply_inserts_agent_with_standard_kind() {
        SquadTemplateDO template = new SquadTemplateDO();
        template.setId(1L);
        template.setName("独立开发者");
        template.setContentJson("{\"squad\":{\"name\":\"Test Squad\",\"description\":\"Description\"},"
                + "\"agents\":[{\"name\":\"Dev\",\"roleCode\":\"FS_DEV\",\"roleName\":\"全栈开发\","
                + "\"businessBackground\":\"\",\"responsibilities\":\"Coding\","
                + "\"sdlc\":{\"name\":\"DevSDLC\",\"description\":\"Development workflow\","
                + "\"steps\":[{\"order\":1,\"name\":\"Coding\",\"kind\":\"WORK\",\"instruction\":\"Write code\"}]}}]}");

        when(templateDao.findById(1L)).thenReturn(template);
        when(repoDao.list(100L, 0, 200)).thenReturn(List.of());

        doAnswer(inv -> {
            SquadDO s = inv.getArgument(0);
            s.setId(500L);
            return null;
        }).when(squadDao).insert(any(SquadDO.class));

        doAnswer(inv -> {
            SdlcDO s = inv.getArgument(0);
            s.setId(600L);
            return null;
        }).when(sdlcDao).insert(any(SdlcDO.class));

        doAnswer(inv -> {
            SdlcStepDO s = inv.getArgument(0);
            s.setId(700L);
            return null;
        }).when(sdlcStepDao).insert(any(SdlcStepDO.class));

        doAnswer(inv -> {
            AgentDO a = inv.getArgument(0);
            a.setId(800L);
            return null;
        }).when(agentDao).insert(any(AgentDO.class));

        doAnswer(inv -> {
            AgentVersionDO v = inv.getArgument(0);
            v.setId(900L);
            return null;
        }).when(agentVersionDao).insert(any(AgentVersionDO.class));

        service.apply(1L, 100L, 7L);

        ArgumentCaptor<AgentDO> captor = ArgumentCaptor.forClass(AgentDO.class);
        verify(agentDao).insert(captor.capture());
        AgentDO inserted = captor.getValue();
        assertEquals("STANDARD", inserted.getKind());
        assertEquals(100L, inserted.getTenantId());
        assertEquals("Dev", inserted.getName());
        assertEquals("ONLINE", inserted.getStatus());
        assertEquals(1, inserted.getLatestVersionNo());
        assertEquals(7L, inserted.getCreatorId());
        assertEquals(0, inserted.getVersion());
    }

    /** Regression: an agent insert failure (in a real database, the kind NOT NULL constraint violation) must propagate out of apply,
     *  letting @Transactional roll back the already-created squad/SDLC/steps; the exception must not be swallowed into a partial success. */
    @Test
    void apply_propagates_agent_insert_failure_for_rollback() {
        SquadTemplateDO template = new SquadTemplateDO();
        template.setId(1L);
        template.setName("独立开发者");
        template.setContentJson("{\"squad\":{\"name\":\"Test Squad\",\"description\":\"Description\"},"
                + "\"agents\":[{\"name\":\"Dev\",\"roleCode\":\"FS_DEV\",\"roleName\":\"全栈开发\","
                + "\"businessBackground\":\"\",\"responsibilities\":\"Coding\","
                + "\"sdlc\":{\"name\":\"DevSDLC\",\"description\":\"Development workflow\","
                + "\"steps\":[{\"order\":1,\"name\":\"Coding\",\"kind\":\"WORK\",\"instruction\":\"Write code\"}]}}]}");

        when(templateDao.findById(1L)).thenReturn(template);
        when(repoDao.list(100L, 0, 200)).thenReturn(List.of());

        // apply unboxes squad.getId() to long when passing it to createAgentFromTemplate, so the mock must fill in the id
        doAnswer(inv -> {
            SquadDO s = inv.getArgument(0);
            s.setId(500L);
            return null;
        }).when(squadDao).insert(any(SquadDO.class));

        doThrow(new DataIntegrityViolationException("Column 'kind' cannot be null"))
                .when(agentDao).insert(any(AgentDO.class));

        assertThrows(DataIntegrityViolationException.class, () -> service.apply(1L, 100L, 7L));
    }

    /** Regression applying every system squad template one by one: each system template seeded in the repository must apply successfully,
     *  and every agent it creates must explicitly carry kind=STANDARD, preventing template content changes from triggering agent.kind NOT NULL again. */
    @Test
    void apply_seeds_all_system_templates_with_standard_kind() throws IOException {
        List<String> contents = systemTemplateContents();
        assertEquals(3, contents.size(),
                "The number of seeded system squad templates changed; update this test accordingly and re-review the template apply path");

        stubInsertGeneratedIds();
        for (String content : contents) {
            int agentCount = JSON.parseObject(content).getJSONArray("agents").size();
            assertTrue(agentCount > 0, "System template defines no agents: " + content);

            SquadTemplateDO template = new SquadTemplateDO();
            template.setId(1L);
            template.setName("system-template");
            template.setContentJson(content);
            when(templateDao.findById(1L)).thenReturn(template);
            when(repoDao.list(100L, 0, 200)).thenReturn(List.of());
            clearInvocations(agentDao);

            service.apply(1L, 100L, 7L);

            ArgumentCaptor<AgentDO> captor = ArgumentCaptor.forClass(AgentDO.class);
            verify(agentDao, times(agentCount)).insert(captor.capture());
            for (AgentDO inserted : captor.getAllValues()) {
                assertEquals("STANDARD", inserted.getKind(),
                        "Agents created from templates must set kind explicitly: " + inserted.getName());
            }
        }
    }

    private void stubInsertGeneratedIds() {
        doAnswer(inv -> {
            SquadDO s = inv.getArgument(0);
            s.setId(500L);
            return null;
        }).when(squadDao).insert(any(SquadDO.class));

        doAnswer(inv -> {
            SdlcDO s = inv.getArgument(0);
            s.setId(600L);
            return null;
        }).when(sdlcDao).insert(any(SdlcDO.class));

        doAnswer(inv -> {
            SdlcStepDO s = inv.getArgument(0);
            s.setId(700L);
            return null;
        }).when(sdlcStepDao).insert(any(SdlcStepDO.class));

        doAnswer(inv -> {
            AgentDO a = inv.getArgument(0);
            a.setId(800L);
            return null;
        }).when(agentDao).insert(any(AgentDO.class));

        doAnswer(inv -> {
            AgentVersionDO v = inv.getArgument(0);
            v.setId(900L);
            return null;
        }).when(agentVersionDao).insert(any(AgentVersionDO.class));
    }

    /** Extracts every content_json from the system squad template seed SQL (the original stored values, with backslash escapes restored). */
    private static List<String> systemTemplateContents() throws IOException {
        String sql = Files.readString(findSystemTemplateSeed(), StandardCharsets.UTF_8);
        Matcher matcher = Pattern.compile("(?s)SET @template_[a-z]+ = '(.*?)';").matcher(sql);
        List<String> contents = new ArrayList<>();
        while (matcher.find()) {
            contents.add(unescapeSqlString(matcher.group(1)));
        }
        return contents;
    }

    private static Path findSystemTemplateSeed() {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null) {
            Path candidate = dir.resolve("docs/autowonder-community-templates.sql");
            if (Files.isRegularFile(candidate)) {
                return candidate;
            }
            dir = dir.getParent();
        }
        throw new IllegalStateException("System squad template seed SQL not found: docs/autowonder-community-templates.sql");
    }

    private static String unescapeSqlString(String literal) {
        StringBuilder value = new StringBuilder(literal.length());
        for (int i = 0; i < literal.length(); i++) {
            char current = literal.charAt(i);
            if (current != '\\' || i + 1 >= literal.length()) {
                value.append(current);
                continue;
            }
            char escaped = literal.charAt(++i);
            switch (escaped) {
                case 'n' -> value.append('\n');
                case 'r' -> value.append('\r');
                case 't' -> value.append('\t');
                default -> value.append(escaped);
            }
        }
        return value.toString();
    }

    private RepoDO makeRepo(Long id) {
        RepoDO repo = new RepoDO();
        repo.setId(id);
        repo.setName("repo-" + id);
        return repo;
    }
}

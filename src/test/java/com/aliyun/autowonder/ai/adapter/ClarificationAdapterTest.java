package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.access.WorkspaceDomainReadOnlyException;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.clarification.ClarificationDO;
import com.aliyun.autowonder.clarification.ClarificationDao;
import com.aliyun.autowonder.repo.RepoConclusionDO;
import com.aliyun.autowonder.repo.RepoConclusionDao;
import com.aliyun.autowonder.repo.RepoDO;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.workitem.WorkitemCommentDO;
import com.aliyun.autowonder.workitem.WorkitemCommentDao;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ClarificationAdapterTest {

    private ClarificationDao clarificationDao;
    private WorkitemDao workitemDao;
    private WorkitemCommentDao workitemCommentDao;
    private RepoDao repoDao;
    private RepoConclusionDao repoConclusionDao;
    private WorkspaceMemberDao workspaceMemberDao;
    private ClarificationAdapter adapter;

    @BeforeEach
    void setUp() {
        clarificationDao = mock(ClarificationDao.class);
        workitemDao = mock(WorkitemDao.class);
        workitemCommentDao = mock(WorkitemCommentDao.class);
        repoDao = mock(RepoDao.class);
        repoConclusionDao = mock(RepoConclusionDao.class);
        workspaceMemberDao = mock(WorkspaceMemberDao.class);
        adapter = new ClarificationAdapter(clarificationDao, workitemDao,
                workitemCommentDao, repoDao, repoConclusionDao,
                new WorkspaceDomainGuard(workspaceMemberDao));
        AutoWonderContext.get().setUserId(7L);
    }

    @AfterEach
    void tearDown() {
        AutoWonderContext.destroy();
    }

    @Test
    void buildSystemPromptCanReadRepositoryAndWorkitemContextForReadOnlyDomains() {
        WorkspaceMemberDO member = new WorkspaceMemberDO();
        member.setStatus(0);
        member.setIsDeleted(0);
        member.setAccessLevel("READ_WRITE");
        member.setReadOnlyDomains("[\"REPO\"]");
        when(workspaceMemberDao.findByWorkspaceAndUser(100L, 7L)).thenReturn(member);
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setCreatorId(7L);
        session.setBizRefType("WORKITEM");
        session.setBizRefId(9L);

        assertNotNull(adapter.buildSystemPrompt(session));
        verify(workitemDao).findById(9L);
        verify(repoDao).list(100L, 0, 100);

    }

    @Test
    void buildSystemPromptReadsContextsWhenCreatorHasNoForbiddenDomains() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setCreatorId(7L);
        session.setBizRefType("WORKITEM");
        session.setBizRefId(9L);
        WorkitemDO workitem = new WorkitemDO();
        workitem.setId(9L);
        workitem.setTitle("Original title");
        workitem.setContentMd("Work item body");
        when(workitemDao.findById(9L)).thenReturn(workitem);
        when(workitemCommentDao.listByWorkitem(100L, 9L)).thenReturn(List.of());
        RepoDO repo = new RepoDO();
        repo.setId(5L);
        repo.setName("auto-wonder");
        when(repoDao.list(100L, 0, 100)).thenReturn(List.of(repo));

        String prompt = adapter.buildSystemPrompt(session);

        assertTrue(prompt.contains("Original title"));
        assertTrue(prompt.contains("auto-wonder"));
    }

    @Test
    void persistIsBlockedBeforeAnyWriteWhenOperatorForbidsClarificationDomain() {
        WorkspaceMemberDO member = new WorkspaceMemberDO();
        member.setStatus(0);
        member.setIsDeleted(0);
        member.setAccessLevel("READ_WRITE");
        member.setReadOnlyDomains("[\"CLARIFICATION\"]");
        when(workspaceMemberDao.findByWorkspaceAndUser(100L, 7L)).thenReturn(member);
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setBizRefId(9L);

        assertThrows(WorkspaceDomainReadOnlyException.class,
                () -> adapter.persistConfirmedResult(session, "{\"clarificationMd\":\"x\"}"));

        verify(clarificationDao, never()).insert(any(ClarificationDO.class));
        verify(clarificationDao, never()).update(anyLong(), anyLong(), any());
    }

    @Test
    void sceneIsClarification() {
        assertEquals(AiConstants.Scene.CLARIFICATION, adapter.scene());
    }

    @Test
    void validateRejectsNullClarificationMd() {
        String result = adapter.validateResult("{\"solution\":\"x\"}");
        assertNotNull(result);
    }

    @Test
    void validateAcceptsValidResult() {
        String json = JSON.toJSONString(new java.util.LinkedHashMap<>() {{
            put("clarificationMd", "# Clarified requirements");
        }});
        assertNull(adapter.validateResult(json));
    }

    @Test
    void persistCreatesWhenNoneExists() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setBizRefId(10L);
        when(clarificationDao.findByWorkitem(10L)).thenReturn(null);

        String json = "{\"clarificationMd\":\"# Result\"}";
        adapter.persistConfirmedResult(session, json);

        ArgumentCaptor<ClarificationDO> cap = ArgumentCaptor.forClass(ClarificationDO.class);
        verify(clarificationDao).insert(cap.capture());
        assertEquals("# Result", cap.getValue().getContentMd());
        assertEquals(100L, cap.getValue().getTenantId());
    }

    @Test
    void buildSystemPromptIncludesWorkitemContext() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setCreatorId(7L);
        session.setBizRefType("WORKITEM");
        session.setBizRefId(10L);

        WorkitemDO workitem = new WorkitemDO();
        workitem.setId(10L);
        workitem.setTitle("Implement user login");
        workitem.setContentMd("Must support login with phone number and email");
        when(workitemDao.findById(10L)).thenReturn(workitem);

        WorkitemCommentDO comment = new WorkitemCommentDO();
        comment.setAuthorRef(1L);
        comment.setContentMd("Also need to consider third-party login");
        when(workitemCommentDao.listByWorkitem(100L, 10L)).thenReturn(List.of(comment));
        when(repoDao.list(100L, 0, 100)).thenReturn(List.of());

        String prompt = adapter.buildSystemPrompt(session);

        assertTrue(prompt.contains("requirement clarification expert"));
        assertTrue(prompt.contains("Implement user login"));
        assertTrue(prompt.contains("Must support login with phone number and email"));
        assertTrue(prompt.contains("Also need to consider third-party login"));
    }

    @Test
    void buildSystemPromptIncludesRepoContext() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setCreatorId(7L);
        session.setBizRefType("WORKITEM");
        session.setBizRefId(10L);

        when(workitemDao.findById(10L)).thenReturn(null);

        RepoDO repo = new RepoDO();
        repo.setId(1L);
        repo.setName("auto-wonder");
        repo.setUrl("git@github.com:example/auto-wonder.git");
        repo.setDescription("SDLC platform");
        when(repoDao.list(100L, 0, 100)).thenReturn(List.of(repo));

        RepoConclusionDO conclusion = new RepoConclusionDO();
        conclusion.setPurpose("SDLC full-lifecycle management platform");
        conclusion.setKeyBusiness("requirement management, repository scanning");
        conclusion.setUpstreams("GitLab");
        conclusion.setDownstreams("CI/CD");
        when(repoConclusionDao.findByRepoId(1L)).thenReturn(conclusion);

        String prompt = adapter.buildSystemPrompt(session);

        assertTrue(prompt.contains("auto-wonder"));
        assertTrue(prompt.contains("SDLC full-lifecycle management platform"));
        assertTrue(prompt.contains("requirement management, repository scanning"));
        assertTrue(prompt.contains("GitLab"));
        assertTrue(prompt.contains("CI/CD"));
    }

    @Test
    void buildSystemPromptHandlesNoWorkitemGracefully() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setCreatorId(7L);
        session.setBizRefType("OTHER");
        session.setBizRefId(10L);

        when(repoDao.list(100L, 0, 100)).thenReturn(List.of());

        String prompt = adapter.buildSystemPrompt(session);
        assertTrue(prompt.contains("requirement clarification expert"));
        assertFalse(prompt.contains("Requirement info"));
    }

    @Test
    void persistUpdatesWhenExists() {
        AiSessionDO session = new AiSessionDO();
        session.setTenantId(100L);
        session.setBizRefId(10L);

        ClarificationDO existing = new ClarificationDO();
        existing.setId(5L);
        existing.setTenantId(100L);
        when(clarificationDao.findByWorkitem(10L)).thenReturn(existing);

        String json = "{\"clarificationMd\":\"# Updated\"}";
        adapter.persistConfirmedResult(session, json);

        verify(clarificationDao).update(5L, 100L, "# Updated");
    }
}

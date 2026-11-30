package com.aliyun.autowonder.prd;

import com.aliyun.autowonder.conversation.AgentConversationDO;
import com.aliyun.autowonder.conversation.AgentConversationDao;
import com.aliyun.autowonder.conversation.AgentConversationTurnDao;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.redis.RedisManager;
import com.aliyun.autowonder.repo.RepoDO;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.websocket.PresenceManager;
import com.aliyun.autowonder.websocket.SessionRegistry;
import com.aliyun.autowonder.websocket.WsDispatchTransport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class PrdBootstrapWorkerTest {
    private final WorkitemLaunchDao launches = mock(WorkitemLaunchDao.class);
    private final PrdDesignRuntimeDao runtimes = mock(PrdDesignRuntimeDao.class);
    private final PrdDesignRuntimeDO runtime = new PrdDesignRuntimeDO();
    private final PrdDesignTemplateService templates = mock(PrdDesignTemplateService.class);
    private final PrdDesignDao designs = mock(PrdDesignDao.class);
    private final RedisManager redis = mock(RedisManager.class);
    private PrdBootstrapWorker worker;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        var conversations = mock(AgentConversationDao.class);
        var conversation = new AgentConversationDO();
        conversation.setExecutorId(9L);
        when(conversations.findById(1L, 3L)).thenReturn(conversation);
        runtime.setExecutorId(9L);
        runtime.setSourceKey("source");
        runtime.setStatus("STARTING");
        when(runtimes.find(1L, 3L)).thenReturn(runtime);
        var preview = mock(PrdReviewPreviewProperties.class);
        var binding = new PrdReviewPreviewProperties.Binding();
        binding.setId("binding");
        binding.setSourceKey("source");
        binding.setAutomatic(true);
        when(preview.forRuntime(runtime)).thenReturn(binding);
        var repo = new RepoDO();
        repo.setUrl("git@example.test:team/demo.git");
        var repos = mock(RepoDao.class);
        when(repos.findById(6L)).thenReturn(repo);
        var presence = mock(PresenceManager.class);
        when(presence.currentSessionId(9L)).thenReturn("executor-session");
        when(templates.download()).thenReturn(new PrdDesignTemplateService.Download("template", "digest"));
        var review = mock(PrdReviewService.class);
        when(review.canManage(1L, 7L)).thenReturn(true);
        ObjectProvider<PrdReviewService> reviews = mock(ObjectProvider.class);
        when(reviews.getObject()).thenReturn(review);
        worker = new PrdBootstrapWorker(launches, mock(WorkitemLaunchAccess.class), conversations,
                mock(AgentConversationTurnDao.class), runtimes, preview, mock(PrdPreviewRecovery.class),
                templates, designs, repos, presence, mock(SessionRegistry.class), redis, null, null, reviews,
                mock(TransactionTemplate.class));
    }

    @ParameterizedTest
    @ValueSource(strings = {".", "frontend"})
    void configuredDesignBaseStartsDirectlyRegardlessOfApplicationDirectory(String appRoot) {
        repositorySource(true, false, "design-main", appRoot);
        var frame = dispatch(6L, "QUEUED");
        assertEquals("design-main", frame.get("branch"));
        assertEquals(appRoot, frame.get("appRoot"));
        assertFalse(frame.containsKey("step"));
        verifyNoInteractions(templates);
    }

    @Test
    void repositoryWithoutDesignBaseRunsPreparationBeforeInstalling() {
        repositorySource(false, true, "master", ".");
        var frame = dispatch(6L, "QUEUED");
        assertEquals("master", frame.get("branch"));
        assertEquals("PREPARE", frame.get("step"));
        assertEquals("template", frame.get("templateUrl"));
    }

    @Test
    void newProjectStartsDirectlyFromTheTemplate() {
        var frame = dispatch(null, "QUEUED");
        assertEquals("template", frame.get("templateUrl"));
        assertFalse(frame.containsKey("repoUrl"));
        assertFalse(frame.containsKey("step"));
    }

    @Test
    void completedPreparationInstallsInTheDirectoryReportedByTheModel() {
        repositorySource(false, true, "master", ".");
        runtime.setStatus("CONFIGURED");
        runtime.setDirectory("design-demo/2/source/web");
        var frame = dispatch(6L, "INSTALLING");
        assertEquals("INSTALL", frame.get("step"));
        assertEquals(runtime.getDirectory(), frame.get("directory"));
        assertFalse(frame.containsKey("repoUrl"));
        verifyNoInteractions(templates);
    }

    @Test
    void existingLaunchWithoutTheNewPolicyKeepsItsPreparationPath() {
        repositorySource(true, null, "design-main", ".");
        assertEquals("PREPARE", dispatch(6L, "PREPARING").get("step"));
    }

    private void repositorySource(boolean managed, Boolean prepare, String branch, String appRoot) {
        var source = new PrdProjectSnapshot();
        source.setManagedDesign(managed);
        source.setPreparePreview(prepare);
        source.setBranch(branch);
        source.setAppRoot(appRoot);
        var design = new PrdDesignDO();
        design.setTargetConfigJson(JSON.toJSONString(source));
        when(designs.findByWorkitem(1L, 2L)).thenReturn(design);
    }

    private JSONObject dispatch(Long repoId, String phase) {
        var launch = new WorkitemLaunchDao.Launch(1, 2, 3, "DESIGN", 4, 5, repoId, 7, phase, 1);
        when(launches.due()).thenReturn(List.of(launch));
        when(launches.claim(launch)).thenReturn(1);
        worker.tick();
        var payload = ArgumentCaptor.forClass(String.class);
        verify(redis).publish(eq(WsDispatchTransport.BROADCAST_CHANNEL), payload.capture());
        var frame = JSON.parseObject(payload.getValue());
        assertEquals("PRD_PREVIEW_BOOTSTRAP", frame.get("type"));
        return frame;
    }
}

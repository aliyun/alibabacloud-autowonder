package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.dispatch.WorkitemAssignedEvent;
import com.aliyun.autowonder.im.notification.WorkitemHumanAssignedEvent;
import com.aliyun.autowonder.integration.event.WorkitemCommentCreatedEvent;
import com.aliyun.autowonder.integration.event.WorkitemStatusChangedEvent;
import com.aliyun.autowonder.statemachine.StatusNodeDO;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.workitem.WorkitemCommentMentionDO;
import com.aliyun.autowonder.workitem.WorkitemCommentMentionDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.aliyun.autowonder.workitem.WorkitemWatcherService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Watcher in-app notification listener: recipients = active watchers − actor (humans) − the event's dedicated recipients.
 * Covers the deduplication basis required by the spec (owner + @mentioned + watcher receives only one) and tenant visibility.
 */
class InAppWorkitemWatcherListenerTest {

    private static final long TENANT = 1L;
    private static final long WORKITEM = 42L;
    private static final long COMMENT = 777L;

    private NotifyService notifyService;
    private WorkitemWatcherService watcherService;
    private WorkitemDao workitemDao;
    private UserDao userDao;
    private AgentDao agentDao;
    private StatusNodeDao statusNodeDao;
    private WorkitemCommentMentionDao commentMentionDao;
    private InAppWorkitemWatcherListener listener;

    @BeforeEach
    void setUp() {
        notifyService = mock(NotifyService.class);
        watcherService = mock(WorkitemWatcherService.class);
        workitemDao = mock(WorkitemDao.class);
        userDao = mock(UserDao.class);
        agentDao = mock(AgentDao.class);
        statusNodeDao = mock(StatusNodeDao.class);
        commentMentionDao = mock(WorkitemCommentMentionDao.class);
        listener = new InAppWorkitemWatcherListener(notifyService, watcherService, workitemDao, userDao,
                agentDao, statusNodeDao, commentMentionDao);
    }

    private void stubWorkitem(long tenantId) {
        WorkitemDO w = new WorkitemDO();
        w.setId(WORKITEM);
        w.setTenantId(tenantId);
        w.setTitle("Fix login bug");
        when(workitemDao.findById(WORKITEM)).thenReturn(w);
    }

    private void stubWatchers(Long... ids) {
        when(watcherService.watcherUserIds(TENANT, WORKITEM)).thenReturn(Arrays.asList(ids));
    }

    private void stubHuman(long id, String nickname) {
        UserDO u = new UserDO();
        u.setId(id);
        u.setNickname(nickname);
        u.setUsername("user" + id);
        when(userDao.findByIdIncludingDeleted(id)).thenReturn(u);
    }

    private WorkitemCommentMentionDO mention(long commentId, String targetType, Long targetRef) {
        WorkitemCommentMentionDO m = new WorkitemCommentMentionDO();
        m.setCommentId(commentId);
        m.setTargetType(targetType);
        m.setTargetRef(targetRef);
        return m;
    }

    private NotifyEvent captureNotify() {
        ArgumentCaptor<NotifyEvent> captor = ArgumentCaptor.forClass(NotifyEvent.class);
        verify(notifyService).notify(captor.capture());
        return captor.getValue();
    }

    @Test
    void commentNotifiesWatchersExcludingHumanActorAndMentioned() {
        stubWorkitem(TENANT);
        // Watchers 10/20/30: 10 is the comment author, 20 is @mentioned; only 30 should receive the watcher notification
        stubWatchers(10L, 20L, 30L);
        stubHuman(10L, "Alice");
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM))
                .thenReturn(Collections.singletonList(mention(COMMENT, "HUMAN", 20L)));

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "please review"));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_COMMENT", sent.getType());
        assertEquals("New comment on a watched Work item", sent.getTitle());
        assertEquals("/workitems/42", sent.getLink());
        assertEquals("WORKITEM", sent.getRefType());
        assertEquals(WORKITEM, sent.getRefId());
        assertEquals(Collections.singletonList(30L), sent.getRecipientIds());
        assertTrue(sent.getContent().contains("Alice"));
        assertTrue(sent.getContent().contains("please review"));
    }

    @Test
    void commentFromAgentActorDoesNotExcludeActorAsHuman() {
        stubWorkitem(TENANT);
        stubWatchers(30L, 40L);
        AgentDO agent = new AgentDO();
        agent.setName("Feature Increment Analyst");
        when(agentDao.findById(40013L)).thenReturn(agent);
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM)).thenReturn(Collections.emptyList());

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "AGENT", 40013L, "Analysis complete"));

        NotifyEvent sent = captureNotify();
        assertEquals(Arrays.asList(30L, 40L), sent.getRecipientIds());
        assertTrue(sent.getContent().contains("Feature Increment Analyst"));
    }

    @Test
    void commentIgnoredWhenWorkitemTenantMismatch() {
        stubWorkitem(TENANT + 1);

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "hi"));

        verify(notifyService, never()).notify(any());
    }

    @Test
    void commentSendsNothingWhenNoWatchers() {
        stubWorkitem(TENANT);
        when(watcherService.watcherUserIds(TENANT, WORKITEM)).thenReturn(Collections.emptyList());
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM)).thenReturn(Collections.emptyList());

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "hi"));

        verify(notifyService, never()).notify(any());
    }

    @Test
    void commentSwallowsDownstreamException() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM)).thenReturn(Collections.emptyList());
        doThrow(new RuntimeException("db down")).when(notifyService).notify(any());

        assertDoesNotThrow(() -> listener.onCommentCreated(
                new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "hi")));
    }

    @Test
    void humanAssignmentExcludesNewOwnerEvenWhenAlsoWatcher() {
        // Watchers 50/60: 50 is the new owner, already informed via the assignment notification; excluded here, leaving only 60
        stubWatchers(50L, 60L);
        stubHuman(50L, "Bob");

        listener.onHumanAssigned(new WorkitemHumanAssignedEvent(
                TENANT, WORKITEM, "Fix login bug", 555L, 50L, "HUMAN", 70L, "Carol", "req-1"));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_ASSIGNED", sent.getType());
        assertEquals("Owner changed on a watched Work item", sent.getTitle());
        assertEquals(Collections.singletonList(60L), sent.getRecipientIds());
    }

    @Test
    void humanAssignmentExcludesHumanActor() {
        stubWatchers(70L, 60L);
        stubHuman(50L, "Bob");

        // Actor 70 is also a watcher; after exclusion only 60 remains
        listener.onHumanAssigned(new WorkitemHumanAssignedEvent(
                TENANT, WORKITEM, "Fix login bug", 555L, 50L, "HUMAN", 70L, "Carol", "req-1"));

        assertEquals(Collections.singletonList(60L), captureNotify().getRecipientIds());
    }

    @Test
    void agentAssignmentExcludesTriggeringUser() {
        stubWorkitem(TENANT);
        stubWatchers(80L, 90L);
        AgentDO agent = new AgentDO();
        agent.setName("Full-stack Development");
        when(agentDao.findById(40013L)).thenReturn(agent);

        // userId=80 triggered the assignment and is a watcher; after exclusion only 90 remains
        listener.onAgentAssigned(new WorkitemAssignedEvent(TENANT, WORKITEM, null, 40013L, 1, 80L));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_ASSIGNED", sent.getType());
        assertEquals(Collections.singletonList(90L), sent.getRecipientIds());
        assertTrue(sent.getContent().contains("Full-stack Development"));
    }

    @Test
    void agentAssignmentIgnoredWhenWorkitemTenantMismatch() {
        stubWorkitem(TENANT + 1);

        listener.onAgentAssigned(new WorkitemAssignedEvent(TENANT, WORKITEM, null, 40013L, 1, 80L));

        verify(notifyService, never()).notify(any());
    }

    @Test
    void statusChangeInProgressUsesStatusChangedTypeAndExcludesHumanActor() {
        stubWorkitem(TENANT);
        stubWatchers(10L, 30L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("IN_PROGRESS");
        node.setName("In Development");
        when(statusNodeDao.findById(300L)).thenReturn(node);

        // The 4-arg constructor defaults to a human actor; userId=10 is both watcher and actor, so after exclusion only 30 remains
        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 300L, 10L));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_STATUS_CHANGED", sent.getType());
        assertEquals("Status updated on a watched Work item", sent.getTitle());
        assertEquals(Collections.singletonList(30L), sent.getRecipientIds());
        assertTrue(sent.getContent().contains("In Development"));
    }

    @Test
    void statusChangeDoneCategoryUsesCompletedType() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("DONE");
        node.setName("Done");
        when(statusNodeDao.findById(301L)).thenReturn(node);

        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 301L, 10L));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_COMPLETED", sent.getType());
        assertEquals("A watched Work item was completed or closed", sent.getTitle());
        assertEquals(Collections.singletonList(30L), sent.getRecipientIds());
    }

    @Test
    void statusChangeCanceledCategoryUsesCompletedType() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("CANCELED");
        node.setName("Closed");
        when(statusNodeDao.findById(302L)).thenReturn(node);

        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 302L, 10L));

        assertEquals("WATCHED_COMPLETED", captureNotify().getType());
    }

    @Test
    void statusChangeByAgentActorDoesNotExcludeAnyWatcher() {
        stubWorkitem(TENANT);
        stubWatchers(10L, 30L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("IN_PROGRESS");
        node.setName("In Development");
        when(statusNodeDao.findById(300L)).thenReturn(node);

        // Agent-driven transition: userId=10 is the agent's linked user, but the actor is AGENT, so no human exclusion applies
        listener.onStatusChanged(new WorkitemStatusChangedEvent(
                WorkitemStatusChangedEvent.ACTOR_AGENT, TENANT, WORKITEM, 300L, 10L));

        assertEquals(Arrays.asList(10L, 30L), captureNotify().getRecipientIds());
    }

    @Test
    void statusChangeSendsNothingWhenNoWatchersRemain() {
        stubWorkitem(TENANT);
        stubWatchers(10L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("IN_PROGRESS");
        when(statusNodeDao.findById(300L)).thenReturn(node);

        // The only watcher is the actor themselves; after exclusion there are no recipients
        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 300L, 10L));

        verify(notifyService, never()).notify(any());
    }

    @Test
    void notifiedOnceWhenUserIsOwnerMentionedAndWatcher() {
        // User 20 is both @mentioned and a watcher: already notified separately as an @ target in the comment event, so the watcher notification must exclude them to avoid duplicates
        stubWorkitem(TENANT);
        stubWatchers(20L, 30L);
        stubHuman(10L, "Alice");
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM))
                .thenReturn(Collections.singletonList(mention(COMMENT, "HUMAN", 20L)));

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "cc @20"));

        List<Long> recipients = captureNotify().getRecipientIds();
        assertFalse(recipients.contains(20L));
        assertEquals(Collections.singletonList(30L), recipients);
    }

    // ---- NB-QA-1: onStatusChanged tenant-mismatch early-return branch (the only previously uncovered spot among the 4 event entries) ----

    @Test
    void statusChangeIgnoredWhenWorkitemTenantMismatch() {
        stubWorkitem(TENANT + 1);

        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 300L, 10L));

        verify(notifyService, never()).notify(any());
    }

    // ---- NB-QA-2: name fallback branches (humanName / agentName / statusName) ----

    @Test
    void commentActorNameFallsBackToUserIdWhenUserMissing() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        // Do not stub userDao.findByIdIncludingDeleted(10) → returns null, humanName falls back to the userId as a string
        when(commentMentionDao.listByWorkitem(TENANT, WORKITEM)).thenReturn(Collections.emptyList());

        listener.onCommentCreated(new WorkitemCommentCreatedEvent(TENANT, WORKITEM, COMMENT, "HUMAN", 10L, "hello"));

        assertTrue(captureNotify().getContent().startsWith("10 posted a new comment on work item “"));
    }

    @Test
    void agentAssignmentNameFallsBackToPlaceholderWhenAgentIdNull() {
        stubWorkitem(TENANT);
        stubWatchers(90L);

        // agentId=null → agentName falls back to "Agent"; the template already contains it once, so assert two consecutive occurrences to pinpoint the fallback branch
        listener.onAgentAssigned(new WorkitemAssignedEvent(TENANT, WORKITEM, null, null, 1, 80L));

        NotifyEvent sent = captureNotify();
        assertTrue(sent.getContent().contains("Agent Agent"));
        assertEquals(Collections.singletonList(90L), sent.getRecipientIds());
    }

    @Test
    void agentAssignmentNameFallsBackToIdWhenAgentMissing() {
        stubWorkitem(TENANT);
        stubWatchers(90L);
        // Do not stub agentDao.findById(40013) → returns null, agentName falls back to the id string

        listener.onAgentAssigned(new WorkitemAssignedEvent(TENANT, WORKITEM, null, 40013L, 1, 80L));

        assertTrue(captureNotify().getContent().contains("40013"));
    }

    @Test
    void statusNameFallsBackToPlaceholderWhenNodeMissing() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        // Do not stub statusNodeDao.findById(300) → node=null, non-terminal and statusName falls back to "Unknown status"

        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 300L, 10L));

        NotifyEvent sent = captureNotify();
        assertEquals("WATCHED_STATUS_CHANGED", sent.getType());
        assertTrue(sent.getContent().contains("Unknown status"));
    }

    @Test
    void statusNameFallsBackToCodeWhenNameBlank() {
        stubWorkitem(TENANT);
        stubWatchers(30L);
        StatusNodeDO node = new StatusNodeDO();
        node.setCategory("IN_PROGRESS");
        node.setCode("DEV_NODE");
        // name left blank → statusName falls back to the code
        when(statusNodeDao.findById(300L)).thenReturn(node);

        listener.onStatusChanged(new WorkitemStatusChangedEvent(TENANT, WORKITEM, 300L, 10L));

        assertTrue(captureNotify().getContent().contains("DEV_NODE"));
    }
}

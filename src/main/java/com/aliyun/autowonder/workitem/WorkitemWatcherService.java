package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.UserAccountStates;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import com.aliyun.autowonder.workitem.dto.ParticipantVO;
import com.aliyun.autowonder.workitem.dto.WatchStateVO;
import com.aliyun.autowonder.workitem.dto.WorkitemVO;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Service for human watch (watcher) relationships. Watching is independent of owner/creator/@/agent
 * assignment; it grants no extra permissions and does not change work item ownership or status —
 * it only serves as an additional notification recipient source.
 */
@Service
public class WorkitemWatcherService {

    /** Role name displayed in the watcher list, distinct from owner and human participants. */
    private static final String WATCHER_ROLE_NAME = "Watcher";

    private final WorkitemWatcherDao watcherDao;
    private final WorkitemDao workitemDao;
    private final UserDao userDao;
    private final WorkspaceMemberDao workspaceMemberDao;

    public WorkitemWatcherService(WorkitemWatcherDao watcherDao, WorkitemDao workitemDao, UserDao userDao,
            WorkspaceMemberDao workspaceMemberDao) {
        this.watcherDao = watcherDao;
        this.workitemDao = workitemDao;
        this.userDao = userDao;
        this.workspaceMemberDao = workspaceMemberDao;
    }

    /** Idempotent watch: repeated watching adds no relationship; returns the state after watching. */
    @Transactional
    public WatchStateVO follow(long workitemId, long tenantId, long userId) {
        requireWorkitem(workitemId, tenantId);
        WorkitemWatcherDO watcher = new WorkitemWatcherDO();
        watcher.setTenantId(tenantId);
        watcher.setWorkitemId(workitemId);
        watcher.setUserId(userId);
        watcherDao.insertIgnore(watcher);
        return watchState(workitemId, tenantId, userId);
    }

    /** Idempotent unwatch: unwatching a non-existent watch also returns the not-watching state. */
    @Transactional
    public WatchStateVO unfollow(long workitemId, long tenantId, long userId) {
        requireWorkitem(workitemId, tenantId);
        watcherDao.delete(tenantId, workitemId, userId);
        return watchState(workitemId, tenantId, userId);
    }

    /** The current user's watch state for a work item and the total watcher count. */
    public WatchStateVO watchState(long workitemId, long tenantId, long userId) {
        boolean watched = watcherDao.find(tenantId, workitemId, userId) != null;
        return new WatchStateVO(workitemId, watched, watchers(tenantId, workitemId).size());
    }

    /** List the effective watchers of a work item; users who lost workspace access no longer appear. */
    public List<ParticipantVO> listWatchers(long workitemId, long tenantId) {
        requireWorkitem(workitemId, tenantId);
        List<ParticipantVO> watchers = new ArrayList<>();
        for (UserDO user : watchers(tenantId, workitemId)) {
            watchers.add(toWatcherParticipant(user));
        }
        return watchers;
    }

    /** User objects of effective watchers, ordered by watch time ascending, with the same visibility rules as listWatchers. */
    public List<UserDO> watchers(long tenantId, long workitemId) {
        List<UserDO> users = new ArrayList<>();
        for (WorkitemWatcherDO row : safeList(watcherDao.listByWorkitem(tenantId, workitemId))) {
            if (row == null || row.getUserId() == null || !isActiveWorkspaceMember(tenantId, row.getUserId())) {
                continue;
            }
            UserDO user = userDao.findById(row.getUserId());
            if (user != null) {
                users.add(user);
            }
        }
        return users;
    }

    /** Effective watcher ids, used for notification recipient deduplication. */
    public List<Long> watcherUserIds(long tenantId, long workitemId) {
        List<Long> ids = new ArrayList<>();
        for (UserDO user : watchers(tenantId, workitemId)) {
            ids.add(user.getId());
        }
        return ids;
    }

    /** Ids of work items the current user watches in this workspace, for one-shot watch-state backfill on the list page. */
    public Set<Long> watchedWorkitemIds(long tenantId, long userId) {
        Set<Long> ids = new HashSet<>();
        for (WorkitemWatcherDO row : safeList(watcherDao.listByUser(tenantId, userId))) {
            if (row != null && row.getWorkitemId() != null) {
                ids.add(row.getWorkitemId());
            }
        }
        return ids;
    }

    /** Backfill the watched field for a page of work items with a single watch-relationship query. */
    public void applyWatchState(List<WorkitemVO> items, long tenantId, long userId) {
        if (items == null || items.isEmpty()) {
            return;
        }
        Set<Long> watched = watchedWorkitemIds(tenantId, userId);
        for (WorkitemVO item : items) {
            if (item != null && item.getId() != null) {
                item.setWatched(watched.contains(item.getId()));
            }
        }
    }

    /** Backfill the watched field for a single work item. */
    public void applyWatchState(WorkitemVO item, long tenantId, long userId) {
        if (item == null || item.getId() == null) {
            return;
        }
        item.setWatched(watcherDao.find(tenantId, item.getId(), userId) != null);
    }

    private boolean isActiveWorkspaceMember(long tenantId, long userId) {
        WorkspaceMemberDO member = workspaceMemberDao.findByWorkspaceAndUser(tenantId, userId);
        return member != null && member.getStatus() != null && member.getStatus() == 0;
    }

    private WorkitemDO requireWorkitem(long workitemId, long tenantId) {
        WorkitemDO workitem = workitemDao.findById(workitemId);
        if (workitem == null || workitem.getTenantId() == null || workitem.getTenantId() != tenantId) {
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        }
        return workitem;
    }

    private ParticipantVO toWatcherParticipant(UserDO user) {
        ParticipantVO vo = new ParticipantVO();
        vo.setUserId(user.getId());
        vo.setTargetType("HUMAN");
        vo.setName(userName(user));
        vo.setDisplayId(String.valueOf(user.getId()));
        vo.setAgent(false);
        vo.setRole("HUMAN");
        vo.setRoleName(WATCHER_ROLE_NAME);
        vo.setOnline(false);
        vo.setStatus(user.getStatus() == null ? null : String.valueOf(user.getStatus()));
        return vo;
    }

    public static String userName(UserDO user) {
        return UserAccountStates.displayName(user);
    }

    private static <T> List<T> safeList(List<T> rows) {
        return rows == null ? Collections.<T>emptyList() : rows;
    }
}

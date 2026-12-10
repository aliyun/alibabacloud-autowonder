package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.workspace.WorkspaceDO;
import com.aliyun.autowonder.workspace.WorkspaceDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import com.aliyun.autowonder.workitem.dto.WorkitemOwningWorkspaceVO;
import org.springframework.stereotype.Component;

import java.util.Optional;

/**
 * Resolves the owning workspace of a work item when it is not found in the current workspace (work item 55699).
 *
 * <p>Ownership resolution must pass server-side permission checks: workspace info is returned only
 * when the work item actually exists, its owning workspace is usable, and the current user is still
 * an active member of that workspace; otherwise empty is returned and the caller keeps treating it as
 * "work item not found", preventing probing of inaccessible workspaces or work items via global work item ids.
 */
@Component
public class WorkitemOwningWorkspaceResolver {

    private final WorkitemDao workitemDao;
    private final WorkspaceDao workspaceDao;
    private final WorkspaceMemberDao workspaceMemberDao;

    public WorkitemOwningWorkspaceResolver(WorkitemDao workitemDao, WorkspaceDao workspaceDao,
                                           WorkspaceMemberDao workspaceMemberDao) {
        this.workitemDao = workitemDao;
        this.workspaceDao = workspaceDao;
        this.workspaceMemberDao = workspaceMemberDao;
    }

    public Optional<WorkitemOwningWorkspaceVO> resolve(long workitemId, long currentUserId,
                                                       long currentWorkspaceId) {
        Long owningWorkspaceId = workitemDao.findTenantIdById(workitemId);
        if (owningWorkspaceId == null || owningWorkspaceId == currentWorkspaceId) {
            return Optional.empty();
        }
        if (workspaceDao.countUsable(owningWorkspaceId) == 0) {
            return Optional.empty();
        }
        if (!isActiveMember(workspaceMemberDao.findByWorkspaceAndUser(owningWorkspaceId, currentUserId))) {
            return Optional.empty();
        }
        WorkspaceDO workspace = workspaceDao.findById(owningWorkspaceId);
        if (workspace == null || workspace.getName() == null) {
            return Optional.empty();
        }
        WorkitemOwningWorkspaceVO owning = new WorkitemOwningWorkspaceVO();
        owning.setWorkspaceId(owningWorkspaceId);
        owning.setWorkspaceName(workspace.getName());
        return Optional.of(owning);
    }

    /** Consistent with AuthFilter's active-member check: not deleted and status=0. */
    private static boolean isActiveMember(WorkspaceMemberDO member) {
        return member != null
                && Integer.valueOf(0).equals(member.getIsDeleted())
                && Integer.valueOf(0).equals(member.getStatus());
    }
}

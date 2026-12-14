package com.aliyun.autowonder.squad.dto;

import lombok.Getter;
import lombok.Setter;

/** Copy result for a single target workspace; on failure it carries only a safe error code and summary, never secret values or executor credentials. */
@Getter
@Setter
public class CopyTargetResultVO {

    private Long workspaceId;
    private String workspaceName;
    private boolean success;
    private Long squadId;
    private String errorCode;
    private String message;

    public static CopyTargetResultVO success(Long workspaceId, String workspaceName, Long squadId) {
        CopyTargetResultVO vo = new CopyTargetResultVO();
        vo.setWorkspaceId(workspaceId);
        vo.setWorkspaceName(workspaceName);
        vo.setSuccess(true);
        vo.setSquadId(squadId);
        return vo;
    }

    public static CopyTargetResultVO failure(Long workspaceId, String workspaceName,
                                             String errorCode, String message) {
        CopyTargetResultVO vo = new CopyTargetResultVO();
        vo.setWorkspaceId(workspaceId);
        vo.setWorkspaceName(workspaceName);
        vo.setSuccess(false);
        vo.setErrorCode(errorCode);
        vo.setMessage(message);
        return vo;
    }
}

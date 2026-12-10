package com.aliyun.autowonder.workspace.guide;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * New-workspace Chief initialization guide progress. A global table keyed by workspace_id +
 * user_id; it is not rewritten by the tenant interceptor and does not fan out with the
 * workspace list.
 */
@Getter
@Setter
public class WorkspaceGuideProgressDO {
    private Long id;
    private Long workspaceId;
    private Long userId;
    private String status;
    private Integer stage;
    private Integer substep;
    private Long conversationId;
    private String clientMessageId;
    private Integer version;
    private Date gmtCreate;
    private Date gmtModified;
    private Long creatorId;
    private Long modifierId;
}

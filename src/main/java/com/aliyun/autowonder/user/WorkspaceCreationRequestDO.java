package com.aliyun.autowonder.user;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Workspace-creation permission request: a user may have only one pending request at a time (pending_marker unique key). */
@Getter
@Setter
public class WorkspaceCreationRequestDO {
    private Long id;
    private Long userId;
    /** PENDING / FULFILLED. */
    private String status;
    /** 1 while pending, set to NULL once handled, so a later revocation allows requesting again. */
    private Integer pendingMarker;
    private Date gmtCreate;
    private Date gmtModified;
}

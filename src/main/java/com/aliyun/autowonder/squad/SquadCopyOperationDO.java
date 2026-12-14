package com.aliyun.autowonder.squad;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Cross-workspace copy operation record: one row per (source workspace, user, request id, target workspace),
 * used for duplicate-request deduplication reads, per-target results, and tracking compensation of resources
 * created outside the transaction. No plaintext credentials are stored.
 */
@Getter
@Setter
public class SquadCopyOperationDO {

    public static final String STATUS_IN_PROGRESS = "IN_PROGRESS";
    public static final String STATUS_SUCCESS = "SUCCESS";
    public static final String STATUS_FAILED = "FAILED";

    private Long id;
    private Long sourceWorkspaceId;
    private Long sourceSquadId;
    private Long userId;
    private String requestId;
    private Long targetWorkspaceId;
    private String requestFingerprint;
    private String sourceSnapshotRef;
    private String status;
    private Long targetSquadId;
    private String errorCode;
    private String errorMessage;
    private String resourceCleanupJson;
    private Date gmtCreate;
    private Date gmtModified;
}

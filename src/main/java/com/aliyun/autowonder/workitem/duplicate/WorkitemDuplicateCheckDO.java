package com.aliyun.autowonder.workitem.duplicate;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Persisted record of one duplicate work item check (draft precheck or after-save task). */
@Getter
@Setter
public class WorkitemDuplicateCheckDO {
    private Long id;
    private Long tenantId;
    private Long operatorId;
    /** Only for after-save tasks; null for draft prechecks. */
    private Long workitemId;
    /** Frontend form session identifier, used to deduplicate requests within the same form; only for draft prechecks. */
    private String formRequestId;
    private String title;
    private String titleFingerprint;
    private Long excludeWorkitemId;
    /** Candidate window start, fixed at creation to avoid window drift between batches missing candidates. */
    private Date candidateSince;
    private Integer candidateTotal;
    /** Full candidate snapshot `[{"id":1,"title":".."}]` persisted after the first query; never re-queried once non-empty. */
    private String candidateSnapshotJson;
    /** Legacy batch cursor; single full analysis no longer uses it as a behavioral basis. */
    private Integer nextBatchIndex;
    /** Stable Chief call identifier fixed at creation; kept in terminal states for locating and canceling. */
    private String requestId;
    /** PENDING / RUNNING / SUCCEEDED / FAILED / CANCELED / SKIPPED */
    private String status;
    private String matchJson;
    private String error;
    /** After timeout, best-effort cancellation of the model session is pending; a failed cancel only logs ERROR and does not wait for ACK. */
    private Integer cancelPending;
    private Date deadlineAt;
    private Date leaseUntil;
    private Integer attempt;
    private Date gmtCreate;
    private Date gmtModified;
}

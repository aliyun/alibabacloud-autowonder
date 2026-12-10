package com.aliyun.autowonder.dispatch;

/** Published after dispatch reaches the succeeded terminal state (AFTER_COMMIT); artifact upload is complete, so listeners can safely finalize the share snapshot. */
public class DispatchSucceededEvent {
    private final long tenantId;
    private final long workitemId;
    private final long dispatchId;
    private final Long agentId;

    public DispatchSucceededEvent(long tenantId, long workitemId, long dispatchId, Long agentId) {
        this.tenantId = tenantId;
        this.workitemId = workitemId;
        this.dispatchId = dispatchId;
        this.agentId = agentId;
    }

    public long getTenantId() {
        return tenantId;
    }

    public long getWorkitemId() {
        return workitemId;
    }

    public long getDispatchId() {
        return dispatchId;
    }

    public Long getAgentId() {
        return agentId;
    }
}

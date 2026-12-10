package com.aliyun.autowonder.executor.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Write payload for the executor launch config. {@code version} is the optimistic-lock token the caller last read;
 * a mismatch means someone else saved in between and the write is rejected as a conflict.
 *
 * <p>PUT is a full replacement: optional fields absent from this request (model / reasoningEffort / contextWindow / memoryMode)
 * are normalized by the existing startup config rules. When maxConcurrentDispatches is omitted the existing value is kept, for compatibility with older clients.
 *
 * <p>clientKind is only for recovering legacy executors with a missing type (client_kind NULL/blank): it is then required and accepts only
 * QODER_CLI/QODER_CN_CLI, persisted together with the startup config; an executor that already has a type rejects a different value and is never silently rewritten.
 */
@Getter
@Setter
public class UpdateExecutorLaunchConfigRequest {
    private String clientKind;
    private String model;
    private String reasoningEffort;
    private String contextWindow;
    private String memoryMode;
    private Integer maxConcurrentDispatches;
    private String runtimeVersion;
    private String workspaceRoot;
    private String daemonName;
    private Boolean debug;
    private com.aliyun.autowonder.executor.ModelUpgradePolicy modelUpgradePolicy;
    private Integer version;
}

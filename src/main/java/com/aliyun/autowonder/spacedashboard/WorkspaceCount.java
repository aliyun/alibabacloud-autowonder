package com.aliyun.autowonder.spacedashboard;

import lombok.Getter;
import lombok.Setter;

/** Per-workspace count aggregation row; names align with the mapping's resultType. */
@Getter
@Setter
public class WorkspaceCount {
    private long workspaceId;
    private long total;
}

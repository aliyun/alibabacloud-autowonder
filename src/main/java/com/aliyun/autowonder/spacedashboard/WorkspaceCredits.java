package com.aliyun.autowonder.spacedashboard;

import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;

/** Per-workspace credits aggregation row; names align with the mapping's resultType. */
@Getter
@Setter
public class WorkspaceCredits {
    private long workspaceId;
    private BigDecimal credits;
}

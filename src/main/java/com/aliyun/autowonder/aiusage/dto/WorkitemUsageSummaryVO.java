package com.aliyun.autowonder.aiusage.dto;

import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.util.List;

/** Work-item-level credits summary: total plus line items split by agent execution run. */
@Getter
@Setter
public class WorkitemUsageSummaryVO {
    private BigDecimal credits;
    private List<WorkitemUsageRunVO> runs;
}

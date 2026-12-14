package com.aliyun.autowonder.aiusage.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;

/** Credits consumed by one execution run of one agent within a work item. */
@Getter
@Setter
public class WorkitemUsageRunVO {
    private Long agentId;
    private String agentName;
    /** This agent's execution run index within the work item, starting from 1. */
    private Integer runIndex;
    /** Display label, e.g. `DEV run-1`. */
    private String label;
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private String labelKind;
    private BigDecimal credits;
}

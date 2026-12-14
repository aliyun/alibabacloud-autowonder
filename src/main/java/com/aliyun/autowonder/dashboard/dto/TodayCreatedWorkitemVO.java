package com.aliyun.autowonder.dashboard.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Drill-down detail rows for "Work item overview - Created today"; shares the same SQL scope as
 * {@code countTodayCreatedWorkitems} so the modal row count matches the card number.
 */
@Getter
@Setter
public class TodayCreatedWorkitemVO {
    private Long workitemId;
    private String title;
}

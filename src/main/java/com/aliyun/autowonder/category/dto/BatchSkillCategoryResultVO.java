package com.aliyun.autowonder.category.dto;

import lombok.Getter;
import lombok.Setter;

/** Per-item results of a bulk assignment: failures do not abort the batch, and callers can idempotently retry failed items. */
@Getter
@Setter
public class BatchSkillCategoryResultVO {
    private Long skillId;
    private boolean success;
    private String message;
}

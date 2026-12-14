package com.aliyun.autowonder.category.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

@Getter
@Setter
public class BatchSetSkillCategoryRequest {
    private List<Long> skillIds;
    /** null removes category assignments in bulk; an omitted field is an invalid request, validated by the controller. */
    private Long categoryId;
}

package com.aliyun.autowonder.workitem.duplicate;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class DuplicateCheckRequest {
    private String title;
    /** Exclude self in edit scenarios; not sent for create or draft. */
    private Long excludeWorkitemId;
    /** Frontend form session identifier, used to deduplicate requests within the same form. */
    private String formRequestId;
    private Integer page;
    private Integer size;
}

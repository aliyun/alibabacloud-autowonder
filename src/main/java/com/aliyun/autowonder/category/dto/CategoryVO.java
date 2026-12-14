package com.aliyun.autowonder.category.dto;

import lombok.Getter;
import lombok.Setter;
import java.util.Date;

@Getter
@Setter
public class CategoryVO {
    private Long id;
    private Long parentId;
    private String name;
    private String description;
    /** Full path, e.g. "Coding → Frontend → Vue"; for display and comprehension only — references always use the stable category ID. */
    private String path;
    private Integer version;
    private Date gmtCreate;
    private Date gmtModified;
}

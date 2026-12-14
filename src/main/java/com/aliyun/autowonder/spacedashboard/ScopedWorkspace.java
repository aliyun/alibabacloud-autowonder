package com.aliyun.autowonder.spacedashboard;

import lombok.Getter;
import lombok.Setter;

/** One workspace within the statistics scope of the workspace dashboard; names align with the mapping's resultType. */
@Getter
@Setter
public class ScopedWorkspace {
    private long id;
    private String name;
}

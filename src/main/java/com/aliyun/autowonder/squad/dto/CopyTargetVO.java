package com.aliyun.autowonder.squad.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Copy target workspace list item. Exposes only the fields needed for selection, reusing the workspace card's name and description;
 * whether the caller may copy to the target is already filtered in the paginated query and is not repeated here.
 */
@Getter
@Setter
public class CopyTargetVO {

    private Long id;
    private String name;
    private String description;
}

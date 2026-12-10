package com.aliyun.autowonder.agent;

import lombok.Getter;
import lombok.Setter;

/**
 * Valid reference sources for a repository: only the current online version or the current editing version of a non-deleted agent counts as a valid reference.
 */
@Getter
@Setter
public class AgentRepoRefDO {
    public static final String TYPE_ONLINE = "ONLINE";
    public static final String TYPE_EDITING = "EDITING";

    private Long agentId;
    private String agentName;
    private Long agentVersionId;
    private Integer versionNo;
    private String refType;
}

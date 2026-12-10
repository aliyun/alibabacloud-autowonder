package com.aliyun.autowonder.agent.dto;

import lombok.Getter;
import lombok.Setter;

/** Snapshot of the platform agent Chief of Staff's executor configuration/online status, used by the frontend to show a prominent reminder to admins. */
@Getter
@Setter
public class PlatformAgentStatusVO {

    /** The platform agent exists and at least one executor is online. */
    public static final String STATE_OK = "OK";
    /** The platform agent has executors created, but none is online. */
    public static final String STATE_OFFLINE = "OFFLINE";
    /** The platform agent does not exist or has never had an executor configured. */
    public static final String STATE_NOT_CONFIGURED = "NOT_CONFIGURED";

    private String state;
    private Long agentId;
    private Integer executorCount;
    private Integer onlineExecutorCount;
}

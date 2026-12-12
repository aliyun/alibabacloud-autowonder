package com.aliyun.autowonder.integration.wecom;

import lombok.Data;
import java.util.Date;

@Data
public class WeComBinding {
    private Long id;
    private Long tenantId;
    private Long platformConfigId;
    private String groupId;
    private Long agentId;
    private String status;
    private Long routeVersion;
    private Integer version;
    private Long creatorId;
    private Long modifierId;
    private Date lastSuccessAt;
    private String lastError;
}

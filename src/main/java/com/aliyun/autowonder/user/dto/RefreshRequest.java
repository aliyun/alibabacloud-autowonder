package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class RefreshRequest {
    private String refreshToken;
    private Long workspaceId;
    /**
     * Whether this renewal was triggered by a foreground user action. The default (including old clients) is
     * treated as background: only reissue the token, without extending the session.
     */
    private boolean userActivity;
}

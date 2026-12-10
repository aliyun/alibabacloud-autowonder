package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/** One-time ticket request body: the same shape for exchanging a login ticket for a session and claiming a binding ticket. */
@Getter
@Setter
public class SsoTicketRequest {
    private String ticket;
}

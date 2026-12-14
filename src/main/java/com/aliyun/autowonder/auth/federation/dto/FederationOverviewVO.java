package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/**
 * Read-only SSO overview visible to regular users: projects only name, protocol, enabled state, and
 * "whether a secret is configured". Separate from {@link FederationConnectionVO} to avoid leaking
 * admin-surface fields (endpoints, certificates, client IDs, masks).
 */
@Getter
@Setter
public class FederationOverviewVO {
    private List<Idp> idps;
    private List<Connection> connections;

    @Getter
    @Setter
    public static class Idp {
        private Long id;
        private String name;
        private Integer enabled;
    }

    @Getter
    @Setter
    public static class Connection {
        private Long id;
        private Long idpId;
        private String idpName;
        private String name;
        private String protocol;
        private Integer enabled;
        private Boolean clientSecretConfigured;
    }
}

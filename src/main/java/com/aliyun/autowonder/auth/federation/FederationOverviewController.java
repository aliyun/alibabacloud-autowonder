package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.auth.federation.dto.FederationOverviewVO;
import com.aliyun.autowonder.common.result.Result;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Read-only SSO overview for signed-in users: no platform-admin check, returns only a whitelisted projection.
 * Configuration CRUD and secret-related fields still exist only in {@link FederationAdminController}.
 */
@RestController
@RequestMapping("/api/platform/federation")
public class FederationOverviewController {

    private final FederationRegistryService registryService;

    public FederationOverviewController(FederationRegistryService registryService) {
        this.registryService = registryService;
    }

    @GetMapping("/overview")
    public Result<FederationOverviewVO> overview() {
        return Result.ok(registryService.overview());
    }
}

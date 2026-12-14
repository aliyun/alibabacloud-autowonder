package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.access.SystemAdminService;
import com.aliyun.autowonder.auth.federation.dto.CreateConnectionRequest;
import com.aliyun.autowonder.auth.federation.dto.CreateIdpRequest;
import com.aliyun.autowonder.auth.federation.dto.FederationConnectionVO;
import com.aliyun.autowonder.auth.federation.dto.FederationIdpVO;
import com.aliyun.autowonder.auth.federation.dto.PlatformAuthConfigVO;
import com.aliyun.autowonder.auth.federation.dto.UpdateConnectionRequest;
import com.aliyun.autowonder.auth.federation.dto.UpdateIdpRequest;
import com.aliyun.autowonder.auth.federation.dto.UpdatePlatformAuthConfigRequest;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * SSO configuration surface for platform administrators: CRUD for IdP instances and protocol connections.
 * A global platform capability, authorized via {@link SystemAdminService#requireSystemAdmin} just like
 * {@code PlatformAdminController}.
 */
@RestController
@RequestMapping("/api/platform/federation")
public class FederationAdminController {

    private final FederationRegistryService registryService;
    private final PlatformAuthConfigService authConfigService;
    private final SystemAdminService systemAdminService;

    public FederationAdminController(FederationRegistryService registryService,
                                     PlatformAuthConfigService authConfigService,
                                     SystemAdminService systemAdminService) {
        this.registryService = registryService;
        this.authConfigService = authConfigService;
        this.systemAdminService = systemAdminService;
    }

    @GetMapping("/auth-config")
    public Result<PlatformAuthConfigVO> authConfig() {
        requireAdmin("view platform auth configuration");
        return Result.ok(authConfigService.current());
    }

    @PutMapping("/auth-config")
    public Result<PlatformAuthConfigVO> updateAuthConfig(
            @RequestBody(required = false) UpdatePlatformAuthConfigRequest request) {
        requireAdmin("update platform auth configuration");
        return Result.ok(authConfigService.update(request));
    }

    @GetMapping("/idps")
    public Result<List<FederationIdpVO>> listIdps() {
        requireAdmin("view SSO identity providers");
        return Result.ok(registryService.listIdps());
    }

    @PostMapping("/idps")
    public Result<FederationIdpVO> createIdp(@RequestBody(required = false) CreateIdpRequest request) {
        return Result.ok(registryService.createIdp(request, requireAdmin("create SSO identity provider")));
    }

    @PutMapping("/idps/{id}")
    public Result<FederationIdpVO> updateIdp(@PathVariable("id") Long id,
                                             @RequestBody(required = false) UpdateIdpRequest request) {
        requireAdmin("update SSO identity provider");
        return Result.ok(registryService.updateIdp(id, request));
    }

    @DeleteMapping("/idps/{id}")
    public Result<Void> deleteIdp(@PathVariable("id") Long id) {
        requireAdmin("delete SSO identity provider");
        registryService.deleteIdp(id);
        return Result.ok(null);
    }

    @GetMapping("/connections")
    public Result<List<FederationConnectionVO>> listConnections() {
        requireAdmin("view SSO sign-in methods");
        return Result.ok(registryService.listConnections());
    }

    @PostMapping("/connections")
    public Result<FederationConnectionVO> createConnection(
            @RequestBody(required = false) CreateConnectionRequest request) {
        requireAdmin("create SSO sign-in method");
        return Result.ok(registryService.createConnection(request));
    }

    @PutMapping("/connections/{id}")
    public Result<FederationConnectionVO> updateConnection(
            @PathVariable("id") Long id,
            @RequestBody(required = false) UpdateConnectionRequest request) {
        requireAdmin("update SSO sign-in method");
        return Result.ok(registryService.updateConnection(id, request));
    }

    @DeleteMapping("/connections/{id}")
    public Result<Void> deleteConnection(@PathVariable("id") Long id) {
        requireAdmin("delete SSO sign-in method");
        registryService.deleteConnection(id);
        return Result.ok(null);
    }

    private Long requireAdmin(String action) {
        Long operatorId = AutoWonderContext.get().getUserId();
        systemAdminService.requireSystemAdmin(operatorId, action, "access.admin.federation_denied");
        return operatorId;
    }
}

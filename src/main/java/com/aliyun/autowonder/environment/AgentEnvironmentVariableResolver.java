package com.aliyun.autowonder.environment;

import com.aliyun.autowonder.agent.AgentEnvironmentVariableRefDao;
import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.security.crypto.SecretCrypto;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;

/** Resolves a complete, short-lived environment snapshot for one frozen agent version. */
@Service
public class AgentEnvironmentVariableResolver {
    private static final Pattern NAME_PATTERN = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");

    private final AgentEnvironmentVariableRefDao refDao;
    private final SecretCrypto secretCrypto;
    private final PlatformBrandingService branding;
    private final boolean platformProxyBypassEnabled;

    public AgentEnvironmentVariableResolver(AgentEnvironmentVariableRefDao refDao,
            SecretCrypto secretCrypto,
            PlatformBrandingService branding,
            @Value("${autowonder.executor.platform-proxy-bypass-enabled:true}") boolean platformProxyBypassEnabled) {
        this.refDao = refDao;
        this.secretCrypto = secretCrypto;
        this.branding = branding;
        this.platformProxyBypassEnabled = platformProxyBypassEnabled;
    }

    public Map<String, String> resolve(long tenantId, long agentVersionId) {
        List<AgentEnvironmentVariableSnapshotRow> rows =
                refDao.listResolutionSnapshot(tenantId, agentVersionId);
        if (rows == null || rows.isEmpty()) {
            return Collections.unmodifiableMap(withPlatformProxyBypass(new LinkedHashMap<>()));
        }

        Map<String, AgentEnvironmentVariableSnapshotRow> variables = new TreeMap<>();
        Set<String> normalizedNames = new HashSet<>();
        for (AgentEnvironmentVariableSnapshotRow row : rows) {
            if (row == null || !Long.valueOf(tenantId).equals(row.getRefTenantId())
                    || !Long.valueOf(agentVersionId).equals(row.getAgentVersionId())
                    || row.getVariableId() == null
                    || !row.getVariableId().equals(row.getEnvironmentVariableId())
                    || !Long.valueOf(tenantId).equals(row.getVariableTenantId())) {
                throw invalidReference();
            }
            validateName(row.getName());
            if (!normalizedNames.add(row.getName().toUpperCase(Locale.ROOT))) {
                throw new EnvironmentSnapshotResolutionException(
                        "Agent environment variable names must be unique");
            }
            variables.put(row.getName(), row);
        }

        Map<String, String> snapshot = new LinkedHashMap<>();
        for (AgentEnvironmentVariableSnapshotRow variable : variables.values()) {
            try {
                String value = secretCrypto.decrypt(variable.getCredentialRef());
                if (value == null) {
                    throw new EnvironmentSnapshotResolutionException(
                            "Agent environment variable decryption failed");
                }
                snapshot.put(variable.getName(), value);
            } catch (RuntimeException e) {
                throw new EnvironmentSnapshotResolutionException(
                        "Agent environment variable decryption failed");
            }
        }
        return Collections.unmodifiableMap(withPlatformProxyBypass(snapshot));
    }

    // Plain-HTTP platform MCP is rejected by the runtime token proxy; the SDK bypass prefers lowercase no_proxy.
    private Map<String, String> withPlatformProxyBypass(Map<String, String> snapshot) {
        if (!platformProxyBypassEnabled) {
            return snapshot;
        }
        String host;
        try {
            URI base = URI.create(branding.effectivePublicBaseUrl().trim());
            if (!"http".equalsIgnoreCase(base.getScheme())) {
                return snapshot;
            }
            host = base.getHost();
        } catch (RuntimeException e) {
            return snapshot;
        }
        if (host == null || host.isBlank()) {
            return snapshot;
        }
        String existing = snapshot.get("no_proxy");
        if (existing == null) {
            existing = snapshot.get("NO_PROXY");
        }
        String bypass = mergeBypassEntries(existing, host);
        Map<String, String> merged = new LinkedHashMap<>(snapshot);
        merged.put("no_proxy", bypass);
        merged.put("NO_PROXY", bypass);
        return merged;
    }

    private static String mergeBypassEntries(String existing, String host) {
        Set<String> entries = new LinkedHashSet<>();
        if (existing != null) {
            for (String part : existing.split(",")) {
                String trimmed = part.trim();
                if (!trimmed.isEmpty()) {
                    entries.add(trimmed);
                }
            }
        }
        for (String required : List.of(host, "localhost", "127.0.0.1", "::1")) {
            if (entries.stream().noneMatch(entry -> entry.equalsIgnoreCase(required))) {
                entries.add(required);
            }
        }
        return String.join(",", entries);
    }

    private void validateName(String name) {
        if (name == null || name.length() > 128 || !NAME_PATTERN.matcher(name).matches()) {
            throw new EnvironmentSnapshotResolutionException(
                    "Agent environment variable name is invalid");
        }
        if (EnvironmentVariableNamePolicy.isReserved(name)) {
            throw new EnvironmentSnapshotResolutionException(
                    "Agent environment variable name is reserved");
        }
    }

    private EnvironmentSnapshotResolutionException invalidReference() {
        return new EnvironmentSnapshotResolutionException(
                "Agent environment variable reference is unavailable");
    }
}

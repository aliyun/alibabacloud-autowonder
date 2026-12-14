package com.aliyun.autowonder.artifact;

import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.storage.StoredObject;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Read-only external sharing of work item artifacts: SDLC/Agents (dispatch credentials) or workspace
 * members decide via the MCP expose tool which artifacts are publicly visible (conclusion files only;
 * the Agent self-checks and redacts sensitive content). External readers (e.g. users commenting on Aone
 * work items) get login-free read-only access with a workitem-level share token, generated when an
 * artifact is first exposed and valid long-term.
 *
 * Dispatch semantics: when resolving by name with a dispatchId (dispatch credentials are forced to their
 * own dispatch), resolution stays within that dispatch; MCP requests for the current dispatch are
 * persisted and awaited by ArtifactShareRequestService, never falling back to a same-named artifact
 * from an earlier dispatch.
 *
 * Snapshot semantics: on first exposure the content is frozen into a separate share key
 * (external_share_ref); later re-uploads of the same name in the same dispatch only overwrite the live
 * oss_ref and the artifact row, never the snapshot, so shared links always show the content from first
 * exposure.
 */
@Service
public class ExternalArtifactShareService {

    static final String TOKEN_PREFIX = "awshare_";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final ArtifactDao artifactDao;
    private final WorkitemDao workitemDao;
    private final ObjectStorage storage;
    private final PlatformBrandingService brandingService;

    public ExternalArtifactShareService(ArtifactDao artifactDao, WorkitemDao workitemDao,
                                        ObjectStorage storage, PlatformBrandingService brandingService) {
        this.artifactDao = artifactDao;
        this.workitemDao = workitemDao;
        this.storage = storage;
        this.brandingService = brandingService;
    }

    public Map<String, Object> expose(long workspaceId, long workitemId, Long dispatchId,
                                      Long artifactId, String name) {
        return expose(workspaceId, workitemId, dispatchId, artifactId, name, null);
    }

    /** expectedSha256 pins the exact reviewed bytes, including an existing frozen snapshot. */
    public Map<String, Object> expose(long workspaceId, long workitemId, Long dispatchId,
                                      Long artifactId, String name, String expectedSha256) {
        if (artifactId == null && (name == null || name.isBlank())) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID,
                    "artifact.share.selector_required", null,
                    "Provide at least one of artifactId or name");
        }
        if (dispatchId != null && dispatchId <= 0) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID,
                    "artifact.share.dispatch_id_invalid", null,
                    "dispatchId must be a positive integer");
        }
        WorkitemDO workitem = workitemDao.findById(workitemId);
        if (workitem == null || !Long.valueOf(workspaceId).equals(workitem.getTenantId())) {
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        }
        ArtifactDO artifact;
        if (artifactId != null) {
            artifact = artifactDao.findWorkitemByTenantAndId(workspaceId, artifactId);
        } else if (dispatchId != null) {
            artifact = findByLogicalNameInDispatch(workspaceId, dispatchId, name);
        } else {
            artifact = findByLogicalName(workspaceId, workitemId, name);
        }
        if (artifact == null || !Long.valueOf(workitemId).equals(artifact.getWorkitemId())
                || (dispatchId != null && !dispatchId.equals(artifact.getDispatchId()))
                || (artifact.getSourceType() != null && !"WORKITEM".equals(artifact.getSourceType()))) {
            if (dispatchId != null) {
                throw BizException.keyed(ErrorCode.ARTIFACT_NOT_FOUND,
                        "artifact.share.dispatch_artifact_missing", null,
                        "The artifact was not found in this dispatch. It may not have been uploaded yet; do not fall back to an earlier dispatch");
            }
            throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND);
        }
        String token = ensureWorkitemShareToken(workitem);
        snapshotOnFirstExpose(artifact, expectedSha256);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", "SHARED");
        result.put("artifactId", artifact.getId());
        result.put("name", logicalName(artifact.getName()));
        result.put("type", artifact.getType());
        result.put("artifactUrl", artifactUrl(token, artifact.getId()));
        result.put("directoryUrl", directoryUrl(token));
        return result;
    }

    /** Latest version at the work item level (manual exposure of existing artifacts). */
    private ArtifactDO findByLogicalName(long workspaceId, long workitemId, String name) {
        String wanted = logicalName(name.trim());
        for (ArtifactDO candidate : artifactDao.listByWorkitem(workspaceId, workitemId)) {
            if (wanted.equals(logicalName(candidate.getName()))) {
                return candidate;
            }
        }
        return null;
    }

    /** Resolves only within the given dispatch; listByDispatch orders by id descending, and the unique key guarantees at most one row per name. */
    private ArtifactDO findByLogicalNameInDispatch(long workspaceId, long dispatchId, String name) {
        String wanted = logicalName(name.trim());
        for (ArtifactDO candidate : artifactDao.listByDispatch(workspaceId, dispatchId)) {
            if (wanted.equals(logicalName(candidate.getName()))) {
                return candidate;
            }
        }
        return null;
    }

    /**
     * Snapshot freezing (CAS): first read the live content and write it to a "candidate" key (with a
     * random suffix so concurrent writers never overwrite each other), then markExternalExposed
     * atomically selects the reference via its external_share_ref IS NULL condition — losers' candidate
     * objects become unreferenced orphans (unreachable, cleanable by bucket lifecycle rules) without
     * affecting the effective snapshot.
     * Note: candidate keys must not use deterministic names; otherwise, if the live object is updated
     * within the concurrency window, a later finisher would still overwrite the snapshot content chosen
     * by the earlier winner.
     * ponytail: full in-memory byte copy, capped at 50MB (the daemon's single-file upload limit);
     * switch to streaming for larger artifacts.
     */
    private void snapshotOnFirstExpose(ArtifactDO artifact, String expectedSha256) {
        ArtifactDO exposed = artifactDao.findExternalExposed(artifact.getTenantId(), artifact.getWorkitemId(),
                artifact.getId());
        if (exposed != null) {
            if (expectedSha256 != null) verifyDigest(loadContent(exposed), expectedSha256);
            return;
        }
        byte[] content = storage.get(artifact.getOssRef());
        if (content == null) {
            throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND);
        }
        if (expectedSha256 != null) verifyDigest(content, expectedSha256);
        String bucket = bucketOf(artifact.getOssRef());
        String candidateKey = "t/" + artifact.getTenantId() + "/share/" + artifact.getWorkitemId()
                + "/" + artifact.getId() + "/" + candidateSuffix(logicalName(artifact.getName()));
        StoredObject stored = storage.put(bucket, candidateKey, content);
        int updated = artifactDao.markExternalExposed(artifact.getTenantId(), artifact.getWorkitemId(),
                artifact.getId(), stored.getOssRef());
        if (updated == 0 && expectedSha256 != null) {
            ArtifactDO winner = artifactDao.findExternalExposed(artifact.getTenantId(), artifact.getWorkitemId(),
                    artifact.getId());
            if (winner == null) throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND);
            verifyDigest(loadContent(winner), expectedSha256);
        }
    }

    static void verifyDigest(byte[] content, String expectedSha256) {
        try {
            String actual = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
            if (!actual.equals(expectedSha256)) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID,
                        "artifact.share.digest_mismatch", null,
                        "The shared content SHA-256 does not match. This version has not been published");
            }
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Candidate snapshot file names include a random segment to prevent concurrent overwrites. */
    private static String candidateSuffix(String logicalName) {
        byte[] bytes = new byte[12];
        RANDOM.nextBytes(bytes);
        String random = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        int dot = logicalName.lastIndexOf('.');
        if (dot <= 0) {
            return logicalName + "." + random;
        }
        return logicalName.substring(0, dot) + "." + random + logicalName.substring(dot);
    }

    public WorkitemDO findWorkitemByShareToken(String token) {
        return workitemDao.findByExternalShareToken(token);
    }

    public List<ArtifactDO> listExposed(long tenantId, long workitemId) {
        return artifactDao.listExternalExposed(tenantId, workitemId);
    }

    public ArtifactDO findExposedArtifact(long tenantId, long workitemId, long artifactId) {
        return artifactDao.findExternalExposed(tenantId, workitemId, artifactId);
    }

    /** Read-only external snapshot content; later changes to the live oss_ref do not affect what is returned here. */
    public byte[] loadContent(ArtifactDO artifact) {
        String snapshotRef = artifact.getExternalShareRef();
        if (snapshotRef == null) {
            throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND);
        }
        byte[] bytes = storage.get(snapshotRef);
        if (bytes == null) {
            throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND);
        }
        return bytes;
    }

    public String directoryUrl(String token) {
        return baseUrl() + "/api/share/workitems/" + token;
    }

    public String artifactUrl(String token, long artifactId) {
        return directoryUrl(token) + "/artifacts/" + artifactId;
    }

    String requestUrl(WorkitemDO workitem, long requestId) {
        return directoryUrl(ensureWorkitemShareToken(workitem)) + "/requests/" + requestId;
    }

    private String ensureWorkitemShareToken(WorkitemDO workitem) {
        if (workitem.getExternalShareToken() != null) {
            return workitem.getExternalShareToken();
        }
        String token = newToken();
        if (workitemDao.updateExternalShareTokenIfAbsent(workitem.getId(), workitem.getTenantId(), token) == 1) {
            return token;
        }
        // Lost the concurrent first-write race: read back the winner's token so each work item keeps a single stable token
        WorkitemDO fresh = workitemDao.findById(workitem.getId());
        if (fresh == null || fresh.getExternalShareToken() == null) {
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        }
        return fresh.getExternalShareToken();
    }

    static String newToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return TOKEN_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String baseUrl() {
        String base = brandingService.effectivePublicBaseUrl();
        return base != null && base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }

    private static String bucketOf(String ossRef) {
        int slash = ossRef.indexOf('/');
        if (slash <= 0) {
            throw new BizException(ErrorCode.ARTIFACT_NOT_FOUND, "bad ossRef");
        }
        return ossRef.substring(0, slash);
    }

    static String logicalName(String name) {
        if (name == null) {
            return "";
        }
        if (name.startsWith("artifacts/output/")) {
            return name.substring("artifacts/output/".length());
        }
        if (name.startsWith("output/")) {
            return name.substring("output/".length());
        }
        return name;
    }
}

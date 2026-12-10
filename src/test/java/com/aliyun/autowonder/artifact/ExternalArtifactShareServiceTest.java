package com.aliyun.autowonder.artifact;

import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.storage.StoredObject;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class ExternalArtifactShareServiceTest {

    private static final long WORKSPACE_ID = 100L;
    private static final long WORKITEM_ID = 16904L;
    private static final long DISPATCH_ID = 10522L;

    private ArtifactDao artifactDao;
    private WorkitemDao workitemDao;
    private ObjectStorage storage;
    private ExternalArtifactShareService service;

    @BeforeEach
    void setUp() {
        artifactDao = mock(ArtifactDao.class);
        workitemDao = mock(WorkitemDao.class);
        storage = mock(ObjectStorage.class);
        PlatformBrandingService branding = mock(PlatformBrandingService.class);
        when(branding.effectivePublicBaseUrl()).thenReturn("https://auto-wonder.example.com/");
        service = new ExternalArtifactShareService(artifactDao, workitemDao, storage, branding);
    }

    @Test
    void reserveRequestUrlUsesWorkitemTokenWithoutExposingAnyArtifact() {
        when(workitemDao.updateExternalShareTokenIfAbsent(eq(WORKITEM_ID), eq(WORKSPACE_ID), anyString()))
                .thenReturn(1);
        String url = service.requestUrl(workitem(null), 41L);
        assertTrue(url.startsWith("https://auto-wonder.example.com/api/share/workitems/awshare_"));
        assertTrue(url.endsWith("/requests/41"));
        verifyNoInteractions(artifactDao, storage);
    }

    private WorkitemDO workitem(String shareToken) {
        WorkitemDO w = new WorkitemDO();
        w.setId(WORKITEM_ID);
        w.setTenantId(WORKSPACE_ID);
        w.setTitle("[Kering] Want Flink manage members to support TF");
        w.setExternalShareToken(shareToken);
        return w;
    }

    private ArtifactDO artifact(long id, String name) {
        ArtifactDO a = new ArtifactDO();
        a.setId(id);
        a.setTenantId(WORKSPACE_ID);
        a.setWorkitemId(WORKITEM_ID);
        a.setDispatchId(DISPATCH_ID);
        a.setName(name);
        a.setType("DELIVERABLE");
        a.setOssRef("test-bucket/t/100/workitem/16904/dispatch/10522/x-" + id);
        a.setSize(12L);
        return a;
    }

    private void stubSnapshotRoundtrip(ArtifactDO a) {
        when(storage.get(a.getOssRef())).thenReturn("content".getBytes());
        when(storage.put(eq("test-bucket"), anyString(), any(byte[].class)))
                .thenAnswer(inv -> new StoredObject(
                        inv.getArgument(0) + "/" + inv.getArgument(1), "md5", 7L));
    }

    @Test
    void exposeByArtifactIdMintsTokenOnceSnapshotsAndMarksExposed() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem(null));
        when(workitemDao.updateExternalShareTokenIfAbsent(eq(WORKITEM_ID), eq(WORKSPACE_ID), anyString()))
                .thenReturn(1);
        ArtifactDO artifact = artifact(301L, "artifacts/output/deliverables/closure-report.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 301L)).thenReturn(artifact);
        stubSnapshotRoundtrip(artifact);

        Map<String, Object> result = service.expose(WORKSPACE_ID, WORKITEM_ID, null, 301L, null);

        assertEquals(301L, result.get("artifactId"));
        assertEquals("deliverables/closure-report.md", result.get("name"));
        String artifactUrl = (String) result.get("artifactUrl");
        String directoryUrl = (String) result.get("directoryUrl");
        assertTrue(artifactUrl.startsWith("https://auto-wonder.example.com/api/share/workitems/awshare_"));
        assertTrue(artifactUrl.endsWith("/artifacts/301"));
        assertEquals(directoryUrl + "/artifacts/301", artifactUrl);
        // The snapshot lands on a candidate key with a random segment (independent of the live oss_ref; concurrent candidates never overwrite each other)
        ArgumentCaptor<String> keyCaptor = ArgumentCaptor.forClass(String.class);
        verify(storage).put(eq("test-bucket"), keyCaptor.capture(), eq("content".getBytes()));
        assertTrue(keyCaptor.getValue().matches(
                "t/100/share/16904/301/deliverables/closure-report\\.[A-Za-z0-9_-]{16}\\.md"),
                "candidate key must carry a random segment: " + keyCaptor.getValue());
        // The reference persisted by the CAS is exactly the candidate object just written
        verify(artifactDao).markExternalExposed(WORKSPACE_ID, WORKITEM_ID, 301L,
                "test-bucket/" + keyCaptor.getValue());
    }

    @Test
    void concurrentFirstExposeLoserCannotOverrideWinnersSnapshot() {
        // Reproduce the review scenario: two requests pass the "not exposed" check simultaneously,
        // and the live object is updated from v1 to v2 in between.
        // The race loser (writes OSS later, fails the DB CAS) must never overwrite the winner's (v1) snapshot content.
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO artifact = artifact(308L, "deliverables/closure-report.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 308L)).thenReturn(artifact);
        when(artifactDao.findExternalExposed(WORKSPACE_ID, WORKITEM_ID, 308L)).thenReturn(null);
        when(storage.get(artifact.getOssRef())).thenReturn("v2".getBytes());
        List<String> candidateKeys = new java.util.ArrayList<>();
        when(storage.put(eq("test-bucket"), anyString(), any(byte[].class)))
                .thenAnswer(inv -> {
                    candidateKeys.add(inv.getArgument(1));
                    return new StoredObject("test-bucket/" + inv.getArgument(1), "md5", 2L);
                });
        // CAS: first call wins (writes the reference), second call loses (0 rows)
        when(artifactDao.markExternalExposed(eq(WORKSPACE_ID), eq(WORKITEM_ID), eq(308L), anyString()))
                .thenReturn(1, 0);

        service.expose(WORKSPACE_ID, WORKITEM_ID, null, 308L, null);
        service.expose(WORKSPACE_ID, WORKITEM_ID, null, 308L, null);

        assertEquals(2, candidateKeys.size());
        assertNotEquals(candidateKeys.get(0), candidateKeys.get(1),
                "concurrent candidates must write distinct keys");
    }

    @Test
    void reExposeKeepsExistingSnapshotWithoutCopy() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO alreadyExposed = artifact(302L, "x.md");
        alreadyExposed.setExternalShareRef("test-bucket/t/100/share/16904/302/x.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 302L)).thenReturn(alreadyExposed);
        when(artifactDao.findExternalExposed(WORKSPACE_ID, WORKITEM_ID, 302L)).thenReturn(alreadyExposed);

        Map<String, Object> result = service.expose(WORKSPACE_ID, WORKITEM_ID, null, 302L, null);

        assertEquals("https://auto-wonder.example.com/api/share/workitems/awshare_existing/artifacts/302",
                result.get("artifactUrl"));
        verify(workitemDao, never()).updateExternalShareTokenIfAbsent(anyLong(), anyLong(), anyString());
        verifyNoInteractions(storage);
        verify(artifactDao, never()).markExternalExposed(anyLong(), anyLong(), anyLong(), anyString());
    }

    @Test
    void exposeByNameWithoutDispatchResolvesLatestAcrossWorkitem() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO current = artifact(305L, "deliverables/closure-report.md");
        when(artifactDao.listByWorkitem(WORKSPACE_ID, WORKITEM_ID)).thenReturn(List.of(
                current,
                artifact(300L, "artifacts/output/deliverables/closure-report.md")));
        stubSnapshotRoundtrip(current);

        Map<String, Object> result = service.expose(WORKSPACE_ID, WORKITEM_ID, null, null,
                "deliverables/closure-report.md");

        assertEquals(305L, result.get("artifactId"));
        verify(artifactDao).markExternalExposed(eq(WORKSPACE_ID), eq(WORKITEM_ID), eq(305L),
                argThat(ref -> ref != null && ref.startsWith("test-bucket/t/100/share/16904/305/")));
    }

    @Test
    void exposeByNameWithinDispatchNeverFallsBackToEarlierRounds() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        // A same-named artifact from the previous round exists in the workitem-level list, but this dispatch has not uploaded yet: must fail instead of silently sharing the old report
        when(artifactDao.listByDispatch(WORKSPACE_ID, DISPATCH_ID)).thenReturn(List.of());
        when(artifactDao.listByWorkitem(WORKSPACE_ID, WORKITEM_ID))
                .thenReturn(List.of(artifact(300L, "deliverables/closure-report.md")));

        BizException ex = assertThrows(BizException.class, () -> service.expose(WORKSPACE_ID, WORKITEM_ID,
                DISPATCH_ID, null, "deliverables/closure-report.md"));

        assertEquals(ErrorCode.ARTIFACT_NOT_FOUND.getCode(), ex.getCode());
        assertNotNull(ex.getMessage());
        verify(artifactDao, never()).listByWorkitem(anyLong(), anyLong());
        verifyNoInteractions(storage);
        verify(artifactDao, never()).markExternalExposed(anyLong(), anyLong(), anyLong(), anyString());
    }

    @Test
    void exposeByNameWithinDispatchResolvesOnlyThatRound() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO thisRound = artifact(306L, "deliverables/closure-report.md");
        when(artifactDao.listByDispatch(WORKSPACE_ID, DISPATCH_ID)).thenReturn(List.of(thisRound));
        // The workitem-level list contains a same-named artifact with a newer id (another dispatch); it must not match once scoped to the dispatch
        when(artifactDao.listByWorkitem(WORKSPACE_ID, WORKITEM_ID)).thenReturn(List.of(
                artifact(307L, "deliverables/closure-report.md"), thisRound));
        stubSnapshotRoundtrip(thisRound);

        Map<String, Object> result = service.expose(WORKSPACE_ID, WORKITEM_ID, DISPATCH_ID, null,
                "deliverables/closure-report.md");

        assertEquals(306L, result.get("artifactId"));
        verify(artifactDao, never()).listByWorkitem(anyLong(), anyLong());
    }

    @Test
    void snapshotFailsWhenLiveObjectMissing() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO artifact = artifact(303L, "y.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 303L)).thenReturn(artifact);
        when(storage.get(artifact.getOssRef())).thenReturn(null);

        BizException ex = assertThrows(BizException.class,
                () -> service.expose(WORKSPACE_ID, WORKITEM_ID, null, 303L, null));
        assertEquals(ErrorCode.ARTIFACT_NOT_FOUND.getCode(), ex.getCode());
        verify(artifactDao, never()).markExternalExposed(anyLong(), anyLong(), anyLong(), anyString());
    }

    @Test
    void concurrentTokenWriteLoserReReadsWinnerToken() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem(null), workitem("awshare_winner"));
        when(workitemDao.updateExternalShareTokenIfAbsent(eq(WORKITEM_ID), eq(WORKSPACE_ID), anyString()))
                .thenReturn(0);
        ArtifactDO artifact = artifact(304L, "y.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 304L)).thenReturn(artifact);
        stubSnapshotRoundtrip(artifact);

        Map<String, Object> result = service.expose(WORKSPACE_ID, WORKITEM_ID, null, 304L, null);

        assertTrue(result.get("artifactUrl").toString().contains("awshare_winner"));
    }

    @Test
    void rejectsWrongWorkspaceUnknownArtifactAndMissingSelector() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        BizException wrongWorkspace = assertThrows(BizException.class,
                () -> service.expose(999L, WORKITEM_ID, null, 301L, null));
        assertEquals(ErrorCode.WORKITEM_NOT_FOUND.getCode(), wrongWorkspace.getCode());

        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 404L)).thenReturn(null);
        BizException missingArtifact = assertThrows(BizException.class,
                () -> service.expose(WORKSPACE_ID, WORKITEM_ID, null, 404L, null));
        assertEquals(ErrorCode.ARTIFACT_NOT_FOUND.getCode(), missingArtifact.getCode());

        BizException missingSelector = assertThrows(BizException.class,
                () -> service.expose(WORKSPACE_ID, WORKITEM_ID, null, null, " "));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), missingSelector.getCode());

        BizException badDispatchId = assertThrows(BizException.class,
                () -> service.expose(WORKSPACE_ID, WORKITEM_ID, 0L, null, "x.md"));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), badDispatchId.getCode());
    }

    @Test
    void loadContentServesSnapshotRefNeverLiveRef() {
        ArtifactDO artifact = artifact(301L, "a.md");
        artifact.setExternalShareRef("test-bucket/t/100/share/16904/301/a.md");
        when(storage.get(artifact.getExternalShareRef())).thenReturn("# frozen".getBytes());

        assertEquals("# frozen", new String(service.loadContent(artifact)));
        verify(storage, never()).get(artifact.getOssRef());
    }

    @Test
    void loadContentFailsWithoutSnapshotOrWhenObjectMissing() {
        BizException noSnapshot = assertThrows(BizException.class,
                () -> service.loadContent(artifact(1L, "a.md")));
        assertEquals(ErrorCode.ARTIFACT_NOT_FOUND.getCode(), noSnapshot.getCode());

        ArtifactDO artifact = artifact(2L, "b.md");
        artifact.setExternalShareRef("test-bucket/share/b.md");
        when(storage.get("test-bucket/share/b.md")).thenReturn(null);
        BizException missing = assertThrows(BizException.class, () -> service.loadContent(artifact));
        assertEquals(ErrorCode.ARTIFACT_NOT_FOUND.getCode(), missing.getCode());
    }

    @Test
    void newTokenIsPrefixedAndUnguessableShaped() {
        String token = ExternalArtifactShareService.newToken();
        assertTrue(token.startsWith(ExternalArtifactShareService.TOKEN_PREFIX));
        assertEquals(43, token.substring(ExternalArtifactShareService.TOKEN_PREFIX.length()).length());
        assertNotEquals(token, ExternalArtifactShareService.newToken());
    }
    @Test
    void pinnedDigestRejectsRewrittenBytesBeforeExposure() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO artifact = artifact(309L, "report.md");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 309L)).thenReturn(artifact);
        when(storage.get(artifact.getOssRef())).thenReturn("rewritten secret".getBytes());
        assertThrows(BizException.class, () -> service.expose(WORKSPACE_ID, WORKITEM_ID, DISPATCH_ID,
                309L, null, "a".repeat(64)));
        verify(storage, never()).put(anyString(), anyString(), any(byte[].class));
        verify(artifactDao, never()).markExternalExposed(anyLong(), anyLong(), anyLong(), anyString());
    }

    @Test
    void pinnedDigestVerifiesFrozenSnapshotEvenAfterLiveOverwrite() throws Exception {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO artifact = artifact(310L, "report.md");
        artifact.setExternalShareRef("bucket/frozen");
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 310L)).thenReturn(artifact);
        when(artifactDao.findExternalExposed(WORKSPACE_ID, WORKITEM_ID, 310L)).thenReturn(artifact);
        when(storage.get("bucket/frozen")).thenReturn("vetted".getBytes());
        String digest = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest("vetted".getBytes()));
        assertEquals("SHARED", service.expose(WORKSPACE_ID, WORKITEM_ID, DISPATCH_ID, 310L, null, digest).get("status"));
        assertThrows(BizException.class, () -> service.expose(WORKSPACE_ID, WORKITEM_ID, DISPATCH_ID,
                310L, null, "a".repeat(64)));
        verify(storage, never()).get(artifact.getOssRef());
    }

    @Test
    void artifactIdCannotBypassDispatchScope() {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("awshare_existing"));
        ArtifactDO artifact = artifact(311L, "report.md");
        artifact.setDispatchId(DISPATCH_ID - 1);
        when(artifactDao.findWorkitemByTenantAndId(WORKSPACE_ID, 311L)).thenReturn(artifact);
        assertThrows(BizException.class, () -> service.expose(WORKSPACE_ID, WORKITEM_ID, DISPATCH_ID, 311L, null));
        verifyNoInteractions(storage);
    }


    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"zh-CN,selector",
            "en-US,selector",
            "zh-CN,dispatch",
            "en-US,dispatch",
            "zh-CN,missing",
            "en-US,missing",
            "zh-CN,digest",
            "en-US,digest"})
    void exposureValidationPreservesSnapshotAndRawDiagnostics(String language,String problem) {
        when(workitemDao.findById(WORKITEM_ID)).thenReturn(workitem("raw-token"));
        // Production diagnostics are now English; both locales render the same English message,
        // and the raw exception diagnostic must equal it exactly.
        String diagnostic=switch(problem) {
            case "selector" -> "Provide at least one of artifactId or name";
            case "dispatch" -> "dispatchId must be a positive integer";
            case "missing" -> "The artifact was not found in this dispatch. It may not have been uploaded yet; do not fall back to an earlier dispatch";
            default -> "The shared content SHA-256 does not match. This version has not been published";
        };
        String english=switch(problem) {
            case "selector" -> "Provide at least one of artifactId or name";
            case "dispatch" -> "dispatchId must be a positive integer";
            case "missing" -> "The artifact was not found in this dispatch. It may not have been uploaded yet; do not fall back to an earlier dispatch";
            default -> "The shared content SHA-256 does not match. This version has not been published";
        };
        var error=assertThrows(BizException.class,()-> { if(problem.equals("digest")) ExternalArtifactShareService.verifyDigest(new byte[]{1},"a".repeat(64));else service.expose(WORKSPACE_ID,WORKITEM_ID,problem.equals("dispatch") ? 0L : DISPATCH_ID,null,problem.equals("selector") ? null : "report.md"); });
        assertEquals(problem.equals("missing") ? ErrorCode.ARTIFACT_NOT_FOUND.getCode() : ErrorCode.PARAM_INVALID.getCode(),error.getCode());assertEquals(diagnostic,error.getMessage());assertNull(error.getCause());
        verifyNoInteractions(storage);verify(artifactDao,never()).markExternalExposed(anyLong(),anyLong(),anyLong(),anyString());
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.forLanguageTag(language));
        try { assertEquals(language.equals("en-US") ? english : diagnostic,com.aliyun.autowonder.common.result.Result.fail(error).getMessage()); }
        finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
    }

}

package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.artifact.DaemonUploadAuthenticator;
import com.aliyun.autowonder.artifact.DaemonUploadAuthenticator.DetailedAuthResult;
import com.aliyun.autowonder.artifact.DaemonUploadAuthenticator.DetailedAuthStatus;
import com.aliyun.autowonder.dispatch.DispatchDO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.time.Instant;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DebugLogUploadControllerTest {

    private DaemonUploadAuthenticator authenticator;
    private DebugLogService debugLogService;
    private DebugLogUploadController controller;

    @BeforeEach
    void setUp() {
        authenticator = mock(DaemonUploadAuthenticator.class);
        debugLogService = mock(DebugLogService.class);
        controller = new DebugLogUploadController(authenticator, debugLogService);
    }

    private DispatchDO enabledDispatch(String status) {
        DispatchDO d = new DispatchDO();
        d.setId(900L);
        d.setTenantId(100L);
        d.setStatus(status);
        d.setDebugLogEnabled(true);
        return d;
    }

    private DebugLogUploadRequest request(String dispatchStatus) {
        DebugLogUploadRequest req = new DebugLogUploadRequest();
        req.setSizeBytes(123L);
        req.setSha256("a".repeat(64));
        req.setTruncated(false);
        req.setDispatchStatus(dispatchStatus);
        return req;
    }

    private void stubAuth(DetailedAuthStatus status, DispatchDO dispatch) {
        when(authenticator.authenticateDetailed(900L, "tok"))
                .thenReturn(new DetailedAuthResult(status, dispatch));
    }

    @Test
    void missingDispatchReturns404() {
        stubAuth(DetailedAuthStatus.DISPATCH_NOT_FOUND, null);

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(404, resp.getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void badTokenReturns403() {
        stubAuth(DetailedAuthStatus.TOKEN_INVALID, enabledDispatch("SUCCEEDED"));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(403, resp.getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void nonTerminalDispatchReturns409() {
        // Declared status is non-terminal (premature request): non-terminal dispatches keep 409.
        // Closing-phase issuance for RUNNING with a legal terminal declaration is allowed; see the closingPhase* cases (work item 55510 fix).
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("RUNNING"));

        assertEquals(409, resp.getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void dispatchWithoutFrozenFlagReturns422() {
        DispatchDO d = enabledDispatch("SUCCEEDED");
        d.setDebugLogEnabled(false);
        stubAuth(DetailedAuthStatus.OK, d);

        assertEquals(422, controller.requestUpload(900L, "tok", request("SUCCEEDED"))
                .getStatusCode().value());

        d.setDebugLogEnabled(null);
        assertEquals(422, controller.requestUpload(900L, "tok", request("SUCCEEDED"))
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void nonTerminalReportedStatusReturns400() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));

        assertEquals(400, controller.requestUpload(900L, "tok", request("RUNNING"))
                .getStatusCode().value());
        assertEquals(400, controller.requestUpload(900L, "tok", request(null))
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void missingRequestBodyReturns400() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));

        assertEquals(400, controller.requestUpload(900L, "tok", null).getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void malformedSha256Returns400() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        DebugLogUploadRequest req = request("SUCCEEDED");
        req.setSha256("xyz");

        assertEquals(400, controller.requestUpload(900L, "tok", req).getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void negativeSizeBytesReturns400AndZeroIsAccepted() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        DebugLogUploadRequest negative = request("SUCCEEDED");
        negative.setSizeBytes(-1L);

        assertEquals(400, controller.requestUpload(900L, "tok", negative)
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);

        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("k", "https://oss/put",
                        Instant.parse("2026-09-04T12:34:56Z"), false));
        DebugLogUploadRequest zero = request("SUCCEEDED");
        zero.setSizeBytes(0L);

        assertEquals(200, controller.requestUpload(900L, "tok", zero).getStatusCode().value());
        org.mockito.Mockito.verify(debugLogService).issueUpload(any(DispatchDO.class), eq(0L),
                eq("a".repeat(64)), eq(false), eq("SUCCEEDED"));
    }

    @Test
    void issueReturnsSignedContractBody() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), eq(123L), eq("a".repeat(64)),
                eq(false), eq("SUCCEEDED")))
                .thenReturn(new DebugLogService.IssueResult("debug/200/DevAgent-run-1.log.gz",
                        "https://oss/put", Instant.parse("2026-09-04T12:34:56Z"), false));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(200, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("debug/200/DevAgent-run-1.log.gz", body.get("objectKey"));
        assertEquals("https://oss/put", body.get("uploadUrl"));
        assertEquals("2026-09-04T12:34:56Z", body.get("expiresAt"));
        assertEquals(false, body.get("alreadyUploaded"));
    }

    @Test
    void alreadyUploadedReturnsNullUrlAndTrueFlag() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("debug/200/DevAgent-run-1.log.gz",
                        null, null, true));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(200, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertNull(body.get("uploadUrl"));
        assertEquals(true, body.get("alreadyUploaded"));
    }

    @Test
    void blankSha256IsNormalizedToNull() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("k", "https://oss/put",
                        Instant.parse("2026-09-04T12:34:56Z"), false));
        DebugLogUploadRequest req = request("SUCCEEDED");
        req.setSha256("  ");

        assertEquals(200, controller.requestUpload(900L, "tok", req).getStatusCode().value());
        org.mockito.Mockito.verify(debugLogService).issueUpload(any(DispatchDO.class), eq(123L),
                eq(null), eq(false), eq("SUCCEEDED"));
    }

    @Test
    void issueFailureReturns503WithIssueFailedCodeWithoutLeaking() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        // issueUpload does DB operations before presignPut: no RuntimeException (including
        // DataAccessException) may be misattributed to storage_unavailable; uniformly issue_failed (S7 review follow-up item 1)
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenThrow(new RuntimeException("db down"));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(503, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("issue_failed", body.get("error"));
        assertTrue(body.size() == 1);
        assertFalse(body.containsKey("uploadUrl"));
    }

    @Test
    void nonTerminalGatePrecedesBodyValidation() {
        // Validation order contract pinned: 409 (not terminal and not a closing-phase issuance) before 400 (invalid request body); must not be rearranged.
        // A non-terminal declared status means the request is not a closing-phase issuance; an illegal sha256 must not surface 400 before 409;
        // RUNNING with a legal terminal declaration + illegal sha256 goes 400; see closingPhaseStillValidatesBody.
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));
        DebugLogUploadRequest badSha = request("RUNNING");
        badSha.setSha256("xyz");

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", badSha);

        assertEquals(409, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("dispatch_not_terminal", body.get("error"));
        verifyNoInteractions(debugLogService);
    }

    @Test
    void closingPhaseIssuanceSucceedsWhileRunningBeforeTaskResult() {
        // Protocol order regression (work item 55510): the runtime requests the upload first and sends TASK_RESULT afterwards,
        // and the DB terminal state is driven precisely by TASK_RESULT — closing-phase issuance for RUNNING dispatches must be allowed,
        // and the declared local terminal state (FAILED here) is passed through to issueUpload unchanged into the PENDING snapshot.
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));
        when(debugLogService.issueUpload(any(DispatchDO.class), eq(123L), eq("a".repeat(64)),
                eq(false), eq("FAILED")))
                .thenReturn(new DebugLogService.IssueResult("debug/200/DevAgent-run-1.log.gz",
                        "https://oss/put", Instant.parse("2026-09-21T12:34:56Z"), false));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("FAILED"));

        assertEquals(200, resp.getStatusCode().value());
        org.mockito.Mockito.verify(debugLogService).issueUpload(any(DispatchDO.class), eq(123L),
                eq("a".repeat(64)), eq(false), eq("FAILED"));
    }

    @Test
    void closingPhaseIssuanceCoversDispatchedAndAcked() {
        // Race where the ACK is in flight / the first progress event has not arrived (e.g. failure with zero progress within the round):
        // DISPATCHED/ACKED already delivered to the executor are likewise in the closing phase.
        for (String status : new String[]{"DISPATCHED", "ACKED"}) {
            stubAuth(DetailedAuthStatus.OK, enabledDispatch(status));
            when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                    .thenReturn(new DebugLogService.IssueResult("k", "https://oss/put",
                            Instant.parse("2026-09-21T12:34:56Z"), false));

            assertEquals(200, controller.requestUpload(900L, "tok", request("SUCCEEDED"))
                    .getStatusCode().value(), status);
        }
    }

    @Test
    void pauseFamilyNeverQualifiesForClosingPhaseIssuance() {
        // Acceptance criterion 4: the pause path must not be treated as a terminal upload; always 409
        for (String status : new String[]{"PAUSING", "PAUSED", "PAUSE_FAILED", "WAITING_FOR_PAUSE"}) {
            stubAuth(DetailedAuthStatus.OK, enabledDispatch(status));

            ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

            assertEquals(409, resp.getStatusCode().value(), status);
            @SuppressWarnings("unchecked")
            Map<String, Object> body = (Map<String, Object>) resp.getBody();
            assertEquals("dispatch_not_terminal", body.get("error"), status);
        }
        verifyNoInteractions(debugLogService);
    }

    @Test
    void notYetDispatchedStatusesNeverQualifyForClosingPhaseIssuance() {
        // Dispatches not delivered to an executor (PENDING/PACKAGING) have no local execution result to declare; keep 409
        for (String status : new String[]{"PENDING", "PACKAGING"}) {
            stubAuth(DetailedAuthStatus.OK, enabledDispatch(status));

            assertEquals(409, controller.requestUpload(900L, "tok", request("SUCCEEDED"))
                    .getStatusCode().value(), status);
        }
        verifyNoInteractions(debugLogService);
    }

    @Test
    void closingPhaseRequiresTerminalDeclaredStatus() {
        // Declared non-terminal status, null declaration, null request body: none constitutes a closing-phase issuance; keep 409
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));

        assertEquals(409, controller.requestUpload(900L, "tok", request("RUNNING"))
                .getStatusCode().value());
        assertEquals(409, controller.requestUpload(900L, "tok", request(null))
                .getStatusCode().value());
        assertEquals(409, controller.requestUpload(900L, "tok", null)
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void closingPhaseStillRequiresDebugEnabled() {
        // Closing-phase issuance does not relax the debug switch frozen at packaging time (acceptance criterion 5)
        DispatchDO d = enabledDispatch("RUNNING");
        d.setDebugLogEnabled(false);
        stubAuth(DetailedAuthStatus.OK, d);

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("SUCCEEDED"));

        assertEquals(422, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("debug_log_disabled", body.get("error"));
        verifyNoInteractions(debugLogService);
    }

    @Test
    void closingPhaseStillValidatesBody() {
        // After closing-phase issuance is allowed, request-body validation (sha256/sizeBytes) applies as usual
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));
        DebugLogUploadRequest badSha = request("FAILED");
        badSha.setSha256("xyz");
        assertEquals(400, controller.requestUpload(900L, "tok", badSha)
                .getStatusCode().value());

        DebugLogUploadRequest negative = request("FAILED");
        negative.setSizeBytes(-1L);
        assertEquals(400, controller.requestUpload(900L, "tok", negative)
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void closingPhaseIssueFailureStillReturns503() {
        // Issuance failure semantics on the closing path are unchanged: 503 with a single error key, no storage details leaked
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenThrow(new RuntimeException("db down"));

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("FAILED"));

        assertEquals(503, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("issue_failed", body.get("error"));
    }

    @Test
    void closingPhaseThenTerminalReIssueConvergesIdempotently() {
        // Protocol order regression (work item 55510): RUNNING closing-phase issuance before TASK_RESULT →
        // repeated issuance after TASK_RESULT persists the terminal state (FAILED here) goes through the existing idempotent path (alreadyUploaded)
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("RUNNING"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("debug/200/DevAgent-run-1.log.gz",
                        "https://oss/put", Instant.parse("2026-09-21T12:34:56Z"), false));
        ResponseEntity<?> before = controller.requestUpload(900L, "tok", request("FAILED"));
        assertEquals(200, before.getStatusCode().value());

        stubAuth(DetailedAuthStatus.OK, enabledDispatch("FAILED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("debug/200/DevAgent-run-1.log.gz",
                        null, null, true));
        ResponseEntity<?> after = controller.requestUpload(900L, "tok", request("FAILED"));

        assertEquals(200, after.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) after.getBody();
        assertEquals(true, body.get("alreadyUploaded"));
        assertNull(body.get("uploadUrl"));
    }

    @Test
    void debugDisabledGatePrecedesBodyValidation() {
        // Validation order contract pinned: 422 (debug not enabled) before 400 (illegal dispatchStatus); must not be rearranged
        DispatchDO d = enabledDispatch("SUCCEEDED");
        d.setDebugLogEnabled(false);
        stubAuth(DetailedAuthStatus.OK, d);

        ResponseEntity<?> resp = controller.requestUpload(900L, "tok", request("RUNNING"));

        assertEquals(422, resp.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) resp.getBody();
        assertEquals("debug_log_disabled", body.get("error"));
        verifyNoInteractions(debugLogService);
    }

    @Test
    void sha256LengthBoundariesReturn400() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        DebugLogUploadRequest tooShort = request("SUCCEEDED");
        tooShort.setSha256("a".repeat(63));
        assertEquals(400, controller.requestUpload(900L, "tok", tooShort)
                .getStatusCode().value());

        DebugLogUploadRequest tooLong = request("SUCCEEDED");
        tooLong.setSha256("a".repeat(65));
        assertEquals(400, controller.requestUpload(900L, "tok", tooLong)
                .getStatusCode().value());
        verifyNoInteractions(debugLogService);
    }

    @Test
    void upperCaseSha256IsAcceptedAndPassedThroughUnchanged() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("k", "https://oss/put",
                        Instant.parse("2026-09-04T12:34:56Z"), false));
        String upper = "A".repeat(64);
        DebugLogUploadRequest req = request("SUCCEEDED");
        req.setSha256(upper);

        assertEquals(200, controller.requestUpload(900L, "tok", req).getStatusCode().value());
        // The regex ^[0-9a-fA-F]{64}$ allows uppercase; the implementation passes the original value through without lowercasing,
        // so debug_log.sha256 stores uppercase hex as-is (V049 VARCHAR(80), no collation normalization requirement)
        org.mockito.Mockito.verify(debugLogService).issueUpload(any(DispatchDO.class), eq(123L),
                eq(upper), eq(false), eq("SUCCEEDED"));
    }

    @Test
    void nullTruncatedIsNormalizedToFalse() {
        stubAuth(DetailedAuthStatus.OK, enabledDispatch("SUCCEEDED"));
        when(debugLogService.issueUpload(any(DispatchDO.class), any(), any(), anyBoolean(), any()))
                .thenReturn(new DebugLogService.IssueResult("k", "https://oss/put",
                        Instant.parse("2026-09-04T12:34:56Z"), false));
        DebugLogUploadRequest req = request("SUCCEEDED");
        req.setTruncated(null);

        assertEquals(200, controller.requestUpload(900L, "tok", req).getStatusCode().value());
        // Boolean.TRUE.equals semantics: null → false passed through
        org.mockito.Mockito.verify(debugLogService).issueUpload(any(DispatchDO.class), eq(123L),
                eq("a".repeat(64)), eq(false), eq("SUCCEEDED"));
    }
}

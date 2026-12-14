package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.agent.AgentVersionDO;
import com.aliyun.autowonder.agent.AgentVersionDao;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.scheduledtask.ScheduledTaskRunDao;
import com.aliyun.autowonder.scheduledtask.compat.V037MapperMode;
import com.aliyun.autowonder.squad.SquadDao;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.storage.OssProperties;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.Logger;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.core.layout.PatternLayout;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.stream.Stream;

import static com.aliyun.autowonder.debuglog.DebugLogServiceEnablementTest.capability;
import static com.aliyun.autowonder.debuglog.DebugLogServiceEnablementTest.namer;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DebugLogServiceResultReportTest {

    private DebugLogDao debugLogDao;
    private DispatchDao dispatchDao;
    private AgentVersionDao agentVersionDao;

    @BeforeEach
    void setUp() {
        debugLogDao = mock(DebugLogDao.class);
        dispatchDao = mock(DispatchDao.class);
        agentVersionDao = mock(AgentVersionDao.class);
    }

    private DebugLogService service() {
        OssProperties props = new OssProperties();
        props.setArtifactBucket("test-artifact-bucket");
        return new DebugLogService(debugLogDao, dispatchDao, mock(SquadDao.class),
                namer(dispatchDao, agentVersionDao, mock(ScheduledTaskRunDao.class)),
                mock(ObjectStorage.class), props, capability(V037MapperMode.SOURCE_AWARE));
    }

    private DispatchDO dispatch(String status) {
        DispatchDO d = new DispatchDO();
        d.setId(900L);
        d.setTenantId(100L);
        d.setSourceType("WORKITEM");
        d.setWorkitemId(200L);
        d.setAgentId(400L);
        d.setAgentVersionId(410L);
        d.setExecutorId(5L);
        d.setStatus(status);
        d.setDebugLogEnabled(true);
        d.setGmtCreate(new Date(1_000L));
        return d;
    }

    private JSONObject report(String status) {
        return JSON.parseObject("{\"status\":\"" + status + "\",\"channel\":\"DIRECT\","
                + "\"sizeBytes\":123,\"sha256\":\"" + "a".repeat(64) + "\",\"truncated\":false}");
    }

    private void stubRoleCode() {
        AgentVersionDO version = new AgentVersionDO();
        version.setId(410L);
        version.setTenantId(100L);
        version.setRoleCode("DevAgent");
        when(agentVersionDao.findById(410L)).thenReturn(version);
    }

    private void stubExistingRow(String rowStatus) {
        DebugLogDO row = new DebugLogDO();
        row.setId(12L);
        row.setStatus(rowStatus);
        when(debugLogDao.findByDispatchId(900L)).thenReturn(row);
    }

    @Test
    void uploadedReportUpdatesExistingRow() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);

        service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED"));

        verify(debugLogDao).updateOnResult(12L, "UPLOADED", "DIRECT", 123L, "a".repeat(64),
                false, "SUCCEEDED", null);
        verify(debugLogDao, never()).insert(any());
    }

    @Test
    void failedReportStoresErrorTruncatedTo1024Chars() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("FAILED"));
        stubExistingRow(DebugLogStatus.PENDING);
        JSONObject failed = JSON.parseObject("{\"status\":\"FAILED\",\"channel\":\"DIRECT\","
                + "\"error\":\"" + "e".repeat(1100) + "\"}");

        service().recordTaskResultReport(100L, 5L, 900L, failed);

        ArgumentCaptor<String> error = ArgumentCaptor.forClass(String.class);
        verify(debugLogDao).updateOnResult(eq(12L), eq("FAILED"), eq("DIRECT"), isNull(), isNull(),
                isNull(), eq("FAILED"), error.capture());
        assertEquals(1024, error.getValue().length());
    }

    @Test
    void errorTruncationNeverSplitsSurrogatePairs() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("FAILED"));
        stubExistingRow(DebugLogStatus.PENDING);
        // 1100 astral code points (Java length 2200): must truncate to 1024 by code point, never splitting a surrogate pair.
        JSONObject failed = JSON.parseObject("{\"status\":\"FAILED\",\"channel\":\"RELAY\","
                + "\"error\":\"" + "\uD83E\uDD16".repeat(1100) + "\"}");

        service().recordTaskResultReport(100L, 5L, 900L, failed);

        ArgumentCaptor<String> error = ArgumentCaptor.forClass(String.class);
        verify(debugLogDao).updateOnResult(eq(12L), eq("FAILED"), eq("RELAY"), isNull(), isNull(),
                isNull(), eq("FAILED"), error.capture());
        String value = error.getValue();
        // error_message VARCHAR(1024) counts by code point: after truncation exactly 1024 code points,
        // and the last UTF-16 unit is not a dangling high surrogate.
        assertEquals(1024, value.codePointCount(0, value.length()));
        assertFalse(Character.isHighSurrogate(value.charAt(value.length() - 1)));
        assertTrue(Character.isLowSurrogate(value.charAt(value.length() - 1)));
    }

    @Test
    void errorWithinColumnWidthIsNotTruncatedEvenIfUtf16Longer() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("FAILED"));
        stubExistingRow(DebugLogStatus.PENDING);
        // 600 astral code points → Java length 1200 > 1024, but the column width counts code points; must not truncate.
        JSONObject failed = JSON.parseObject("{\"status\":\"FAILED\",\"channel\":\"DIRECT\","
                + "\"error\":\"" + "\uD83E\uDD16".repeat(600) + "\"}");

        service().recordTaskResultReport(100L, 5L, 900L, failed);

        ArgumentCaptor<String> error = ArgumentCaptor.forClass(String.class);
        verify(debugLogDao).updateOnResult(eq(12L), eq("FAILED"), eq("DIRECT"), isNull(), isNull(),
                isNull(), eq("FAILED"), error.capture());
        assertEquals(600, error.getValue().codePointCount(0, error.getValue().length()));
        assertEquals(1200, error.getValue().length());
    }

    @Test
    void foreignExecutorOrTenantReportIsIgnored() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));

        service().recordTaskResultReport(100L, 6L, 900L, report("UPLOADED"));
        service().recordTaskResultReport(101L, 5L, 900L, report("UPLOADED"));

        verifyNoInteractions(debugLogDao);
    }

    @Test
    void reportForNonDebugDispatchIsIgnored() {
        DispatchDO d = dispatch("SUCCEEDED");
        d.setDebugLogEnabled(null);
        when(dispatchDao.findById(900L)).thenReturn(d);

        service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED"));

        verifyNoInteractions(debugLogDao);
    }

    @Test
    void unknownStatusReportIsIgnoredWithReasonToken() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("MAYBE")));

        verifyNoInteractions(debugLogDao);
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900", "reason=DEBUG_LOG_REPORT_BAD_STATUS");
    }

    @Test
    void missingDispatchIsIgnored() {
        when(dispatchDao.findById(900L)).thenReturn(null);

        service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED"));

        verifyNoInteractions(debugLogDao);
    }

    @Test
    void reportWithoutRowInsertsTerminalRound() {
        DispatchDO self = dispatch("SUCCEEDED");
        when(dispatchDao.findById(900L)).thenReturn(self);
        when(debugLogDao.findByDispatchId(900L)).thenReturn(null);
        when(dispatchDao.listBySource(100L, "WORKITEM", 200L)).thenReturn(List.of(self));
        stubRoleCode();

        service().recordTaskResultReport(100L, 5L, 900L, report("FAILED"));

        ArgumentCaptor<DebugLogDO> cap = ArgumentCaptor.forClass(DebugLogDO.class);
        verify(debugLogDao).insert(cap.capture());
        DebugLogDO row = cap.getValue();
        assertEquals(DebugLogStatus.FAILED, row.getStatus());
        assertEquals("DIRECT", row.getUploadChannel());
        assertEquals("SUCCEEDED", row.getDispatchStatus());
        assertEquals(1, row.getRunNo());
        assertEquals("debug/200/DevAgent-run-1.log.gz", row.getObjectKey());
        assertEquals(123L, row.getSizeBytes());
    }

    @Test
    void reportWhileDispatchNotTerminalAndNoRowWarnsAndSkips() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("RUNNING"));
        when(debugLogDao.findByDispatchId(900L)).thenReturn(null);

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED")));

        verify(debugLogDao, never()).insert(any());
        verify(debugLogDao, never()).updateOnResult(any(), any(), any(), any(), any(), any(),
                any(), any());
        // Coordinator decision S9-4: the non-terminal skip must warn with a reason token (not a silent info).
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900",
                "reason=DEBUG_LOG_REPORT_DISPATCH_NOT_TERMINAL");
    }

    @Test
    void reportOnExistingRowKeepsProvisionalStatusWhenNotTerminal() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("PAUSED"));
        stubExistingRow(DebugLogStatus.PENDING);

        service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED"));

        verify(debugLogDao).updateOnResult(12L, "UPLOADED", "DIRECT", 123L, "a".repeat(64),
                false, null, null);
    }

    @Test
    void duplicateReportConvergedByUploadedGuardLogsInfoNotWarn() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.UPLOADED);
        // SQL guard `status <> 'UPLOADED'` hit → rows==0: the duplicate delivery has converged, not an error.
        when(debugLogDao.updateOnResult(any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(0);

        List<String> infos = captureAt(Level.INFO,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED")));

        assertTrue(infos.stream().anyMatch(message ->
                        message.contains("dispatchId=900")
                                && message.contains("reason=DEBUG_LOG_RESULT_UPDATE_NO_ROW")),
                "rows==0 convergence must leave an info trace: " + infos);
        assertTrue(infos.stream().noneMatch(message -> message.contains("reason=DEBUG_LOG_INSERT_RACE")),
                "the normal update path must not misreport an insert race");
    }

    // Issue 1: result-path backfill-insert race (the DuplicateKeyException fallback inside recordTaskResultReport).

    @Test
    void insertRaceOnResultPathFallsBackToUpdateOnWinnerRow() {
        DispatchDO self = dispatch("SUCCEEDED");
        when(dispatchDao.findById(900L)).thenReturn(self);
        DebugLogDO winner = new DebugLogDO();
        winner.setId(13L);
        winner.setStatus(DebugLogStatus.PENDING);
        // The first findByDispatchId returns null (triggering the backfill insert); the re-read after the race returns the winner.
        when(debugLogDao.findByDispatchId(900L)).thenReturn(null, winner);
        when(dispatchDao.listBySource(100L, "WORKITEM", 200L)).thenReturn(List.of(self));
        stubRoleCode();
        org.mockito.Mockito.doThrow(new DuplicateKeyException("uk_dispatch"))
                .when(debugLogDao).insert(any(DebugLogDO.class));

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED")));

        verify(debugLogDao).updateOnResult(13L, "UPLOADED", "DIRECT", 123L, "a".repeat(64),
                false, "SUCCEEDED", null);
        // Diagnosable trace consistent with the issuance path upsertPending: reason token + winnerId, exactly 1.
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900", "winnerId=13",
                "reason=DEBUG_LOG_INSERT_RACE");
    }

    @Test
    void insertRaceOnResultPathWithoutReadableWinnerWarnsAndReturns() {
        DispatchDO self = dispatch("SUCCEEDED");
        when(dispatchDao.findById(900L)).thenReturn(self);
        when(debugLogDao.findByDispatchId(900L)).thenReturn(null);
        when(dispatchDao.listBySource(100L, "WORKITEM", 200L)).thenReturn(List.of(self));
        stubRoleCode();
        org.mockito.Mockito.doThrow(new DuplicateKeyException("uk_dispatch"))
                .when(debugLogDao).insert(any(DebugLogDO.class));

        // best-effort result path: even when the winner is unreadable, do not rethrow (the router
        // layer already has a catch-all); leave an INSERT_RACE_UNREADABLE trace directly; captureAt
        // not throwing proves the method returned normally.
        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED")));

        verify(debugLogDao, never()).updateOnResult(any(), any(), any(), any(), any(), any(),
                any(), any());
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900",
                "reason=DEBUG_LOG_INSERT_RACE_UNREADABLE");
    }

    // Issue 3: channel whitelist (upload_channel VARCHAR(16); overlong values make the whole update throw).

    @Test
    void legalChannelPassesThroughWithoutBadChannelWarn() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, report("UPLOADED")));

        verify(debugLogDao).updateOnResult(12L, "UPLOADED", "DIRECT", 123L, "a".repeat(64),
                false, "SUCCEEDED", null);
        assertTrue(warns.stream().noneMatch(m -> m.contains("DEBUG_LOG_REPORT_BAD_CHANNEL")),
                "a legal channel must not trigger the BAD_CHANNEL warn: " + warns);
    }

    @Test
    void illegalChannelStoredAsNullWithSingleWarn() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);
        String badChannel = "x".repeat(20);
        JSONObject bad = JSON.parseObject("{\"status\":\"UPLOADED\",\"channel\":\"" + badChannel
                + "\",\"sizeBytes\":123,\"sha256\":\"" + "a".repeat(64) + "\",\"truncated\":false}");

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, bad));

        // Illegal channel → upload_channel stored as null; the other fields converge as usual.
        verify(debugLogDao).updateOnResult(eq(12L), eq("UPLOADED"), isNull(), eq(123L),
                eq("a".repeat(64)), eq(false), eq("SUCCEEDED"), isNull());
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900", "channel=" + badChannel,
                "reason=DEBUG_LOG_REPORT_BAD_CHANNEL");
    }

    // S9 re-review drive-by item: truncation branch for channels >32 chars + code-point safety + control-character stripping (log injection prevention).

    @Test
    void channelLongerThan32CharsIsTruncatedInWarnLog() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);
        JSONObject bad = JSON.parseObject("{\"status\":\"UPLOADED\",\"channel\":\""
                + "x".repeat(40) + "\"}");

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, bad));

        verify(debugLogDao).updateOnResult(eq(12L), eq("UPLOADED"), isNull(), isNull(), isNull(),
                isNull(), eq("SUCCEEDED"), isNull());
        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900", "channel=" + "x".repeat(32),
                "reason=DEBUG_LOG_REPORT_BAD_CHANNEL");
        assertFalse(warns.get(0).contains("x".repeat(33)),
                "channels longer than 32 chars must be truncated before logging: " + warns.get(0));
    }

    @Test
    void channelTruncationIsCodePointSafe() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);
        // 40 astral code points (Java length 80 > 32): truncate to 32 by code point, never splitting a surrogate pair.
        JSONObject bad = JSON.parseObject("{\"status\":\"UPLOADED\",\"channel\":\""
                + "\uD83E\uDD16".repeat(40) + "\"}");

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, bad));

        assertEquals(1, warns.size());
        String message = warns.get(0);
        assertTokens(message, "dispatchId=900", "reason=DEBUG_LOG_REPORT_BAD_CHANNEL");
        String logged = message.substring(message.indexOf("channel=") + "channel=".length(),
                message.indexOf(" reason="));
        assertEquals(32, logged.codePointCount(0, logged.length()),
                "a bare substring(0,32) would leave only 16 astral characters: " + logged);
        assertFalse(Character.isHighSurrogate(logged.charAt(logged.length() - 1)),
                "truncation must not end with a dangling high surrogate");
    }

    @Test
    void channelControlCharsAreReplacedBeforeLogging() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);
        // JSON-escaped \n\r\t: after parsing they are real control characters and must each be replaced with '-' before logging (log injection prevention).
        JSONObject bad = JSON.parseObject(
                "{\"status\":\"UPLOADED\",\"channel\":\"RELAY\\nX\\rY\\tZ\"}");

        List<String> warns = captureAt(Level.WARN,
                () -> service().recordTaskResultReport(100L, 5L, 900L, bad));

        assertEquals(1, warns.size());
        assertTokens(warns.get(0), "dispatchId=900", "channel=RELAY-X-Y-Z",
                "reason=DEBUG_LOG_REPORT_BAD_CHANNEL");
        assertFalse(warns.get(0).contains("\n"), "the log must not carry injected newlines");
        assertFalse(warns.get(0).contains("\r"), "the log must not carry injected carriage returns");
        assertFalse(warns.get(0).contains("\t"), "the log must not carry injected tabs");
    }

    // S10 Important#1: sha256 sanitization before persistence. sha256 is VARCHAR(80); dirty values
    // make the whole updateOnResult throw DataIntegrityViolation, losing the already-converged
    // status along with it (same class of risk as the upload_channel whitelist).

    @ParameterizedTest(name = "[{index}] reported={0}")
    @MethodSource("sha256Vectors")
    void reportSha256IsSanitizedBeforePersisting(String reported, String expected) {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);

        service().recordTaskResultReport(100L, 5L, 900L, reportWithSha256(reported));

        ArgumentCaptor<String> sha = ArgumentCaptor.forClass(String.class);
        verify(debugLogDao).updateOnResult(eq(12L), eq("UPLOADED"), eq("DIRECT"), eq(123L),
                sha.capture(), eq(false), eq("SUCCEEDED"), isNull());
        assertEquals(expected, sha.getValue());
        // Sanitization must not disturb the convergence of other fields: status is persisted as usual (a dirty sha256 must not drag down the main finalization).
        assertTrue(sha.getValue() == null
                        || sha.getValue().codePointCount(0, sha.getValue().length()) <= 80,
                "persisted sha256 must not exceed the column width of 80: " + sha.getValue());
    }

    @Test
    void oversizedAstralSha256IsTruncatedByCodePointOnReportPath() {
        when(dispatchDao.findById(900L)).thenReturn(dispatch("SUCCEEDED"));
        stubExistingRow(DebugLogStatus.PENDING);
        // 100 astral code points (Java length 200 > 80): truncate to 80 by code point, never splitting a surrogate pair.
        service().recordTaskResultReport(100L, 5L, 900L,
                reportWithSha256("\uD83E\uDD16".repeat(100)));

        ArgumentCaptor<String> sha = ArgumentCaptor.forClass(String.class);
        verify(debugLogDao).updateOnResult(eq(12L), eq("UPLOADED"), eq("DIRECT"), eq(123L),
                sha.capture(), eq(false), eq("SUCCEEDED"), isNull());
        String value = sha.getValue();
        assertEquals(80, value.codePointCount(0, value.length()),
                "a bare substring(0,80) would leave only 40 astral characters: " + value);
        assertFalse(Character.isHighSurrogate(value.charAt(value.length() - 1)),
                "truncation must not end with a dangling high surrogate");
    }

    private JSONObject reportWithSha256(String sha256) {
        JSONObject report = new JSONObject();
        report.put("status", "UPLOADED");
        report.put("channel", "DIRECT");
        report.put("sizeBytes", 123);
        report.put("sha256", sha256);
        report.put("truncated", false);
        return report;
    }

    /**
     * sha256 sanitization vectors, shared by both consumption points (the TASK_RESULT report path
     * and the relay filesMetadata path; {@code DebugLogServiceRelayTest} references this source by
     * its fully qualified name):
     *
     * <ol>
     *   <li>Bare 64-character hex passes through unchanged, case not normalized (consistent with the
     *       pass-through behavior after {@code SHA256_HEX} validation at the issuance endpoint).</li>
     *   <li>{@code sha256:} prefix that yields bare hex after stripping → strip the prefix
     *       (precedent: the VARCHAR(80) column comment of dispatch_recovery_checkpoint.sha256, which
     *       may absorb the prefixed form).</li>
     *   <li>Overlong → truncate by code point to the column width of 80; control characters →
     *       replace with '-' (same technique as {@code loggedChannel}).</li>
     *   <li>null / blank → null (column is nullable, and {@code updateOnResult} keeps existing values
     *       for null).</li>
     *   <li>Prefixed but still illegal after stripping → the whole value goes through the fallback
     *       sanitization, no second guessing.</li>
     * </ol>
     */
    static Stream<Arguments> sha256Vectors() {
        return Stream.of(
                Arguments.of("a".repeat(64), "a".repeat(64)),
                Arguments.of("A".repeat(64), "A".repeat(64)),
                Arguments.of("sha256:" + "b".repeat(64), "b".repeat(64)),
                Arguments.of("z".repeat(120), "z".repeat(80)),
                Arguments.of("abc\ndef", "abc-def"),
                Arguments.of(null, null),
                Arguments.of("   ", null),
                Arguments.of("sha256:zzz", "sha256:zzz"));
    }

    private static void assertTokens(String message, String... tokens) {
        for (String token : tokens) {
            assertTrue(message.contains(token), () -> "log missing " + token + ": " + message);
        }
    }

    /** Modeled on the log4j2 capturer in {@code DebugLogServiceIssueTest}: collects DebugLogService logs at the given level and above, returning formatted messages at exactly that level. */
    private static List<String> captureAt(Level level, Runnable action) {
        Logger logger = (Logger) LogManager.getLogger(DebugLogService.class);
        Level previousLevel = logger.getLevel();
        CapturingAppender appender = new CapturingAppender();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(level);
        try {
            action.run();
        } finally {
            logger.removeAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
        return appender.events.stream()
                .filter(event -> event.getLevel() == level)
                .map(event -> event.getMessage().getFormattedMessage())
                .toList();
    }

    private static final class CapturingAppender extends AbstractAppender {
        private final List<LogEvent> events = new ArrayList<>();

        private CapturingAppender() {
            super("debuglog-result-report-test", null, PatternLayout.createDefaultLayout(), true,
                    Property.EMPTY_ARRAY);
        }

        @Override
        public void append(LogEvent event) {
            events.add(event.toImmutable());
        }
    }
}

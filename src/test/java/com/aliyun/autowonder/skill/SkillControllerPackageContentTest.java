package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.category.CategoryService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.skill.dto.SkillPackageFileContentVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFilesVO;
import com.aliyun.autowonder.skill.dto.SkillVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * Covers pass-through and download response assembly for SkillController's three package-content endpoints
 * (Content-Disposition, media type, error body and status-code mapping).
 */
class SkillControllerPackageContentTest {

    private static final byte[] PACKAGE_BYTES = {0x50, 0x4b, 0x03, 0x04, 0x05};

    private SkillService skillService;
    private SkillPackageService skillPackageService;
    private SkillController controller;
    private SkillVO skill;

    @BeforeEach
    void setUp() {
        skillService = mock(SkillService.class);
        skillPackageService = mock(SkillPackageService.class);
        controller = new SkillController(skillService, skillPackageService, mock(SkillConnectionTestService.class),
                mock(CategoryService.class));
        skill = new SkillVO();
        skill.setId(7L);
        skill.setSourceType("OSS_ZIP");
        skill.setPackageOssRef("skills/10002/custom-skill.zip");
        when(skillService.get(7L)).thenReturn(skill);
    }

    @Test
    void packageFilesDelegatesToServiceWithResolvedSkill() {
        SkillPackageFilesVO files = new SkillPackageFilesVO(List.of(), "zip");
        when(skillPackageService.listPackageFiles(skill)).thenReturn(files);

        assertSame(files, controller.packageFiles(7L).getData());
        verify(skillPackageService).listPackageFiles(skill);
    }

    @Test
    void packageFilePassesPathThroughToService() {
        SkillPackageFileContentVO content = new SkillPackageFileContentVO("SKILL.md", "SKILL.md", "# s");
        when(skillPackageService.readPackageFile(skill, "references/guide.md")).thenReturn(content);

        assertSame(content, controller.packageFile(7L, "references/guide.md").getData());
        verify(skillPackageService).readPackageFile(eq(skill), eq("references/guide.md"));
    }

    @Test
    void downloadPackageReturnsOriginalBytesAsZipAttachment() {
        when(skillPackageService.loadPackage(skill))
                .thenReturn(new SkillPackageService.PackageDownload("custom-skill.zip", "zip", PACKAGE_BYTES));

        ResponseEntity<byte[]> response = controller.downloadPackage(7L);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertArrayEquals(PACKAGE_BYTES, response.getBody());
        assertEquals("application/zip", response.getHeaders().getContentType().toString());
        assertEquals("attachment", response.getHeaders().getContentDisposition().getType());
        assertEquals("custom-skill.zip", response.getHeaders().getContentDisposition().getFilename());
        assertEquals("nosniff", response.getHeaders().getFirst("X-Content-Type-Options"));
    }

    @Test
    void downloadPackageUsesGzipMediaTypeForTarGz() {
        when(skillPackageService.loadPackage(skill))
                .thenReturn(new SkillPackageService.PackageDownload("custom-skill.tar.gz", "tar.gz", PACKAGE_BYTES));

        ResponseEntity<byte[]> response = controller.downloadPackage(7L);

        assertEquals("application/gzip", response.getHeaders().getContentType().toString());
        assertEquals("custom-skill.tar.gz", response.getHeaders().getContentDisposition().getFilename());
    }

    @Test
    void downloadPackageEncodesNonAsciiFileName() {
        when(skillPackageService.loadPackage(skill))
                .thenReturn(new SkillPackageService.PackageDownload("技能包.zip", "zip", PACKAGE_BYTES));

        ResponseEntity<byte[]> response = controller.downloadPackage(7L);

        String disposition = response.getHeaders().getContentDisposition().toString();
        // Non-ASCII file names (e.g. Chinese names) must go through filename* per RFC 5987 and cannot be placed directly in the header
        assertTrue(disposition.contains("filename*="), disposition);
        assertFalse(disposition.contains("技能包"), disposition);
        assertEquals("技能包.zip", response.getHeaders().getContentDisposition().getFilename());
    }

    @Test
    void downloadPackageMapsBusinessErrorsToJsonBodyWithMatchingStatus() {
        assertDownloadError(ErrorCode.SKILL_NOT_FOUND, HttpStatus.NOT_FOUND);
        assertDownloadError(ErrorCode.PARAM_INVALID, HttpStatus.BAD_REQUEST);
        // Unauthenticated requests are thrown by the @Around aspect outside the method body and never reach
        // downloadPackage's catch, so there is no separate UNAUTHORIZED branch here — the fallback suffices
        // (the real response is produced by GlobalExceptionHandler).
        assertDownloadError(ErrorCode.UNAUTHORIZED, HttpStatus.BAD_REQUEST);
    }

    private void assertDownloadError(ErrorCode code, HttpStatus expected) {
        when(skillPackageService.loadPackage(any())).thenThrow(new BizException(code, "Something went wrong"));

        ResponseEntity<byte[]> response = controller.downloadPackage(7L);

        assertEquals(expected, response.getStatusCode());
        assertEquals("application/json", response.getHeaders().getContentType().toString());
        String body = new String(response.getBody(), StandardCharsets.UTF_8);
        assertTrue(body.contains(code.getCode()), body);
        assertTrue(body.contains("Something went wrong"), body);
        assertTrue(body.contains("\"success\":false"), body);

        reset(skillPackageService);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"zh-CN", "en-US"})
    void downloadRendersMetadataAndKeepsSameLookingRawDiagnostic(String language) throws Exception {
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.forLanguageTag(language));
        try {
            BizException[] errors = {new BizException(ErrorCode.PARAM_INVALID),
                BizException.keyed(ErrorCode.PARAM_INVALID, "executor.launch.version_required", new Object[]{"<raw>"}, "raw diagnostic"),
                new BizException(ErrorCode.PARAM_INVALID, "Invalid parameter"),
                BizException.keyed("unknown", "missing.key", null, "<raw> parameter error", null)};
            String[] expected = {"Invalid parameter",
                "version is required. Read it from <raw>.",
                "Invalid parameter", "<raw> parameter error"};
            for (int i=0; i<errors.length; i++) {
                doThrow(errors[i]).when(skillPackageService).loadPackage(skill);
                var response=controller.downloadPackage(7L);
                assertEquals(400, response.getStatusCode().value());
                assertEquals("application/json", response.getHeaders().getContentType().toString());
                assertEquals("nosniff", response.getHeaders().getFirst("X-Content-Type-Options"));
                var json=new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getBody());
                assertEquals(errors[i].getCode(), json.path("code").asText());
                assertEquals(expected[i], json.path("message").asText());
                assertFalse(json.path("success").asBoolean());
            }
        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
    }

}

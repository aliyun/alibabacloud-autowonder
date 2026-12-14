package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.agent.AgentSkillDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.skill.dto.SkillPackageFileContentVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFileVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFilesVO;
import com.aliyun.autowonder.skill.dto.SkillVO;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.user.UserDao;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * Covers the read-only package-content capability for requirement #53214 "cannot see detailed content after uploading a SKILL":
 * FR-1 directory tree, FR-2 single-file online preview, FR-3 raw package download, FR-4 visibility and path guards, FR-5 reuse of upload-side limits.
 */
class SkillPackageReadTest {

    private static final String OSS_REF = "skills/10002/custom-skill.zip";
    /** Empty last segment: when packageFileName is missing, the fallback file name is also blank, so the format can only be detected by magic number. */
    private static final String REF_WITHOUT_NAME = "skills/10002/";
    /** Aligned with SkillPackageService.MAX_ENTRIES: 501 entries exceeds the limit. */
    private static final int TOO_MANY_ENTRIES = 501;

    private ObjectStorage storage;
    private SkillPackageService service;

    @BeforeEach
    void setUp() {
        SkillDao skillDao = mock(SkillDao.class);
        storage = mock(ObjectStorage.class);
        SkillService skillService = new SkillService(skillDao, mock(AgentSkillDao.class), mock(UserDao.class));
        service = new SkillPackageService(skillDao, skillService, storage, "artifact-bucket");
    }

    // ------------------------------------------------------------------
    // FR-1 / AC-1: directory tree
    // ------------------------------------------------------------------

    @Test
    void listPackageFilesReturnsZipEntriesWithImplicitDirectoriesAndKinds() throws Exception {
        byte[] bytes = zip(Map.of(
                "SKILL.md", text("---\nname: custom-skill\n---\n# Skill description\n"),
                "references/guide.md", text("Reference documentation"),
                "assets/logo.png", binary(),
                "notes", text("Plain text without an extension"),
                "bin/tool", new byte[]{0x7f, 'E', 'L', 'F', 0x00, 0x01}));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        SkillPackageFilesVO vo = service.listPackageFiles(skill);

        assertEquals("zip", vo.getFormat());
        Map<String, SkillPackageFileVO> byPath = index(vo.getFiles());

        // Implicit directories: inferred and filled in from references/guide.md, assets/logo.png, bin/tool
        assertDir(byPath, "references");
        assertDir(byPath, "assets");
        assertDir(byPath, "bin");

        SkillPackageFileVO skillMd = byPath.get("SKILL.md");
        assertFalse(skillMd.getDir());
        assertEquals("SKILL.md", skillMd.getName());
        assertEquals("TEXT", skillMd.getKind());
        assertEquals((long) text("---\nname: custom-skill\n---\n# Skill description\n").length, skillMd.getSize().longValue());

        assertEquals("IMAGE", byPath.get("assets/logo.png").getKind());
        assertEquals("logo.png", byPath.get("assets/logo.png").getName());
        assertEquals((long) binary().length, byPath.get("assets/logo.png").getSize().longValue());

        // Entries without an extension go through content sniffing: visible text is TEXT, anything containing NUL is BINARY
        assertEquals("TEXT", byPath.get("notes").getKind());
        assertEquals("BINARY", byPath.get("bin/tool").getKind());

        assertEquals(8, vo.getFiles().size(), "5 file entries + 3 implicitly filled-in directories");
    }

    @Test
    void listPackageFilesDoesNotDuplicateExplicitDirectoryEntries() throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            putZipEntry(zos, "references/", new byte[0]);
            putZipEntry(zos, "references/guide.md", text("Reference documentation"));
            putZipEntry(zos, "SKILL.md", text("# s"));
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", baos.toByteArray());

        SkillPackageFilesVO vo = service.listPackageFiles(skill);

        long dirRecords = vo.getFiles().stream()
                .filter(file -> "references".equals(file.getPath()))
                .count();
        assertEquals(1, dirRecords, "Explicit directory entries and implicitly filled-in directories must not duplicate");
        assertEquals(3, vo.getFiles().size());
    }

    @Test
    void listPackageFilesReadsTarGzEntries() throws Exception {
        byte[] bytes = tarGz(Map.of(
                "SKILL.md", "---\nname: custom-skill\n---\n# Skill description\n",
                "references/guide.md", "Reference documentation"));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageFilesVO vo = service.listPackageFiles(skill);

        assertEquals("tar.gz", vo.getFormat());
        Map<String, SkillPackageFileVO> byPath = index(vo.getFiles());
        assertDir(byPath, "references");
        assertEquals("TEXT", byPath.get("references/guide.md").getKind());
        assertEquals(23L, byPath.get("references/guide.md").getSize().longValue());
        assertEquals(3, vo.getFiles().size());
    }

    @Test
    void listPackageFilesFallsBackToGzipMagicWhenFileNameSuffixUnknown() throws Exception {
        // Legacy rows may have a packageFileName without a recognizable suffix; the real format must be detected by magic number
        byte[] bytes = tarGz(Map.of("SKILL.md", "# s"));
        SkillVO skill = ossZipSkill("custom-skill", bytes);

        SkillPackageFilesVO vo = service.listPackageFiles(skill);

        assertEquals("tar.gz", vo.getFormat());
        assertTrue(index(vo.getFiles()).containsKey("SKILL.md"));
    }

    // ------------------------------------------------------------------
    // FR-2 / AC-2: single-file online preview
    // ------------------------------------------------------------------

    @Test
    void readPackageFileReturnsFullUtf8TextWithoutTruncation() throws Exception {
        String original = "# Skill description\n" + "content line content line content line content line\n".repeat(3000);
        byte[] bytes = zip(Map.of("SKILL.md", text(original), "other.md", text("Another file")));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);
        assertTrue(original.getBytes(StandardCharsets.UTF_8).length > 8192, "The sample must exceed the sniff window to prove there is no truncation");

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "SKILL.md");

        assertEquals(original, vo.getContent());
        assertEquals("SKILL.md", vo.getPath());
        assertEquals("SKILL.md", vo.getFileName());
        assertEquals(Boolean.FALSE, vo.getBinary());
        // A single preview fetches from the source only once and must not leak content of other files in the same package
        verify(storage, times(1)).get(OSS_REF);
        assertFalse(vo.getContent().contains("Another file"));
    }

    @Test
    void readPackageFileNormalizesDotPrefixedRequestPath() throws Exception {
        byte[] bytes = zip(Map.of("references/guide.md", text("Reference documentation")));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "./references/guide.md");

        assertEquals("Reference documentation", vo.getContent());
        assertEquals("references/guide.md", vo.getPath());
        assertEquals("guide.md", vo.getFileName());
    }

    @Test
    void readPackageFileReadsTarGzEntry() throws Exception {
        byte[] bytes = tarGz(Map.of("references/guide.md", "Reference documentation"));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "references/guide.md");

        assertEquals("Reference documentation", vo.getContent());
    }

    @Test
    void listAndReadTarGzWithPaxMetadataHeaderAndPathOverride() throws Exception {
        // Python tarfile defaults to PAX format: ././@PaxHeader carries mtime metadata;
        // long / non-ASCII names are overridden via path records, and the ustar field keeps only the truncated name
        byte[] meta = paxRecords(Map.of("mtime", "1760000000.123456789"));
        byte[] path = paxRecords(Map.of("path", "references/长文件名说明.md"));
        byte[] bytes = tarGzEntries(List.of(
                new TarEntry("././@PaxHeader", 'x', String.format("%011o", meta.length), meta),
                TarEntry.file("SKILL.md", "---\nname: pax-skill\n---\n# Description\n"),
                new TarEntry("././@PaxHeader", 'x', String.format("%011o", path.length), path),
                TarEntry.file("truncated.md", "Reference documentation")));
        SkillVO skill = ossZipSkill("pax-skill.tar.gz", bytes);

        SkillPackageFilesVO vo = service.listPackageFiles(skill);
        Map<String, SkillPackageFileVO> byPath = index(vo.getFiles());
        assertEquals("tar.gz", vo.getFormat());
        assertNotNull(byPath.get("SKILL.md"));
        // The path record takes effect: listed under the real path; neither the truncated name nor the PAX header itself appears
        assertNotNull(byPath.get("references/长文件名说明.md"));
        assertNull(byPath.get("truncated.md"));
        assertNull(byPath.get("@PaxHeader"));

        SkillPackageFileContentVO content = service.readPackageFile(skill, "references/长文件名说明.md");
        assertEquals("Reference documentation", content.getContent());
    }

    @Test
    void readPackageFileReplacesInvalidUtf8BytesInsteadOfFailing() throws Exception {
        byte[] body = new byte[]{'#', ' ', 't', (byte) 0xc3, 0x28, '\n'};
        byte[] bytes = zip(Map.of("SKILL.md", body));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "SKILL.md");

        assertTrue(vo.getContent().contains("\uFFFD"), "Invalid bytes should be rendered as the replacement character instead of failing the API");
        assertEquals(new String(body, StandardCharsets.UTF_8), vo.getContent());
    }

    @Test
    void readPackageFileRejectsImageAndBinaryEntries() throws Exception {
        byte[] bytes = zip(Map.of(
                "assets/logo.png", binary(),
                "bin/tool", new byte[]{0x7f, 'E', 'L', 'F', 0x00}));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        // Images and binaries expose metadata only; no content is served
        BizException image = assertThrows(BizException.class, () -> service.readPackageFile(skill, "assets/logo.png"));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), image.getCode());
        assertEquals("This file does not support online preview", image.getMessage());

        BizException binary = assertThrows(BizException.class, () -> service.readPackageFile(skill, "bin/tool"));
        assertEquals("This file does not support online preview", binary.getMessage());
    }

    @Test
    void readPackageFileRejectsDirectoryAndMissingPaths() throws Exception {
        byte[] bytes = zip(Map.of("references/guide.md", text("Reference documentation")));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        BizException dir = assertThrows(BizException.class, () -> service.readPackageFile(skill, "references"));
        assertTrue(dir.getMessage().contains("The package does not contain this file"));

        BizException missing = assertThrows(BizException.class, () -> service.readPackageFile(skill, "nope.md"));
        assertTrue(missing.getMessage().contains("The package does not contain this file"));
    }

    @Test
    void readPackageFileRejectsTraversalAbsoluteAndBackslashPathsBeforeTouchingStorage() {
        byte[] bytes = new byte[]{0x50, 0x4b, 0x03, 0x04};
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        List<String> rejected = List.of(
                "../SKILL.md",
                "references/../../SKILL.md",
                "/etc/passwd",
                "..",
                "references\\guide.md");

        for (String path : rejected) {
            BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, path),
                    "Path should be rejected: " + path);
            assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        }
        assertThrows(BizException.class, () -> service.readPackageFile(skill, "  "));
        // Invalid paths must not trigger any OSS source fetch
        verify(storage, never()).get(any());
    }

    // ------------------------------------------------------------------
    // FR-3 / AC-3: raw package download
    // ------------------------------------------------------------------

    @Test
    void loadPackageReturnsOriginalZipBytesAndFileName() throws Exception {
        byte[] bytes = zip(Map.of("SKILL.md", text("# s")));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        SkillPackageService.PackageDownload download = service.loadPackage(skill);

        assertArrayEquals(bytes, download.bytes(), "The download must be the original bytes, never repacked");
        assertEquals("custom-skill.zip", download.fileName());
        assertEquals("zip", download.format());
    }

    @Test
    void loadPackageReturnsOriginalTarGzBytesAndFileName() throws Exception {
        byte[] bytes = tarGz(Map.of("SKILL.md", "# s"));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageService.PackageDownload download = service.loadPackage(skill);

        assertArrayEquals(bytes, download.bytes());
        assertEquals("custom-skill.tar.gz", download.fileName());
        assertEquals("tar.gz", download.format());
    }

    @Test
    void loadPackageFallsBackToOssRefFileNameWhenPackageFileNameBlank() throws Exception {
        byte[] bytes = zip(Map.of("SKILL.md", text("# s")));
        SkillVO skill = ossZipSkill("  ", bytes);

        SkillPackageService.PackageDownload download = service.loadPackage(skill);

        assertEquals("custom-skill.zip", download.fileName());
    }

    // ------------------------------------------------------------------
    // FR-4 / AC-4, AC-6: visibility and preconditions
    // ------------------------------------------------------------------

    @Test
    void readApisRejectSkillWithoutUploadedPackage() {
        SkillVO installSpec = new SkillVO();
        installSpec.setId(8L);
        installSpec.setType("SKILL");
        installSpec.setSourceType("INSTALL_SPEC");
        installSpec.setInstallSpec("{\"command\":\"npx\"}");

        assertNoPackage(installSpec);

        SkillVO blankRef = new SkillVO();
        blankRef.setId(9L);
        blankRef.setSourceType("OSS_ZIP");
        blankRef.setPackageOssRef("   ");
        assertNoPackage(blankRef);

        SkillVO nullSourceType = new SkillVO();
        nullSourceType.setId(10L);
        nullSourceType.setPackageOssRef(OSS_REF);
        assertNoPackage(nullSourceType);

        verify(storage, never()).get(any());
    }

    @Test
    void readApisRejectPackageMissingInStorage() {
        SkillVO skill = new SkillVO();
        skill.setId(11L);
        skill.setSourceType("OSS_ZIP");
        skill.setPackageOssRef(OSS_REF);
        skill.setPackageFileName("custom-skill.zip");
        when(storage.get(OSS_REF)).thenReturn(null);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.loadPackage(skill)).getCode());
    }

    @Test
    void readApisRejectEmptyPackageBytes() throws Exception {
        SkillVO skill = ossZipSkill("custom-skill.zip", new byte[0]);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
    }

    // ------------------------------------------------------------------
    // FR-5 / AC-5: reuse of upload-side limits
    // ------------------------------------------------------------------

    @Test
    void listPackageFilesRejectsTooManyEntries() throws Exception {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        for (int i = 0; i < TOO_MANY_ENTRIES; i++) {
            entries.put("f" + i + ".txt", text("x"));
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", zip(entries));

        BizException ex = assertThrows(BizException.class, () -> service.listPackageFiles(skill));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the limit of"), ex.getMessage());
    }

    @Test
    void readPackageFileRejectsTooManyEntries() throws Exception {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        for (int i = 0; i < TOO_MANY_ENTRIES; i++) {
            entries.put("f" + i + ".txt", text("x"));
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", zip(entries));

        // When the target does not exist, the reader must traverse all entries before hitting the entry-count limit
        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "missing.txt"));
        assertTrue(ex.getMessage().contains("exceeds the limit of"), ex.getMessage());
    }

    @Test
    void listPackageFilesRejectsOversizedInflatedContent() throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            putZipEntry(zos, "SKILL.md", text("# s"));
            zos.putNextEntry(new ZipEntry("assets/large.bin"));
            byte[] chunk = new byte[8192];
            long remaining = SkillPackageService.MAX_PACKAGE_SIZE + 1L;
            while (remaining > 0) {
                int size = (int) Math.min(chunk.length, remaining);
                zos.write(chunk, 0, size);
                remaining -= size;
            }
            zos.closeEntry();
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", baos.toByteArray());

        BizException ex = assertThrows(BizException.class, () -> service.listPackageFiles(skill));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the 100MB limit"), ex.getMessage());
        assertEquals("The unpacked skill package exceeds the 100MB limit", com.aliyun.autowonder.common.i18n.SystemMessages.render(ex.getMessageKey(),ex.getMessageArgs(),ex.getMessage(),java.util.Locale.US));
    }

    // ------------------------------------------------------------------
    // Kind classification
    // ------------------------------------------------------------------

    @Test
    void resolveKindPrefersExtensionOverContentSniffing() {
        byte[] textBytes = text("plain").clone();
        byte[] binaryBytes = {0x00, 0x01, 0x02};

        assertEquals("TEXT", SkillPackageService.resolveKind("README.md", textBytes));
        assertEquals("IMAGE", SkillPackageService.resolveKind("assets/logo.PNG", textBytes), "Extension-based classification should be case-insensitive");
        // Dot files like .gitignore have no "base.extension" structure but must still match TEXT by extension
        assertEquals("TEXT", SkillPackageService.resolveKind(".gitignore", binaryBytes));
        assertEquals("TEXT", SkillPackageService.resolveKind("LICENSE", textBytes));
        assertEquals("BINARY", SkillPackageService.resolveKind("LICENSE", binaryBytes));
        assertEquals("TEXT", SkillPackageService.resolveKind("empty-file", new byte[0]), "Empty files are treated as text");
    }

    @Test
    void resolveKindToleratesMultiByteCharacterTruncatedAtSniffWindowBoundary() {
        // The sniff window cuts a three-byte CJK character exactly at the boundary; valid text must not be misclassified as binary because of that
        byte[] head = new byte[8192];
        java.util.Arrays.fill(head, 0, 8191, (byte) 'a');
        head[8191] = (byte) 0xe4;

        assertEquals("TEXT", SkillPackageService.resolveKind("notes", head));
    }

    @Test
    void resolveKindRejectsInvalidUtf8ForUnknownExtension() {
        byte[] head = new byte[]{'a', 'b', (byte) 0xc3, 0x28};

        assertEquals("BINARY", SkillPackageService.resolveKind("notes", head));
    }

    // ------------------------------------------------------------------
    // QA-B1: tar.gz with the same resource guards and entry shapes as zip
    // ------------------------------------------------------------------

    @Test
    void listPackageFilesRejectsTooManyTarGzEntries() throws Exception {
        List<TarEntry> entries = new ArrayList<>();
        for (int i = 0; i < TOO_MANY_ENTRIES; i++) {
            entries.add(TarEntry.file("f" + i + ".txt", "x"));
        }
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", tarGzEntries(entries));

        BizException ex = assertThrows(BizException.class, () -> service.listPackageFiles(skill));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the limit of"), ex.getMessage());
    }

    @Test
    void readPackageFileRejectsTooManyTarGzEntries() throws Exception {
        List<TarEntry> entries = new ArrayList<>();
        for (int i = 0; i < TOO_MANY_ENTRIES; i++) {
            entries.add(TarEntry.file("f" + i + ".txt", "x"));
        }
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", tarGzEntries(entries));

        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "missing.txt"));
        assertTrue(ex.getMessage().contains("exceeds the limit of"), ex.getMessage());
    }

    @Test
    void listPackageFilesRejectsTarGzEntryDeclaringOversizedInflatedContent() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.declared("SKILL.md", SkillPackageService.MAX_PACKAGE_SIZE + 1L, text("# s"))));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        BizException ex = assertThrows(BizException.class, () -> service.listPackageFiles(skill));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the 100MB limit"), ex.getMessage());
        assertEquals("The unpacked skill package exceeds the 100MB limit", com.aliyun.autowonder.common.i18n.SystemMessages.render(ex.getMessageKey(),ex.getMessageArgs(),ex.getMessage(),java.util.Locale.US));
    }

    @Test
    void listPackageFilesRejectsTarGzEntryWithNegativeDeclaredSize() throws Exception {
        // The size field is written as "-1": octal parsing yields a negative number, which must be rejected before consuming the payload
        byte[] bytes = tarGzEntries(List.of(TarEntry.rawSize("SKILL.md", "-1", text("# s"))));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
    }

    @Test
    void readPackageFileRejectsTarGzEntryWithOutOfRangeDeclaredSize() throws Exception {
        // The two fixtures must use different refs: sharing OSS_REF would let the second when(storage.get(...)) silently override the first, and both assertions would read the same package and falsely pass
        String oversizedRef = "skills/10002/oversized.tar.gz";
        String negativeRef = "skills/10002/negative.tar.gz";
        SkillVO oversized = ossZipSkill(oversizedRef, "custom-skill.tar.gz", tarGzEntries(List.of(
                TarEntry.declared("SKILL.md", SkillPackageService.MAX_PACKAGE_SIZE + 1L, text("# s")))));
        SkillVO negative = ossZipSkill(negativeRef, "custom-skill.tar.gz", tarGzEntries(List.of(
                TarEntry.rawSize("SKILL.md", "-1", text("# s")))));

        // invalid() carries no custom message, so the exceptions thrown by the two fixtures are indistinguishable; only verify can prove each read its own package
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(oversized, "SKILL.md")).getCode());
        verify(storage).get(oversizedRef);
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(negative, "SKILL.md")).getCode());
        verify(storage).get(negativeRef);
    }

    @Test
    void listPackageFilesRejectsTarGzSymlinkEntries() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.symlink("etc/passwd"), TarEntry.file("SKILL.md", "# s")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
    }

    @Test
    void readPackageFileRejectsTarGzSymlinkEntries() throws Exception {
        // The symlink is placed before the target: the reader must abort before reaching the target and must not follow the link
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.symlink("etc/passwd"), TarEntry.file("SKILL.md", "# s")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
    }

    @Test
    void listPackageFilesKeepsExplicitTarGzDirectoryEntriesWithoutDuplicating() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.directory("references"),
                TarEntry.file("references/guide.md", "Reference documentation"),
                TarEntry.file("SKILL.md", "# s")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageFilesVO vo = service.listPackageFiles(skill);

        Map<String, SkillPackageFileVO> byPath = index(vo.getFiles());
        assertDir(byPath, "references");
        assertEquals(3, vo.getFiles().size());
        assertEquals(1, vo.getFiles().stream().filter(f -> "references".equals(f.getPath())).count(),
                "Explicit directory entries and implicitly filled-in directories must not duplicate");
    }

    @Test
    void readPackageFileSkipsTarGzDirectoryEntries() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.directory("references"),
                TarEntry.file("references/guide.md", "Reference documentation")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "references/guide.md");

        assertEquals("Reference documentation", vo.getContent());
    }

    @Test
    void readPackageFileReadsNonFirstTarGzEntryAcrossPaddingBoundaries() throws Exception {
        // The three lengths 1 / 513 / 1023 bytes cover the three boundary cases of 512-byte alignment padding, verifying the skip logic stays aligned
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.file("a.txt", "A"),
                TarEntry.file("b.txt", "B".repeat(513)),
                TarEntry.file("c.txt", "C".repeat(1023)),
                TarEntry.file("references/target.md", "# Target file\n")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "references/target.md");

        assertEquals("# Target file\n", vo.getContent());
        assertEquals("references/target.md", vo.getPath());
        assertEquals("target.md", vo.getFileName());
        verify(storage, times(1)).get(OSS_REF);
    }

    @Test
    void readPackageFileRejectsMissingTarGzEntry() throws Exception {
        byte[] bytes = tarGzEntries(List.of(TarEntry.file("SKILL.md", "# s")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "nope.md"));
        assertTrue(ex.getMessage().contains("The package does not contain this file"), ex.getMessage());
    }

    @Test
    void listPackageFilesSniffsUnknownExtensionEntriesInTarGz() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.file("notes", "Plain text without an extension"),
                TarEntry.file("bin/tool", new byte[]{0x7f, 'E', 'L', 'F', 0x00, 0x01}),
                TarEntry.file("empty", new byte[0])));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        Map<String, SkillPackageFileVO> byPath = index(service.listPackageFiles(skill).getFiles());

        assertEquals("TEXT", byPath.get("notes").getKind());
        assertEquals("BINARY", byPath.get("bin/tool").getKind());
        assertEquals("TEXT", byPath.get("empty").getKind());
        assertEquals(0L, byPath.get("empty").getSize().longValue());
        assertDir(byPath, "bin");
    }

    // ------------------------------------------------------------------
    // QA-B2 / QA-B3: malformed packages and paths that normalize to empty
    // ------------------------------------------------------------------

    @Test
    void readApisRejectEncryptedZipBytes() throws Exception {
        byte[] bytes = encryptedZip(zip(Map.of("SKILL.md", text("# s"))));
        SkillVO skill = ossZipSkill("custom-skill.zip", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
    }

    @Test
    void readApisRejectNonGzipBytesNamedTarGz() {
        byte[] bytes = new byte[]{0x50, 0x4b, 0x03, 0x04};
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
    }

    @Test
    void readPackageFileRejectsTarGzEntryWhosePayloadIsShorterThanDeclared() throws Exception {
        // Declares 4096 but actually has only 4 bytes; the remaining 1536 bytes in the stream are not enough to fill it
        byte[] bytes = tarGzEntries(List.of(TarEntry.declared("SKILL.md", 4096L, text("# s"))));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
    }

    @Test
    void listPackageFilesSkipsEntriesWhoseNormalizedPathIsEmpty() throws Exception {
        ByteArrayOutputStream zipBaos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(zipBaos)) {
            putZipEntry(zos, "./", new byte[0]);
            putZipEntry(zos, "SKILL.md", text("# s"));
        }
        SkillPackageFilesVO zipVo = service.listPackageFiles(ossZipSkill("custom-skill.zip", zipBaos.toByteArray()));
        assertFalse(index(zipVo.getFiles()).containsKey(""), "Empty-path entries must not enter the listing");
        assertEquals(1, zipVo.getFiles().size());

        byte[] tarBytes = tarGzEntries(List.of(TarEntry.directory("./"), TarEntry.file("SKILL.md", "# s")));
        SkillPackageFilesVO tarVo = service.listPackageFiles(ossZipSkill("custom-skill.tar.gz", tarBytes));
        assertFalse(index(tarVo.getFiles()).containsKey(""), "Empty-path entries must not enter the listing");
        assertEquals(1, tarVo.getFiles().size());
    }

    @Test
    void readPackageFileRejectsPathsThatNormalizeToEmptyBeforeTouchingStorage() throws Exception {
        SkillVO skill = ossZipSkill("custom-skill.zip", zip(Map.of("SKILL.md", text("# s"))));

        for (String path : List.of("./", "././", " ./ ")) {
            BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, path),
                    "Path should be rejected: " + path);
            assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        }
        // Normalizing to empty is also an invalid path and must not trigger an OSS source fetch
        verify(storage, never()).get(any());
    }

    // ------------------------------------------------------------------
    // QA-B4 / QA-B5: control-byte classification and format magic-number fallback
    // ------------------------------------------------------------------

    @Test
    void resolveKindClassifiesControlBytesForUnknownExtensions() {
        for (int control : new int[]{0x01, 0x08, 0x0e, 0x11, 0x1f}) {
            assertEquals("BINARY", SkillPackageService.resolveKind("notes", new byte[]{'a', (byte) control}),
                    "Control byte 0x" + Integer.toHexString(control) + " should be classified as binary");
        }
        for (int allowed : new int[]{0x09, 0x0a, 0x0d, 0x1b}) {
            assertEquals("TEXT", SkillPackageService.resolveKind("notes", new byte[]{'a', (byte) allowed}),
                    "Whitelisted control byte 0x" + Integer.toHexString(allowed) + " should be classified as text");
        }
        assertEquals("TEXT", SkillPackageService.resolveKind("notes", null), "Treated as text when there is no sniff window");
    }

    @Test
    void loadPackageFallsBackToZipWhenMagicIsNotGzip() throws Exception {
        byte[] bytes = zip(Map.of("SKILL.md", text("# s")));
        SkillVO skill = ossZipSkill("custom-skill", bytes);

        SkillPackageService.PackageDownload download = service.loadPackage(skill);

        assertEquals("zip", download.format());
        assertArrayEquals(bytes, download.bytes());
    }

    @Test
    void loadPackageDetectsFormatByMagicWhenPackageFileNameMissing() throws Exception {
        byte[] tarBytes = tarGz(Map.of("SKILL.md", "# s"));
        byte[] zipBytes = zip(Map.of("SKILL.md", text("# s")));

        for (String fileName : new String[]{null, "  "}) {
            // When the ref's last segment is empty, the fallback file name is also blank; the format can only be detected by magic number
            assertEquals("tar.gz", service.loadPackage(
                    ossZipSkill(REF_WITHOUT_NAME, fileName, tarBytes)).format(), "fileName=" + fileName);
            assertEquals("zip", service.loadPackage(
                    ossZipSkill(REF_WITHOUT_NAME, fileName, zipBytes)).format(), "fileName=" + fileName);
        }
    }

    @Test
    void loadPackageTreatsUndersizedBytesAsZipWithoutThrowing() {
        for (byte[] bytes : new byte[][]{{0x50}, {0x1f, 0x00}, {0x00, (byte) 0x8b}}) {
            SkillVO skill = ossZipSkill("custom-skill", bytes);
            assertEquals("zip", service.loadPackage(skill).format(), "Must not throw when the magic number is shorter than two bytes");
        }
    }

    // ------------------------------------------------------------------
    // QA-B6: precondition guards
    // ------------------------------------------------------------------

    @Test
    void readApisRejectNullSkill() {
        assertNoPackage(null);
        verify(storage, never()).get(any());
    }

    @Test
    void readApisRejectStoredObjectLargerThanLimit() {
        byte[] bytes = new byte[(int) SkillPackageService.MAX_PACKAGE_SIZE + 1];
        SkillVO skill = new SkillVO();
        skill.setId(12L);
        skill.setSourceType("OSS_ZIP");
        skill.setPackageOssRef(OSS_REF);
        skill.setPackageFileName("custom-skill.zip");
        when(storage.get(OSS_REF)).thenReturn(bytes);

        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.listPackageFiles(skill)).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getCode());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),
                assertThrows(BizException.class, () -> service.loadPackage(skill)).getCode());
    }

    // ------------------------------------------------------------------
    // QA-N1: miscellaneous zip-side gaps; CR NB-3: global inflation limit on the read path
    // ------------------------------------------------------------------

    @Test
    void readPackageFileSkipsExplicitZipDirectoryEntries() throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            putZipEntry(zos, "references/", new byte[0]);
            putZipEntry(zos, "references/guide.md", text("Reference documentation"));
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", baos.toByteArray());

        SkillPackageFileContentVO vo = service.readPackageFile(skill, "references/guide.md");

        assertEquals("Reference documentation", vo.getContent());
    }

    @Test
    void addDirectoryIgnoresNullAndEmptyPaths() {
        List<SkillPackageFileVO> files = new ArrayList<>();
        Set<String> listed = new LinkedHashSet<>();

        SkillPackageService.addDirectory(files, listed, null);
        SkillPackageService.addDirectory(files, listed, "");
        assertTrue(files.isEmpty(), "Empty directory paths should not produce records");
        assertTrue(listed.isEmpty());

        SkillPackageService.addDirectory(files, listed, "a/b");
        assertEquals(List.of("a", "a/b"), paths(files));

        // Already-registered ancestors are not produced again; only the newly added level is filled in
        SkillPackageService.addDirectory(files, listed, "a/b/c");
        assertEquals(List.of("a", "a/b", "a/b/c"), paths(files));
        assertTrue(files.stream().allMatch(SkillPackageFileVO::getDir));
        assertTrue(files.stream().allMatch(f -> "DIR".equals(f.getKind())));
    }

    @Test
    void readPackageFileRejectsZipWhoseSkippedEntriesExceedInflatedLimit() throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            putZipEntry(zos, "SKILL.md", text("# s"));
            putZipZeros(zos, "assets/large.bin", SkillPackageService.MAX_PACKAGE_SIZE + 1L);
            putZipEntry(zos, "target.txt", text("target"));
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", baos.toByteArray());

        // The target comes after a skipped oversized entry: the skip path must also count toward the global inflated total
        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "target.txt"));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the 100MB limit"), ex.getMessage());
        assertEquals("The unpacked skill package exceeds the 100MB limit", com.aliyun.autowonder.common.i18n.SystemMessages.render(ex.getMessageKey(),ex.getMessageArgs(),ex.getMessage(),java.util.Locale.US));
    }

    @Test
    void readPackageFileRejectsZipWhenTargetEntryPushesTotalOverInflatedLimit() throws Exception {
        // Each takes 3/5 of the global limit: neither entry alone triggers readEntryBytes's limit; only the sum exceeds the global limit
        long share = SkillPackageService.MAX_PACKAGE_SIZE * 3 / 5;
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            putZipZeros(zos, "assets/skipped.bin", share);
            putZipZeros(zos, "target.txt", share);
        }
        SkillVO skill = ossZipSkill("custom-skill.zip", baos.toByteArray());

        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "target.txt"));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the 100MB limit"), ex.getMessage());
        assertEquals("The unpacked skill package exceeds the 100MB limit", com.aliyun.autowonder.common.i18n.SystemMessages.render(ex.getMessageKey(),ex.getMessageArgs(),ex.getMessage(),java.util.Locale.US));
    }

    /** Write a zero-filled entry in chunks: building a hundred-MB fixture does not require allocating an equally large array. */
    private static void putZipZeros(ZipOutputStream zos, String name, long size) throws Exception {
        zos.putNextEntry(new ZipEntry(name));
        byte[] chunk = new byte[8192];
        long remaining = size;
        while (remaining > 0) {
            int len = (int) Math.min(chunk.length, remaining);
            zos.write(chunk, 0, len);
            remaining -= len;
        }
        zos.closeEntry();
    }

    @Test
    void readPackageFileRejectsTarGzWhoseSkippedEntriesExceedInflatedLimit() throws Exception {
        byte[] bytes = tarGzEntries(List.of(
                TarEntry.file("a.txt", "A"),
                TarEntry.declared("b.bin", SkillPackageService.MAX_PACKAGE_SIZE, text("B")),
                TarEntry.file("target.txt", "target")));
        SkillVO skill = ossZipSkill("custom-skill.tar.gz", bytes);

        BizException ex = assertThrows(BizException.class, () -> service.readPackageFile(skill, "target.txt"));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("exceeds the 100MB limit"), ex.getMessage());
        assertEquals("The unpacked skill package exceeds the 100MB limit", com.aliyun.autowonder.common.i18n.SystemMessages.render(ex.getMessageKey(),ex.getMessageArgs(),ex.getMessage(),java.util.Locale.US));
    }

    private static List<String> paths(List<SkillPackageFileVO> files) {
        return files.stream().map(SkillPackageFileVO::getPath).collect(Collectors.toList());
    }

    // ------------------------------------------------------------------
    // fixtures
    // ------------------------------------------------------------------

    private void assertNoPackage(SkillVO skill) {
        BizException files = assertThrows(BizException.class, () -> service.listPackageFiles(skill));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), files.getCode());
        assertEquals("This skill has no uploaded package", files.getMessage());

        assertEquals("This skill has no uploaded package",
                assertThrows(BizException.class, () -> service.readPackageFile(skill, "SKILL.md")).getMessage());
        assertEquals("This skill has no uploaded package",
                assertThrows(BizException.class, () -> service.loadPackage(skill)).getMessage());
    }

    private SkillVO ossZipSkill(String fileName, byte[] bytes) {
        return ossZipSkill(OSS_REF, fileName, bytes);
    }

    private SkillVO ossZipSkill(String ossRef, String fileName, byte[] bytes) {
        SkillVO skill = new SkillVO();
        skill.setId(7L);
        skill.setType("SKILL");
        skill.setName("custom-skill");
        skill.setSourceType("OSS_ZIP");
        skill.setPackageOssRef(ossRef);
        skill.setPackageFileName(fileName);
        skill.setPackageSize((long) bytes.length);
        when(storage.get(ossRef)).thenReturn(bytes);
        return skill;
    }

    private static void assertDir(Map<String, SkillPackageFileVO> byPath, String path) {
        SkillPackageFileVO dir = byPath.get(path);
        assertNotNull(dir, "Missing directory record: " + path);
        assertTrue(dir.getDir());
        assertEquals("DIR", dir.getKind());
        assertEquals(0L, dir.getSize().longValue());
        assertEquals(path.substring(path.lastIndexOf('/') + 1), dir.getName());
    }

    private static Map<String, SkillPackageFileVO> index(List<SkillPackageFileVO> files) {
        return files.stream().collect(Collectors.toMap(
                SkillPackageFileVO::getPath, Function.identity(), (a, b) -> a, LinkedHashMap::new));
    }

    private static byte[] text(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }

    /** PNG magic number + some non-printable bytes: classified as binary both by extension and by sniffing. */
    private static byte[] binary() {
        return new byte[]{(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02};
    }

    private static byte[] zip(Map<String, byte[]> entries) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
                putZipEntry(zos, entry.getKey(), entry.getValue());
            }
        }
        return baos.toByteArray();
    }

    private static void putZipEntry(ZipOutputStream zos, String name, byte[] content) throws Exception {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(content);
        zos.closeEntry();
    }

    private static byte[] tarGz(Map<String, String> entries) throws Exception {
        List<TarEntry> list = new ArrayList<>(entries.size());
        for (Map.Entry<String, String> entry : entries.entrySet()) {
            list.add(TarEntry.file(entry.getKey(), entry.getValue()));
        }
        return tarGzEntries(list);
    }

    private static byte[] tarGzEntries(List<TarEntry> entries) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (GZIPOutputStream gos = new GZIPOutputStream(baos)) {
            for (TarEntry entry : entries) {
                byte[] header = new byte[512];
                writeTarString(header, 0, 100, entry.name);
                writeTarString(header, 100, 8, "0000777");
                writeTarString(header, 108, 8, "0000000");
                writeTarString(header, 116, 8, "0000000");
                writeTarString(header, 124, 12, entry.sizeField);
                writeTarString(header, 136, 12, "00000000000");
                for (int i = 148; i < 156; i++) {
                    header[i] = ' ';
                }
                header[156] = (byte) entry.type;
                writeTarString(header, 257, 6, "ustar");
                int checksum = 0;
                for (byte value : header) {
                    checksum += value & 0xff;
                }
                writeTarString(header, 148, 8, String.format("%06o ", checksum));
                gos.write(header);
                gos.write(entry.content);
                gos.write(new byte[(int) ((512 - (entry.content.length % 512)) % 512)]);
            }
            gos.write(new byte[1024]);
        }
        return baos.toByteArray();
    }

    private static void writeTarString(byte[] header, int offset, int length, String value) {
        byte[] bytes = value.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(bytes, 0, header, offset, Math.min(bytes.length, length));
    }

    /** PAX record format "%d key=value\n"; %d is the UTF-8 byte length of the whole record including itself. */
    private static byte[] paxRecords(Map<String, String> records) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : records.entrySet()) {
            int valueBytes = (e.getKey() + "=" + e.getValue()).getBytes(StandardCharsets.UTF_8).length;
            String record = null;
            int digits = 1;
            while (record == null) {
                int total = digits + 1 + valueBytes + 1;
                if (String.valueOf(total).length() == digits) {
                    record = total + " " + e.getKey() + "=" + e.getValue() + "\n";
                } else {
                    digits = String.valueOf(total).length();
                }
            }
            sb.append(record);
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** Set the zip general-purpose flag to "encrypted"; ZipInputStream then deterministically throws ZipException. */
    private static byte[] encryptedZip(byte[] zipBytes) {
        byte[] tampered = zipBytes.clone();
        tampered[6] = (byte) (tampered[6] | 0x01);
        return tampered;
    }

    /** tar entry description: allows a declared size inconsistent with the real payload, plus directory and symlink types, for building malformed packages. */
    private static final class TarEntry {
        private final String name;
        private final char type;
        private final String sizeField;
        private final byte[] content;

        private TarEntry(String name, char type, String sizeField, byte[] content) {
            this.name = name;
            this.type = type;
            this.sizeField = sizeField;
            this.content = content;
        }

        static TarEntry file(String name, String content) {
            return file(name, content.getBytes(StandardCharsets.UTF_8));
        }

        static TarEntry file(String name, byte[] content) {
            return new TarEntry(name, '0', octalSize(content.length), content);
        }

        static TarEntry directory(String name) {
            return new TarEntry(name, '5', octalSize(0), new byte[0]);
        }

        static TarEntry symlink(String name) {
            return new TarEntry(name, '2', octalSize(0), new byte[0]);
        }

        /** Declared size inconsistent with the real payload, for building over-limit and truncated packages. */
        static TarEntry declared(String name, long declaredSize, byte[] content) {
            return new TarEntry(name, '0', octalSize(declaredSize), content);
        }

        /** Write the raw text of the size field directly, for building malformed headers such as negative values that octal cannot express. */
        static TarEntry rawSize(String name, String sizeField, byte[] content) {
            return new TarEntry(name, '0', sizeField, content);
        }

        private static String octalSize(long size) {
            return String.format("%011o", size);
        }
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"missing,'The package does not contain this file: <raw>.txt','The package does not contain this file: <raw>.txt'", "binary,'This file does not support online preview','This file does not support online preview'", "package,'This skill has no uploaded package','This skill has no uploaded package'", "entries,'The skill package exceeds the limit of 500','The skill package exceeds the limit of 500 entries'"})
    void packageOwnedFailureKeepsRawArchiveContract(String branch, String raw, String en) throws Exception {
        Map<String,byte[]> entries = new LinkedHashMap<>(); entries.put("SKILL.md",text("# raw")); entries.put("binary.png",binary());
        if(branch.equals("entries")) for(int i=0;i<500;i++) entries.put("raw-"+i+".txt",text("raw"));
        SkillVO skill = branch.equals("package") ? new SkillVO() : ossZipSkill("raw.zip",zip(entries));
        BizException error = assertThrows(BizException.class, () -> {
            switch(branch) { case "missing" -> service.readPackageFile(skill,"<raw>.txt");
                case "binary" -> service.readPackageFile(skill,"binary.png"); default -> service.listPackageFiles(skill); }
        });
        assertEquals(raw,error.getMessage());assertEquals(BizException.class,error.getClass());assertNull(error.getCause());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),error.getCode());
        assertEquals(en,com.aliyun.autowonder.common.i18n.SystemMessages.render(error.getMessageKey(),error.getMessageArgs(),raw,java.util.Locale.US));
    }

}

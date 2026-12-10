package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.skill.dto.SkillPackageFileContentVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFileVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFilesVO;
import com.aliyun.autowonder.skill.dto.SkillPackageInspectVO;
import com.aliyun.autowonder.skill.dto.SkillVO;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.storage.OssProperties;
import com.aliyun.autowonder.storage.StoredObject;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.yaml.snakeyaml.Yaml;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import com.aliyun.autowonder.json.JSON;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.apache.commons.compress.utils.SeekableInMemoryByteChannel;

import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

@Service
public class SkillPackageService {

    static final String SOURCE_TYPE_OSS_ZIP = "OSS_ZIP";
    private static final String SKILL_TYPE = "SKILL";
    private static final String HOOK_TYPE = "HOOK";
    private static final int MAX_ENTRIES = 500;
    static final long MAX_PACKAGE_SIZE = 100L * 1024L * 1024L;
    private static final Set<String> DIRECT_PLUGIN_PROVIDERS = Set.of("claude", "qoder");
    private static final Set<String> HOOK_TRIGGERS = Set.of(
            "beforeRepoPrepare", "afterRepoPrepare", "beforeAgentStart", "afterAgentExit",
            "beforeStep", "afterStep", "beforeTool", "afterTool",
            "beforeCommit", "beforePush", "onFailure", "cleanup");

    static final String KIND_DIR = "DIR";
    public static final String KIND_TEXT = "TEXT";
    static final String KIND_IMAGE = "IMAGE";
    static final String KIND_BINARY = "BINARY";
    static final String FORMAT_ZIP = "zip";
    static final String FORMAT_TAR_GZ = "tar.gz";
    private static final int SNIFF_LIMIT = 8192;
    private static final Set<String> IMAGE_EXTENSIONS = Set.of(
            "png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp");
    private static final Set<String> TEXT_EXTENSIONS = Set.of(
            "md", "markdown", "mdx", "txt", "text", "log",
            "yaml", "yml", "json", "toml", "ini", "cfg", "conf", "properties", "env",
            "xml", "html", "htm", "css", "scss", "less", "csv", "tsv",
            "js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "svelte",
            "py", "rb", "sh", "bash", "zsh", "fish", "bat", "ps1",
            "java", "kt", "go", "rs", "c", "h", "cpp", "hpp", "cs", "php", "swift", "scala",
            "sql", "graphql", "proto", "gitignore", "gitattributes", "editorconfig");

    private final SkillDao skillDao;
    private final SkillService skillService;
    private final ObjectStorage storage;
    private final String bucket;

    @Autowired
    public SkillPackageService(SkillDao skillDao, SkillService skillService,
                               ObjectStorage storage, OssProperties ossProperties) {
        this(skillDao, skillService, storage, chooseBucket(ossProperties));
    }

    SkillPackageService(SkillDao skillDao, SkillService skillService,
                        ObjectStorage storage, String bucket) {
        this.skillDao = skillDao;
        this.skillService = skillService;
        this.storage = storage;
        this.bucket = bucket;
    }

    public SkillPackageInspectVO inspect(MultipartFile file) {
        ParsedPackage parsed = parse(file);
        return inspect(parsed);
    }

    public SkillPackageInspectVO inspect(String fileName, byte[] bytes) {
        return inspect(parse(fileName, bytes));
    }

    /** Directory contents use paths relative to the selected root, never server filesystem paths. */
    public byte[] packDirectory(Map<String, String> files) {
        if (files == null || files.isEmpty() || files.size() > MAX_ENTRIES) {
            throw invalid();
        }
        ByteArrayOutputStreamWithLimit output = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
        long totalSize = 0;
        try (ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
            // Stable order and timestamps preserve package hashes across retries.
            for (String path : files.keySet().stream().sorted().toList()) {
                validateEntryName(path);
                if (path.endsWith("/") || Arrays.stream(path.split("/", -1)).anyMatch(part -> part.isEmpty() || part.equals("."))) {
                    throw invalid();
                }
                String encoded = files.get(path);
                if (encoded == null || encoded.length() > 4 * ((MAX_PACKAGE_SIZE - totalSize + 2) / 3)) {
                    throw invalid();
                }
                byte[] bytes = Base64.getDecoder().decode(encoded);
                totalSize += bytes.length;
                if (totalSize > MAX_PACKAGE_SIZE) {
                    throw invalid();
                }
                ZipEntry entry = new ZipEntry(path);
                entry.setTime(0);
                zip.putNextEntry(entry);
                zip.write(bytes);
                zip.closeEntry();
            }
        } catch (IOException | IllegalArgumentException e) {
            throw invalid();
        }
        return output.toByteArray();
    }

    public UploadedPackage uploadMcpPackage(String fileName, byte[] bytes, String type, String name,
                                            String description, List<String> providers,
                                            String expectedMd5, long tenantId) {
        String normalizedType = normalizePackageType(type);
        ParsedPackage parsed = parseByType(normalizedType, fileName, bytes, name, description);
        verifyDigest(bytes, expectedMd5);
        String sha256 = digest(parsed.bytes, "SHA-256");
        StoredObject stored = storage.put(bucket,
                "t/" + tenantId + "/skills/packages/" + sha256 + "/" + parsed.fileName, parsed.bytes);
        return new UploadedPackage(stored.getOssRef(), parsed.fileName, stored.getSize(), stored.getMd5(),
                sha256, normalizedType, parsed.name, parsed.description);
    }

    @Transactional
    public SkillVO createFromUploadedPackage(String packageOssRef, String type, String name, String description,
                                             List<String> providers, String expectedMd5, String idempotencyKey,
                                             long tenantId, long userId) {
        PackageBytes packageBytes = loadUploadedPackage(packageOssRef, expectedMd5);
        return createFromPackageBytes(packageBytes.fileName, packageBytes.bytes, type, name, description, providers,
                tenantId, userId, idempotencyKey);
    }

    @Transactional
    public SkillVO updateUploadedPackage(long id, String packageOssRef, String name, String description,
                                         List<String> providers, String expectedMd5, String idempotencyKey,
                                         long tenantId, long userId) {
        PackageBytes packageBytes = loadUploadedPackage(packageOssRef, expectedMd5);
        return updatePackageBytes(id, packageBytes.fileName, packageBytes.bytes, name, description, providers,
                tenantId, userId, idempotencyKey);
    }

    @Transactional
    public SkillVO createFromPackage(MultipartFile file, String type, String name, String description,
                                     List<String> providers, long tenantId, long userId) {
        try {
            return createFromPackageBytes(file == null ? null : file.getOriginalFilename(),
                    file == null ? null : file.getBytes(), type, name, description, providers,
                    tenantId, userId, null);
        } catch (IOException e) {
            throw invalid();
        }
    }

    SkillVO createFromPackage(MultipartFile file, long tenantId, long userId) {
        return createFromPackage(file, SKILL_TYPE, null, null, null, tenantId, userId);
    }

    @Transactional
    public SkillVO updatePackage(long id, MultipartFile file, String name, String description,
                                 List<String> providers, long tenantId, long userId) {
        try {
            return updatePackageBytes(id, file == null ? null : file.getOriginalFilename(),
                    file == null ? null : file.getBytes(), name, description, providers, tenantId, userId, null);
        } catch (IOException e) {
            throw invalid();
        }
    }

    SkillVO updatePackage(long id, MultipartFile file, long tenantId, long userId) {
        return updatePackage(id, file, null, null, null, tenantId, userId);
    }

    /**
     * Read-only listing of the entries inside a skill package (implicit directories are filled in automatically).
     * The whole package is fetched from object storage and parsed as a stream in real time: no disk writes, no database
     * writes, no caching, so legacy skills uploaded before this capability existed are equally queryable.
     *
     * Does not reuse parse()/parseByType(): that path mandates a root SKILL.md, which PLUGIN and HOOK packages do not satisfy.
     * Only the low-level zip / tar.gz iteration and the same resource guards as the upload side are reused here.
     */
    public SkillPackageFilesVO listPackageFiles(SkillVO skill) {
        PackageRef ref = packageRef(skill);
        List<SkillPackageFileVO> files = ".tar.gz".equals(ref.suffix())
                ? listTarGzEntries(ref.bytes())
                : listZipEntries(ref.bytes());
        return new SkillPackageFilesVO(files, format(ref.suffix()));
    }

    /** Read-only access to the full content of a single text file in the package; only the matched entry is expanded, all others are skipped without inflating. */
    public SkillPackageFileContentVO readPackageFile(SkillVO skill, String path) {
        // Validate the path before fetching from the source: an invalid path must not trigger any OSS read
        String target = normalizeRequestedPath(path);
        PackageRef ref = packageRef(skill);
        byte[] content = ".tar.gz".equals(ref.suffix())
                ? readTarGzEntry(ref.bytes(), target)
                : readZipEntry(ref.bytes(), target);
        if (content == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.package_file_missing", new Object[]{target}, "The package does not contain this file: " + target);
        }
        if (!KIND_TEXT.equals(resolveKind(target, sniffWindow(content)))) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.package_preview_unsupported", new Object[]{}, "This file does not support online preview");
        }
        return new SkillPackageFileContentVO(target, entryName(target), decodeUtf8(content));
    }

    /** Fetch the raw skill package bytes so the download endpoint can serve them in the original format (zip / tar.gz). */
    public PackageDownload loadPackage(SkillVO skill) {
        PackageRef ref = packageRef(skill);
        return new PackageDownload(ref.fileName(), format(ref.suffix()), ref.bytes());
    }

    private PackageRef packageRef(SkillVO skill) {
        if (skill == null || !SOURCE_TYPE_OSS_ZIP.equals(skill.getSourceType())
                || skill.getPackageOssRef() == null || skill.getPackageOssRef().isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.package_missing", new Object[]{}, "This skill has no uploaded package");
        }
        String ossRef = skill.getPackageOssRef().trim();
        byte[] bytes = storage.get(ossRef);
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_PACKAGE_SIZE) {
            throw invalid();
        }
        String fileName = skill.getPackageFileName() == null || skill.getPackageFileName().isBlank()
                ? fileNameFromRef(ossRef) : skill.getPackageFileName().trim();
        return new PackageRef(ossRef, fileName, resolveSuffix(fileName, bytes), bytes);
    }

    private List<SkillPackageFileVO> listZipEntries(byte[] bytes) {
        List<SkillPackageFileVO> files = new ArrayList<>();
        Set<String> listed = new LinkedHashSet<>();
        int entries = 0;
        long inflatedSize = 0;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (++entries > MAX_ENTRIES) {
                    throw tooManyEntries();
                }
                validateEntryName(entry.getName());
                String path = normalizeEntryPath(entry.getName());
                if (path.isEmpty()) {
                    continue;
                }
                if (entry.isDirectory()) {
                    addDirectory(files, listed, path);
                    continue;
                }
                boolean sniff = kindByExtension(path) == null;
                byte[] head = null;
                long size = 0;
                int read;
                while ((read = zis.read(buffer)) >= 0) {
                    if (sniff && size < SNIFF_LIMIT) {
                        head = concat(head, buffer, (int) Math.min(read, SNIFF_LIMIT - size));
                    }
                    size += read;
                    inflatedSize += read;
                    if (inflatedSize > MAX_PACKAGE_SIZE) {
                        throw tooLarge();
                    }
                }
                addDirectory(files, listed, parentPath(path));
                files.add(new SkillPackageFileVO(path, entryName(path), false, size, resolveKind(path, head)));
                listed.add(path);
            }
        } catch (IOException e) {
            throw invalid();
        }
        return files;
    }

    private List<SkillPackageFileVO> listTarGzEntries(byte[] bytes) {
        List<SkillPackageFileVO> files = new ArrayList<>();
        Set<String> listed = new LinkedHashSet<>();
        try (TarArchiveInputStream tin = tarInputStream(bytes)) {
            TarScan scan = new TarScan(tin);
            TarArchiveEntry entry;
            while ((entry = tin.getNextTarEntry()) != null) {
                scan.countEntry();
                String path = normalizeEntryPath(safeTarName(entry));
                byte[] head = null;
                if (!entry.isDirectory()) {
                    byte[] content = scan.payload(entry.getSize());
                    if (!path.isEmpty() && kindByExtension(path) == null) {
                        head = java.util.Arrays.copyOf(content, (int) Math.min(content.length, SNIFF_LIMIT));
                    }
                } else if (entry.getSize() > 0) {
                    // A malformed directory entry declares a payload: consume it, otherwise subsequent headers would be misaligned
                    scan.payload(entry.getSize());
                }
                // Entries whose name normalizes to empty have already consumed their payload; drop them
                if (path.isEmpty()) {
                    continue;
                }
                if (entry.isDirectory()) {
                    addDirectory(files, listed, path);
                    continue;
                }
                addDirectory(files, listed, parentPath(path));
                files.add(new SkillPackageFileVO(path, entryName(path), false, entry.getSize(), resolveKind(path, head)));
                listed.add(path);
            }
        } catch (IOException | ArithmeticException e) {
            throw invalid();
        }
        return files;
    }
    private byte[] readZipEntry(byte[] bytes, String targetPath) {
        int entries = 0;
        long inflatedSize = 0;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (++entries > MAX_ENTRIES) {
                    throw tooManyEntries();
                }
                validateEntryName(entry.getName());
                if (entry.isDirectory()) {
                    continue;
                }
                if (normalizeEntryPath(entry.getName()).equals(targetPath)) {
                    byte[] content = readEntryBytes(zis);
                    if (inflatedSize + content.length > MAX_PACKAGE_SIZE) {
                        throw tooLarge();
                    }
                    return content;
                }
                // Skipped entries also count toward the inflated total: besides the per-entry limit, the same global guard as the listing path is needed
                int read;
                while ((read = zis.read(buffer)) >= 0) {
                    inflatedSize += read;
                    if (inflatedSize > MAX_PACKAGE_SIZE) {
                        throw tooLarge();
                    }
                }
            }
        } catch (IOException e) {
            throw invalid();
        }
        return null;
    }

    private byte[] readTarGzEntry(byte[] bytes, String targetPath) {
        try (TarArchiveInputStream tin = tarInputStream(bytes)) {
            TarScan scan = new TarScan(tin);
            TarArchiveEntry entry;
            while ((entry = tin.getNextTarEntry()) != null) {
                scan.countEntry();
                String name = safeTarName(entry);
                if (entry.isDirectory()) {
                    continue;
                }
                if (normalizeEntryPath(name).equals(targetPath)) {
                    return scan.payload(entry.getSize());
                }
                scan.payload(entry.getSize());
            }
        } catch (IOException | ArithmeticException e) {
            throw invalid();
        }
        return null;
    }
    static void addDirectory(List<SkillPackageFileVO> files, Set<String> listed, String dirPath) {
        if (dirPath == null || dirPath.isEmpty()) {
            return;
        }
        List<String> missing = new ArrayList<>();
        String current = dirPath;
        while (!current.isEmpty() && listed.add(current)) {
            missing.add(current);
            current = parentPath(current);
        }
        Collections.reverse(missing);
        for (String path : missing) {
            files.add(new SkillPackageFileVO(path, entryName(path), true, 0L, KIND_DIR));
        }
    }

    private static String parentPath(String path) {
        int index = path.lastIndexOf('/');
        return index < 0 ? "" : path.substring(0, index);
    }

    private static String entryName(String path) {
        int index = path.lastIndexOf('/');
        return index < 0 ? path : path.substring(index + 1);
    }

    private static String normalizeEntryPath(String name) {
        String path = name.trim();
        while (path.startsWith("./")) {
            path = path.substring(2);
        }
        while (path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return path;
    }

    /** First of the two path gates: apply the same entry-name rules as upload validation, rejecting .., absolute paths and backslashes. */
    private static String normalizeRequestedPath(String path) {
        validateEntryName(path);
        String normalized = normalizeEntryPath(path);
        if (normalized.isEmpty()) {
            throw invalid();
        }
        return normalized;
    }

    static String resolveKind(String path, byte[] head) {
        String byExtension = kindByExtension(path);
        return byExtension != null ? byExtension : (looksTextual(head) ? KIND_TEXT : KIND_BINARY);
    }

    private static String kindByExtension(String path) {
        String extension = extension(path);
        if (extension.isEmpty()) {
            return null;
        }
        if (IMAGE_EXTENSIONS.contains(extension)) {
            return KIND_IMAGE;
        }
        return TEXT_EXTENSIONS.contains(extension) ? KIND_TEXT : null;
    }

    private static String extension(String path) {
        String name = entryName(path).toLowerCase(Locale.ROOT);
        int index = name.lastIndexOf('.');
        if (index < 0) {
            return "";
        }
        // Dot files (e.g. .gitignore) have no "base.extension" structure; strip the leading dot and the remainder is the identifier
        return index == 0 ? name.substring(1) : name.substring(index + 1);
    }

    /** Sniff window cap: classification reads only the first SNIFF_LIMIT bytes, avoiding full scans of large files or equally sized CharBuffer allocations. */
    private static byte[] sniffWindow(byte[] content) {
        if (content.length <= SNIFF_LIMIT) {
            return content;
        }
        return Arrays.copyOf(content, SNIFF_LIMIT);
    }

    private static boolean looksTextual(byte[] head) {
        if (head == null || head.length == 0) {
            return true;
        }
        for (byte value : head) {
            int unsigned = value & 0xff;
            if (unsigned == 0) {
                return false;
            }
            if (unsigned < 0x09 || (unsigned > 0x0d && unsigned < 0x20 && unsigned != 0x1b)) {
                return false;
            }
        }
        return decodableAsUtf8(head);
    }

    private static boolean decodableAsUtf8(byte[] head) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        // endOfInput=false: the sniff window may cut a multi-byte character, so a trailing incomplete sequence returns UNDERFLOW instead of an error.
        // With the REPORT action, malformed sequences are reported via the return value rather than thrown; CoderResult must be checked.
        return !decoder.decode(ByteBuffer.wrap(head), CharBuffer.allocate(head.length + 1), false).isError();
    }

    /** Invalid bytes are replaced with U+FFFD by the String constructor, satisfying "must not fail the API". */
    private static String decodeUtf8(byte[] content) {
        return new String(content, StandardCharsets.UTF_8);
    }

    private static String format(String suffix) {
        return ".tar.gz".equals(suffix) ? FORMAT_TAR_GZ : FORMAT_ZIP;
    }

    private static String resolveSuffix(String fileName, byte[] bytes) {
        if (fileName != null && !fileName.isBlank()) {
            String normalized = fileName.trim().toLowerCase(Locale.ROOT);
            if (normalized.endsWith(".tar.gz")) {
                return ".tar.gz";
            }
            if (normalized.endsWith(".zip")) {
                return ".zip";
            }
        }
        // Legacy rows may have a missing packageFileName or an unusual suffix; fall back to magic-number detection
        return isGzip(bytes) ? ".tar.gz" : ".zip";
    }

    private static boolean isGzip(byte[] bytes) {
        return bytes.length >= 2 && (bytes[0] & 0xff) == 0x1f && (bytes[1] & 0xff) == 0x8b;
    }

    private static byte[] concat(byte[] head, byte[] buffer, int length) {
        byte[] existing = head == null ? new byte[0] : head;
        byte[] merged = new byte[existing.length + length];
        System.arraycopy(existing, 0, merged, 0, existing.length);
        System.arraycopy(buffer, 0, merged, existing.length, length);
        return merged;
    }

    private static BizException tooManyEntries() {
        return BizException.keyed(ErrorCode.PARAM_INVALID, "skill.package_entries_limit", new Object[]{MAX_ENTRIES}, "The skill package exceeds the limit of " + MAX_ENTRIES);
    }

    private static BizException tooLarge() {
        return BizException.keyed(ErrorCode.PARAM_INVALID, "skill.package_size_limit", new Object[]{}, "The unpacked skill package exceeds the 100MB limit");
    }

    private SkillVO createFromPackageBytes(String fileName, byte[] bytes, String type, String name, String description,
                                           List<String> providers, long tenantId, long userId,
                                           String idempotencyKey) {
        String normalizedType = normalizePackageType(type);
        ParsedPackage parsed = parseByType(normalizedType, fileName, bytes, name, description);
        SkillDO duplicate = skillDao.findByTypeAndName(tenantId, normalizedType, parsed.name);
        if (duplicate != null) {
            if (idempotencyKey != null && !idempotencyKey.isBlank()
                    && duplicate.getPackageMd5() != null
                    && duplicate.getPackageMd5().equalsIgnoreCase(digest(parsed.bytes, "MD5"))) {
                return skillService.get(duplicate.getId());
            }
            throw new BizException(ErrorCode.SKILL_DUPLICATE_NAME);
        }
        skillDao.releaseSoftDeletedName(tenantId, normalizedType, parsed.name);
        SkillDO skill = new SkillDO();
        skill.setTenantId(tenantId);
        skill.setType(normalizedType);
        skill.setName(parsed.name);
        skill.setDescription(parsed.description);
        skill.setSourceType(SOURCE_TYPE_OSS_ZIP);
        skill.setInstallSpec(installSpec(normalizedType, providers));
        skill.setCreatorId(userId);
        skill.setVersion(0);
        skillDao.insert(skill);
        StoredObject stored = putPackage(tenantId, skill.getId(), parsed.bytes);
        updatePackageRecord(skill.getId(), tenantId, normalizedType, providers, parsed, stored, 0, userId);
        return skillService.get(skill.getId());
    }

    private SkillVO updatePackageBytes(long id, String fileName, byte[] bytes, String name, String description,
                                       List<String> providers, long tenantId, long userId,
                                       String idempotencyKey) {
        SkillDO existing = skillDao.findById(id);
        if (existing == null || existing.getTenantId() == null || !existing.getTenantId().equals(tenantId)) {
            throw new BizException(ErrorCode.SKILL_NOT_FOUND);
        }
        String type = normalizePackageType(existing.getType());
        ParsedPackage parsed = parseByType(type, fileName, bytes, name, description);
        String packageMd5 = digest(parsed.bytes, "MD5");
        if (existing.getPackageMd5() != null && existing.getPackageMd5().equalsIgnoreCase(packageMd5)) {
            return skillService.get(id);
        }
        SkillDO duplicate = skillDao.findByTypeAndName(tenantId, type, parsed.name);
        if (duplicate != null && !duplicate.getId().equals(id)) {
            throw new BizException(ErrorCode.SKILL_DUPLICATE_NAME);
        }
        skillDao.releaseSoftDeletedName(tenantId, type, parsed.name);
        StoredObject stored = putPackage(tenantId, id, parsed.bytes);
        updatePackageRecord(id, tenantId, type, providers, parsed, stored, existing.getVersion(), userId);
        return skillService.get(id);
    }

    private SkillPackageInspectVO inspect(ParsedPackage parsed) {
        SkillPackageInspectVO vo = new SkillPackageInspectVO();
        vo.setName(parsed.name);
        vo.setDescription(parsed.description);
        vo.setFileName(parsed.fileName);
        vo.setPackageSize((long) parsed.bytes.length);
        return vo;
    }

    private void updatePackageRecord(Long id, long tenantId, String type, List<String> providers,
									 ParsedPackage parsed, StoredObject stored,
                                     Integer version, long userId) {
        int rows = skillDao.updatePackage(id, tenantId, type, installSpec(type, providers), parsed.name, parsed.description, SOURCE_TYPE_OSS_ZIP,
                stored.getOssRef(), parsed.fileName, stored.getSize(), stored.getMd5(), version, userId);
        if (rows == 0) {
            throw new BizException(ErrorCode.SKILL_VERSION_CONFLICT);
        }
    }

    private ParsedPackage parsePlugin(MultipartFile file, String name, String description) {
        try {
            return parsePlugin(file == null ? null : file.getOriginalFilename(),
                    file == null ? null : file.getBytes(), name, description);
        } catch (BizException e) {
            throw e;
        } catch (IOException e) {
            throw invalid();
        }
    }

    private ParsedPackage parsePlugin(String fileName, byte[] bytes, String name, String description) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_PACKAGE_SIZE
                || name == null || name.isBlank()) {
            throw invalid();
        }
        // PLUGIN packages are not unwrapped: the manifest location (e.g. .claude-plugin/plugin.json) is semantic,
        // and there is no root-file anchor to identify a true wrapper, so unwrapping would only break valid layouts.
        String suffix = packageSuffix(fileName);
        int files = ".tar.gz".equals(suffix) ? validateTarGz(bytes) : validateZip(bytes);
        if (files == 0) {
            throw invalid();
        }
        String normalizedName = name.trim();
        return new ParsedPackage(normalizedName, description == null ? "" : description.trim(),
                normalizedFileName(normalizedName, suffix), bytes);
    }

    private int validateZip(byte[] bytes) {
        int entries = 0;
        int files = 0;
        long inflatedSize = 0;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (++entries > MAX_ENTRIES) {
                    throw invalid();
                }
                validateEntryName(entry.getName());
                if (!entry.isDirectory()) {
                    files++;
                    int read;
                    while ((read = zis.read(buffer)) >= 0) {
                        inflatedSize += read;
                        if (inflatedSize > MAX_PACKAGE_SIZE) {
                            throw invalid();
                        }
                    }
                }
            }
        } catch (IOException e) {
            throw invalid();
        }
        return files;
    }

	private static String normalizePackageType(String type) {
		String value = type == null ? SKILL_TYPE : type.trim().toUpperCase();
		if (!SKILL_TYPE.equals(value) && !"PLUGIN".equals(value) && !HOOK_TYPE.equals(value)) { throw invalid(); }
		return value;
	}

	private static String installSpec(String type, List<String> providers) {
		if (SKILL_TYPE.equals(type) || HOOK_TYPE.equals(type)) {
            return JSON.toJSONString(Map.of("source", SOURCE_TYPE_OSS_ZIP));
        }
		if (providers == null || providers.isEmpty()) { throw invalid(); }
		List<String> normalized = providers.stream().map(value -> value.trim().toLowerCase(Locale.ROOT))
				.distinct().collect(Collectors.toList());
		if (normalized.isEmpty() || !DIRECT_PLUGIN_PROVIDERS.containsAll(normalized)) { throw invalid(); }
		return JSON.toJSONString(Map.of("source", SOURCE_TYPE_OSS_ZIP, "providers", normalized));
	}

    private StoredObject putPackage(long tenantId, long skillId, byte[] bytes) {
        String key = "t/" + tenantId + "/skills/" + skillId + "/skill.zip";
        return storage.put(bucket, key, bytes);
    }

    private ParsedPackage parse(MultipartFile file) {
        try {
            return parse(file == null ? null : file.getOriginalFilename(),
                    file == null ? null : file.getBytes());
        } catch (BizException e) {
            throw e;
        } catch (IOException e) {
            throw invalid();
        }
    }

    private ParsedPackage parse(String fileName, byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_PACKAGE_SIZE) {
            throw invalid();
        }
        bytes = normalizeWrappedArchive(fileName, bytes);
        String suffix = packageSuffix(fileName);
        String skillMd = ".tar.gz".equals(suffix) ? readRootSkillMdFromTarGz(bytes) : readRootSkillMd(bytes);
        SkillMetadata metadata = parseFrontmatter(skillMd);
        return new ParsedPackage(metadata.name, metadata.description, normalizedFileName(metadata.name, suffix), bytes);
    }

    private ParsedPackage parseByType(String type, String fileName, byte[] bytes,
                                      String name, String description) {
        if ("PLUGIN".equals(type)) {
            return parsePlugin(fileName, bytes, name, description);
        }
        if (HOOK_TYPE.equals(type)) {
            return parseHook(fileName, bytes, name, description);
        }
        return parse(fileName, bytes);
    }

    private ParsedPackage parseHook(String fileName, byte[] bytes, String requestedName, String description) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_PACKAGE_SIZE) {
            throw invalid();
        }
        String suffix = packageSuffix(fileName);
        if (!".zip".equals(suffix)) {
            throw invalid();
        }
        bytes = normalizeWrappedArchive(fileName, bytes);
        String hookYaml = readRootTextFromZip(bytes, "hook.yaml");
        HookMetadata metadata = parseHookMetadata(hookYaml);
        if (requestedName != null && !requestedName.isBlank()
                && !metadata.name.equals(requestedName.trim())) {
            throw invalid();
        }
        String normalizedDescription = description == null || description.isBlank()
                ? "Runtime lifecycle hook: " + metadata.trigger : description.trim();
        return new ParsedPackage(metadata.name, normalizedDescription,
                normalizedFileName(metadata.name, suffix), bytes);
    }

    private String readRootSkillMd(byte[] bytes) {
        return readRootTextFromZip(bytes, "SKILL.md");
    }

    private String readRootTextFromZip(byte[] bytes, String rootFileName) {
        int count = 0;
        long inflatedSize = 0;
        String rootText = null;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                count++;
                if (count > MAX_ENTRIES) {
                    throw invalid();
                }
                String name = entry.getName();
                validateEntryName(name);
                if (!entry.isDirectory()) {
                    ByteArrayOutputStreamWithLimit rootBytes = rootFileName.equals(name)
                            ? new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE) : null;
                    int read;
                    while ((read = zis.read(buffer)) >= 0) {
                        inflatedSize += read;
                        if (inflatedSize > MAX_PACKAGE_SIZE) {
                            throw invalid();
                        }
                        if (rootBytes != null) {
                            rootBytes.write(buffer, 0, read);
                        }
                    }
                    if (rootBytes != null) {
                        rootText = new String(rootBytes.toByteArray(), StandardCharsets.UTF_8);
                    }
                }
            }
        } catch (IOException e) {
            throw invalid();
        }
        if (rootText == null) {
            throw invalid();
        }
        return rootText;
    }

    /**
     * macOS right-click compress / zip -r pkg.zip dir/ wraps every entry in a single top-level directory.
     * On upload, strip that directory and repack into a canonical package before storing: dispatch validation
     * (TaskPackager), package-content preview and all other downstream consumers then see one shape without
     * individual compatibility handling; non-wrapped archives are returned unchanged.
     */
    private static byte[] normalizeWrappedArchive(String fileName, byte[] bytes) {
        String suffix = packageSuffix(fileName);
        return ".tar.gz".equals(suffix) ? normalizeWrappedTarGz(bytes) : normalizeWrappedZip(bytes);
    }

    private static byte[] normalizeWrappedZip(byte[] bytes) {
        Map<String, RepackEntry> files = new TreeMap<>();
        String wrapper = null;
        int entries = 0;
        long inflatedSize = 0;
        byte[] buffer = new byte[8192];
        // Unix file permissions (external attrs) exist only in the central directory and are unavailable when
        // streaming local headers, so ZipFile must be used for positioned reads; non-wrapped archives are returned unchanged at the first entry.
        try (ZipFile zip = new ZipFile(new SeekableInMemoryByteChannel(bytes))) {
            java.util.Enumeration<ZipArchiveEntry> cursor = zip.getEntries();
            while (cursor.hasMoreElements()) {
                ZipArchiveEntry entry = cursor.nextElement();
                if (++entries > MAX_ENTRIES) {
                    throw invalid();
                }
                String name = entry.getName();
                validateEntryName(name);
                String segment = firstSegment(name);
                if (segment == null || (wrapper != null && !wrapper.equals(segment))) {
                    return bytes;
                }
                wrapper = wrapper == null ? segment : wrapper;
                String stripped = name.substring(segment.length() + 1);
                boolean unix = entry.getPlatform() == ZipArchiveEntry.PLATFORM_UNIX && entry.getUnixMode() != 0;
                if (entry.isDirectory()) {
                    // Explicit directory entries (including empty directories) are kept; the wrapper's own entry ("demo/") becomes empty after unwrapping and is skipped.
                    if (!stripped.isEmpty()
                            && files.put(stripped, RepackEntry.dir(unix ? entry.getUnixMode() : 0755, unix)) != null) {
                        throw invalid();
                    }
                    continue;
                }
                ByteArrayOutputStreamWithLimit out = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
                // commons-compress ZipFile.getInputStream does not verify the CRC after reading (java.util.zip's
                // ZipInputStream does); compute it ourselves and compare against the central-directory value,
                // otherwise corrupted content would be repacked with a new "correct" checksum.
                java.util.zip.CRC32 crc = new java.util.zip.CRC32();
                try (java.io.InputStream in = zip.getInputStream(entry)) {
                    int read;
                    while ((read = in.read(buffer)) >= 0) {
                        inflatedSize += read;
                        if (inflatedSize > MAX_PACKAGE_SIZE) {
                            throw invalid();
                        }
                        out.write(buffer, 0, read);
                        crc.update(buffer, 0, read);
                    }
                }
                // Always compare the declared CRC: 0 is also a valid checksum (empty files, or non-empty files whose content happens to yield CRC32 = 0)
                if (entry.getCrc() != crc.getValue()) {
                    throw invalid();
                }
                if (files.put(stripped,
                        RepackEntry.file(out.toByteArray(), unix ? entry.getUnixMode() : 0644, unix)) != null) {
                    throw invalid();
                }
            }
        } catch (IOException | IllegalArgumentException e) {
            throw invalid();
        }
        if (wrapper == null || files.isEmpty()) {
            return bytes;
        }
        return repackZip(files);
    }

    private static byte[] repackZip(Map<String, RepackEntry> files) {
        ByteArrayOutputStreamWithLimit output = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
        try (ZipArchiveOutputStream zip = new ZipArchiveOutputStream(output)) {
            zip.setEncoding(StandardCharsets.UTF_8.name());
            for (Map.Entry<String, RepackEntry> entry : files.entrySet()) {
                RepackEntry value = entry.getValue();
                ZipArchiveEntry out = new ZipArchiveEntry(entry.getKey());
                out.setTime(0);
                out.setSize(value.directory() ? 0 : value.content().length);
                if (value.unixMode()) {
                    out.setUnixMode(value.mode());
                }
                zip.putArchiveEntry(out);
                if (!value.directory()) {
                    zip.write(value.content());
                }
                zip.closeArchiveEntry();
            }
            zip.finish();
        } catch (IOException | IllegalArgumentException e) {
            throw invalid();
        }
        return output.toByteArray();
    }

    private static byte[] normalizeWrappedTarGz(byte[] bytes) {
        Map<String, RepackEntry> files = new TreeMap<>();
        String wrapper = null;
        try (TarArchiveInputStream tin = tarInputStream(bytes)) {
            TarScan scan = new TarScan(tin);
            TarArchiveEntry entry;
            while ((entry = tin.getNextTarEntry()) != null) {
                scan.countEntry();
                String name = safeTarName(entry);
                String segment = firstSegment(name);
                if (segment == null || (wrapper != null && !wrapper.equals(segment))) {
                    return bytes;
                }
                wrapper = wrapper == null ? segment : wrapper;
                String stripped = name.substring(segment.length() + 1);
                if (stripped.isEmpty()) {
                    continue;
                }
                if (entry.isDirectory()) {
                    // Explicit directory entries (including empty directories) are kept with their permissions passed through; only the wrapper itself is removed
                    if (files.put(stripped, RepackEntry.dir(entry.getMode(), true)) != null) {
                        throw invalid();
                    }
                } else if (files.put(stripped,
                        RepackEntry.file(scan.payload(entry.getSize()), entry.getMode(), true)) != null) {
                    throw invalid();
                }
            }
        } catch (IOException | ArithmeticException e) {
            throw invalid();
        }
        if (wrapper == null || files.isEmpty()) {
            return bytes;
        }
        return repackTarGz(files);
    }
    /**
     * Repacked entry: files carry content and the original mode, directories (including empty ones) carry no content;
     * unixMode marks whether the mode came from the ZIP's Unix external attrs — non-Unix ZIPs get no permission bits written.
     */
    private record RepackEntry(byte[] content, int mode, boolean directory, boolean unixMode) {
        static RepackEntry file(byte[] content, int mode, boolean unixMode) {
            return new RepackEntry(content, mode, false, unixMode);
        }

        static RepackEntry dir(int mode, boolean unixMode) {
            return new RepackEntry(new byte[0], mode, true, unixMode);
        }
    }

    private static byte[] repackTarGz(Map<String, RepackEntry> files) {
        ByteArrayOutputStreamWithLimit output = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
        try (GZIPOutputStream gzip = new GZIPOutputStream(new NonClosingStream(output));
             TarArchiveOutputStream tout = new TarArchiveOutputStream(gzip)) {
            tout.setBigNumberMode(TarArchiveOutputStream.BIGNUMBER_POSIX);
            tout.setLongFileMode(TarArchiveOutputStream.LONGFILE_POSIX);
            for (Map.Entry<String, RepackEntry> entry : files.entrySet()) {
                RepackEntry value = entry.getValue();
                TarArchiveEntry out = new TarArchiveEntry(entry.getKey());
                out.setModTime(0);
                out.setMode(value.mode());
                if (!value.directory()) {
                    out.setSize(value.content().length);
                }
                tout.putArchiveEntry(out);
                if (!value.directory()) {
                    tout.write(value.content());
                }
                tout.closeArchiveEntry();
            }
            tout.finish();
        } catch (IOException | IllegalArgumentException e) {
            throw invalid();
        }
        return output.toByteArray();
    }

    /** TarArchiveOutputStream.close would close the underlying stream; here it is closed uniformly when the method returns. */
    private static final class NonClosingStream extends java.io.FilterOutputStream {
        private NonClosingStream(java.io.OutputStream out) {
            super(out);
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            out.write(b, off, len);
        }
    }

    private static String firstSegment(String name) {
        int slash = name.indexOf('/');
        return slash < 0 ? null : name.substring(0, slash);
    }

    private String readRootSkillMdFromTarGz(byte[] bytes) {
        return readRootTextFromTarGz(bytes, "SKILL.md");
    }

    private String readRootTextFromTarGz(byte[] bytes, String rootFileName) {
        TarGzReadResult result = readTarGz(bytes, rootFileName);
        if (result.rootText == null) {
            throw invalid();
        }
        return result.rootText;
    }

    private int validateTarGz(byte[] bytes) {
        return readTarGz(bytes, null).files;
    }

    private TarGzReadResult readTarGz(byte[] bytes, String rootFileName) {
        int files = 0;
        String rootText = null;
        try (TarArchiveInputStream tin = tarInputStream(bytes)) {
            TarScan scan = new TarScan(tin);
            TarArchiveEntry entry;
            while ((entry = tin.getNextTarEntry()) != null) {
                scan.countEntry();
                String name = safeTarName(entry);
                if (entry.isDirectory()) {
                    continue;
                }
                files++;
                if (name.equals(rootFileName)) {
                    rootText = new String(scan.payload(entry.getSize()), StandardCharsets.UTF_8);
                } else {
                    scan.payload(entry.getSize());
                }
            }
        } catch (IOException | ArithmeticException e) {
            throw invalid();
        }
        return new TarGzReadResult(files, rootText);
    }

    /**
     * tar read stream: all three safety boundaries live here, because only this layer sees the physical record boundaries.
     * 1) The GZIP inflated-total limit includes PAX/GNU extension metadata consumed internally by the library
     *    (guards against "small compressed input, declared over 100MB" expansion);
     * 2) Header-record counting (readRecord is only called on the header-read path; payloads go through read()):
     *    every physical header record — including PAX/GNU extension headers — counts as one entry, preventing small
     *    metadata chains from triggering the library's deep-recursion StackOverflow;
     * 3) PAX x header path/linkpath records are validated on their raw values: when the library applies a PAX path,
     *    setName strips leading slashes, so validating getName() cannot see the original absolute path — the payload must be intercepted and checked.
     */
    /**
     * tar read stream: all three safety boundaries live in this layer, because only it sees the physical record boundaries.
     * 1) The GZIP inflated-total limit includes extension metadata consumed internally by the library
     *    (guards against "small compressed input, declared over 100MB" expansion);
     * 2) Header-record counting: readRecord is only called on the header-read path (payloads go through read());
     *    every physical header record — including PAX/GNU extension headers — counts as one entry, preventing small
     *    metadata chains from triggering the library's deep-recursion StackOverflow (commons-compress recurses
     *    through consecutive PAX headers layer by layer in getNextEntry);
     * 3) PAX x header path/linkpath are validated on their raw values: when the library applies a PAX path, setName
     *    strips leading slashes, so validating getName() cannot see the original absolute path. Here the payload is
     *    intercepted, validated and cached; when the library calls read() again the cache is emitted first, keeping the byte stream consistent.
     */
    private static TarArchiveInputStream tarInputStream(byte[] bytes) throws IOException {
        return new TarArchiveInputStream(new GZIPInputStream(new ByteArrayInputStream(bytes)) {
            private long inflated;

            @Override
            public int read(byte[] buffer, int offset, int length) throws IOException {
                int read = super.read(buffer, offset, length);
                if (read > 0) {
                    inflated += read;
                    if (inflated > MAX_PACKAGE_SIZE) {
                        throw tooLarge();
                    }
                }
                return read;
            }
        }) {
            private int headerRecords;
            private java.io.ByteArrayOutputStream paxSeen;

            @Override
            protected byte[] readRecord() throws IOException {
                byte[] record = super.readRecord();
                // readRecord is only called on the header-read path (payloads go through read()). Two guards are kept separate:
                // 1) All-zero end blocks are not entries and are not counted — otherwise the 500 limit would effectively be only 498;
                // 2) Extension metadata headers (PAX x/X/g, GNU L/K) count against an independent budget, not shared with
                //    logical entries — a normal repack generates many PAX headers for long paths (251 logical files can
                //    come with 250 PAX headers); a shared quota would make "can the package be read back" depend on layout;
                //    the independent limit guards against small metadata chains triggering the library's layer-by-layer
                //    recursion over consecutive PAX headers (consumed recursively inside getNextEntry) causing StackOverflow.
                if (isEOFRecord(record)) {
                    return record;
                }
                // X (LF_PAX_EXTENDED_HEADER_UC from SunOS tar -E) is recognized and recursively consumed by the
                // library's isPaxHeader() just like x; missing it would reopen the deep-recursion path
                if (record[156] == 'x' || record[156] == 'X' || record[156] == 'g'
                        || record[156] == 'L' || record[156] == 'K') {
                    if (++headerRecords > MAX_ENTRIES) {
                        throw tooManyEntries();
                    }
                }
                return record;
            }

            @Override
            public int read(byte[] buffer, int offset, int length) throws IOException {
                TarArchiveEntry current = getCurrentEntry();
                if (current != null && (current.isPaxHeader() || current.isGNULongNameEntry())) {
                    // The library is reading extension metadata payload: record the raw bytes on the side and validate
                    // the raw values — when the library applies PAX path / GNU LongName, setName strips leading slashes,
                    // so validating getName() cannot see the original absolute path
                    if (paxSeen == null) {
                        paxSeen = new java.io.ByteArrayOutputStream();
                    }
                    int read = super.read(buffer, offset, length);
                    if (read > 0) {
                        paxSeen.write(buffer, offset, read);
                        if (paxSeen.size() >= current.getSize()) {
                            byte[] payload = paxSeen.toByteArray();
                            if (current.isGNULongNameEntry()) {
                                // GNU LongName payload is the name text ( -terminated)
                                String longName = new String(payload, StandardCharsets.UTF_8)
                                        .replaceFirst("\0+$", "").replaceFirst("\n+$", "");
                                validateEntryName(longName);
                            } else {
                                for (Map.Entry<String, String> rec : parsePaxRecords(payload).entrySet()) {
                                    if ("path".equals(rec.getKey()) || "linkpath".equals(rec.getKey())) {
                                        validateEntryName(rec.getValue());
                                    }
                                }
                            }
                            paxSeen = null;
                        }
                    }
                    return read;
                }
                paxSeen = null;
                return super.read(buffer, offset, length);
            }
        };
    }
    /** PAX extension header content is a sequence of "%d key=value\n" records; malformed headers are rejected as invalid parameters. */
    private static Map<String, String> parsePaxRecords(byte[] content) {
        Map<String, String> records = new HashMap<>();
        int offset = 0;
        while (offset < content.length) {
            int space = -1;
            for (int i = offset; i < content.length && i - offset < 20; i++) {
                if (content[i] == ' ') {
                    space = i;
                    break;
                }
            }
            if (space < 0) {
                throw invalid();
            }
            int length;
            try {
                length = Integer.parseInt(new String(content, offset, space - offset, StandardCharsets.US_ASCII).trim());
            } catch (NumberFormatException e) {
                throw invalid();
            }
            if (length <= 0 || offset + length > content.length) {
                throw invalid();
            }
            int eq = -1;
            for (int i = space + 1; i < offset + length; i++) {
                if (content[i] == '=') {
                    eq = i;
                    break;
                }
            }
            if (eq < 0 || content[offset + length - 1] != '\n') {
                throw invalid();
            }
            records.put(new String(content, space + 1, eq - space - 1, StandardCharsets.UTF_8),
                    new String(content, eq + 1, offset + length - 1 - (eq + 1), StandardCharsets.UTF_8));
            offset += length;
        }
        return records;
    }
    /**
     * Unconditional safety validation for every logical entry: path restoration (PAX path / GNU LongLink / USTAR prefix
     * handled by commons-compress) + path rules + type whitelist.
     * Only regular files and directories are accepted; symbolic links, hard links, FIFOs, character/block devices, sparse
     * files and other "data not contained in itself" or non-portable types are all rejected — silently repacking them as
     * regular files would lose semantics.
     * Must run for every entry before directory skipping, root-file matching or payload reading.
     */
    private static String safeTarName(TarArchiveEntry entry) {
        // TarArchiveEntry.isFile() uses the lenient "not a directory means file" definition (links/FIFOs/devices also qualify),
        // and getLinkFlag has no public getter, so the whitelist must explicitly exclude every special type.
        // isDirectory()/isFile() are both lenient (trailing slash means directory, non-directory means file);
        // special types must be excluded unconditionally first, then the file/directory whitelist applies —
        // otherwise "symbolic/hard links whose names end with a slash" would bypass every exclusion via isDirectory()
        boolean unsupported = entry.isSymbolicLink() || entry.isLink() || entry.isFIFO()
                || entry.isCharacterDevice() || entry.isBlockDevice() || entry.isSparse()
                || entry.isPaxHeader() || entry.isGlobalPaxHeader();
        boolean supported = !unsupported && (entry.isDirectory() || entry.isFile());
        if (!supported) {
            throw invalid();
        }
        String name = entry.getName();
        validateEntryName(name);
        return name;
    }

    private HookMetadata parseHookMetadata(String hookYaml) {
        try {
            Object parsed = new Yaml().load(hookYaml);
            if (!(parsed instanceof Map)) {
                throw invalid();
            }
            Map<?, ?> map = (Map<?, ?>) parsed;
            String schemaVersion = asString(map.get("schemaVersion"));
            String name = asString(map.get("name"));
            String version = asString(map.get("version"));
            String trigger = asString(map.get("trigger"));
            String command = asString(map.get("command"));
            if (!"autowonder.hook.v1".equals(schemaVersion)
                    || name == null || !name.matches("[A-Za-z0-9][A-Za-z0-9._-]*")
                    || version == null || version.isBlank()
                    || trigger == null || !HOOK_TRIGGERS.contains(trigger)
                    || command == null || command.isBlank()) {
                throw invalid();
            }
            return new HookMetadata(name, trigger);
        } catch (BizException e) {
            throw e;
        } catch (RuntimeException e) {
            throw invalid();
        }
    }

    /** Counting and inflated-total limit context for a single tar traversal. */
    private static final class TarScan {
        private final TarArchiveInputStream in;
        private int entries;
        private long inflatedSize;

        private TarScan(TarArchiveInputStream in) {
            this.in = in;
        }

        private void countEntry() {
            if (++entries > MAX_ENTRIES) {
                throw tooManyEntries();
            }
        }

        /**
         * Read the payload and count it toward the inflated total; when skipping, bytes are still consumed to keep the stream position.
         * The declared size always counts toward the total (skipped entries are also bound by the 100MB limit); reading proceeds to end-of-stream or the declared value.
         */
        private byte[] payload(long size) throws IOException {
            if (size < 0 || size > MAX_PACKAGE_SIZE) {
                throw tooLarge();
            }
            inflatedSize += size;
            if (inflatedSize > MAX_PACKAGE_SIZE) {
                throw tooLarge();
            }
            ByteArrayOutputStreamWithLimit out = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
            byte[] buffer = new byte[8192];
            long remaining = size;
            int read;
            while (remaining > 0
                    && (read = in.read(buffer, 0, (int) Math.min(buffer.length, remaining))) >= 0) {
                out.write(buffer, 0, read);
                remaining -= read;
            }
            if (remaining > 0) {
                throw invalid();
            }
            return out.toByteArray();
        }
    }

    private SkillMetadata parseFrontmatter(String skillMd) {
        if (skillMd == null || !(skillMd.startsWith("---\n") || skillMd.startsWith("---\r\n"))) {
            throw invalid();
        }
        int yamlStart = skillMd.startsWith("---\r\n") ? 5 : 4;
        int end = skillMd.indexOf("\n---", yamlStart);
        if (end < 0) {
            throw invalid();
        }
        try {
            String yamlText = skillMd.substring(yamlStart, end);
            Object parsed = new Yaml().load(yamlText);
            if (!(parsed instanceof Map)) {
                throw invalid();
            }
            Map<?, ?> map = (Map<?, ?>) parsed;
            String name = asString(map.get("name"));
            String description = asString(map.get("description"));
            if (name == null || name.isBlank() || description == null || description.isBlank()) {
                throw invalid();
            }
            return new SkillMetadata(name.trim(), description.trim());
        } catch (BizException e) {
            throw e;
        } catch (RuntimeException e) {
            throw invalid();
        }
    }

    private static String asString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String packageSuffix(String fileName) {
        if (fileName == null || fileName.isBlank()) {
            return ".zip";
        }
        String normalized = fileName.trim().toLowerCase(Locale.ROOT);
        if (normalized.endsWith(".tar.gz")) {
            return ".tar.gz";
        }
        if (normalized.endsWith(".zip")) {
            return ".zip";
        }
        throw invalid();
    }

    private PackageBytes loadUploadedPackage(String packageOssRef, String expectedMd5) {
        if (packageOssRef == null || packageOssRef.isBlank()) {
            throw invalid();
        }
        byte[] bytes = storage.get(packageOssRef.trim());
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_PACKAGE_SIZE) {
            throw invalid();
        }
        verifyDigest(bytes, expectedMd5);
        return new PackageBytes(fileNameFromRef(packageOssRef), bytes);
    }

    private static String fileNameFromRef(String packageOssRef) {
        int index = packageOssRef.lastIndexOf('/');
        return index < 0 ? packageOssRef : packageOssRef.substring(index + 1);
    }

    private static byte[] readEntryBytes(ZipInputStream zis) throws IOException {
        ByteArrayOutputStreamWithLimit out = new ByteArrayOutputStreamWithLimit(MAX_PACKAGE_SIZE);
        byte[] buffer = new byte[8192];
        int read;
        while ((read = zis.read(buffer)) >= 0) {
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private static void verifyDigest(byte[] bytes, String expectedMd5) {
        if (expectedMd5 != null && !expectedMd5.isBlank()
                && !expectedMd5.trim().equalsIgnoreCase(digest(bytes, "MD5"))) {
            throw invalid();
        }
    }

    private static String digest(byte[] bytes, String algorithm) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw invalid();
        }
    }

    private static void validateEntryName(String name) {
        if (name == null || name.isBlank() || name.startsWith("/") || name.startsWith("\\")
                || name.contains("..") || name.contains("\\") || name.indexOf(':') >= 0 || name.indexOf('\0') >= 0) {
            throw invalid();
        }
    }

    private static String normalizedFileName(String name) {
        return normalizedFileName(name, ".zip");
    }

    private static String normalizedFileName(String name, String suffix) {
        return name.replaceAll("[^A-Za-z0-9._-]", "-") + suffix;
    }

    private static String chooseBucket(OssProperties props) {
        return props.resolveSkillBucket();
    }

    private static BizException invalid() {
        return new BizException(ErrorCode.PARAM_INVALID);
    }

    public record UploadedPackage(String packageOssRef, String fileName, Long size, String md5, String sha256,
                                  String type, String name, String description) {
    }

    private record PackageBytes(String fileName, byte[] bytes) {
    }

    private record TarGzReadResult(int files, String rootText) {
    }

    private record HookMetadata(String name, String trigger) {
    }

    /** Parsed input for the read paths: one OSS fetch shared by listing, file reading and download to avoid repeated source fetches. */
    private record PackageRef(String ossRef, String fileName, String suffix, byte[] bytes) {
    }

    public record PackageDownload(String fileName, String format, byte[] bytes) {
    }

    private static class ByteArrayOutputStreamWithLimit extends java.io.ByteArrayOutputStream {
        private final long limit;

        private ByteArrayOutputStreamWithLimit(long limit) {
            this.limit = limit;
        }

        @Override
        public synchronized void write(int b) {
            if (count >= limit) throw invalid();
            super.write(b);
        }

        @Override
        public synchronized void write(byte[] b, int off, int len) {
            if ((long) count + len > limit) {
                throw invalid();
            }
            super.write(b, off, len);
        }
    }

    private static class ParsedPackage {
        private final String name;
        private final String description;
        private final String fileName;
        private final byte[] bytes;

        private ParsedPackage(String name, String description, String fileName, byte[] bytes) {
            this.name = name;
            this.description = description;
            this.fileName = fileName;
            this.bytes = bytes;
        }
    }

    private static class SkillMetadata {
        private final String name;
        private final String description;

        private SkillMetadata(String name, String description) {
            this.name = name;
            this.description = description;
        }
    }
}

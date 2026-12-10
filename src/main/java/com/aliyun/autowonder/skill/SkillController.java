package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.category.CategoryService;
import com.aliyun.autowonder.category.dto.BatchSkillCategoryResultVO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.common.result.PageResult;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.skill.dto.CreateSkillRequest;
import com.aliyun.autowonder.skill.dto.SkillConnectionTestVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFileContentVO;
import com.aliyun.autowonder.skill.dto.SkillPackageFilesVO;
import com.aliyun.autowonder.skill.dto.SkillPackageInspectVO;
import com.aliyun.autowonder.skill.dto.SkillVO;
import com.aliyun.autowonder.skill.dto.UpdateSkillRequest;
import com.aliyun.autowonder.json.JSON;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

@RestController
@RequestMapping("/api/skills")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view Skills", actionKey = "access.action.view_skills")
public class SkillController {

    private final SkillService skillService;
    private final SkillPackageService skillPackageService;
    private final SkillConnectionTestService skillConnectionTestService;
    private final CategoryService categoryService;
    @org.springframework.beans.factory.annotation.Autowired
    private com.aliyun.autowonder.prd.PrdBrowserService prdBrowsers;

    @PostMapping("/browser")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "create a Skill", actionKey = "access.action.create_a_skill")
    public Result<SkillVO> createBrowser(@RequestBody com.aliyun.autowonder.prd.PrdBrowserService.Create request) {
        return Result.ok(prdBrowsers.create(request, currentWorkspaceId(), currentUserId()));
    }

    public SkillController(SkillService skillService, SkillPackageService skillPackageService,
                           SkillConnectionTestService skillConnectionTestService,
                           CategoryService categoryService) {
        this.skillService = skillService;
        this.skillPackageService = skillPackageService;
        this.skillConnectionTestService = skillConnectionTestService;
        this.categoryService = categoryService;
    }

    @PostMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "create a Skill", actionKey = "access.action.create_a_skill")
    public Result<SkillVO> create(@RequestBody CreateSkillRequest req) {
        return Result.ok(skillService.create(req, currentWorkspaceId(), currentUserId()));
    }

    @PostMapping("/package/inspect")
    public Result<SkillPackageInspectVO> inspectPackage(@RequestParam("file") MultipartFile file) {
        return Result.ok(skillPackageService.inspect(file));
    }

    @PostMapping("/package")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "create a Skill from a package", actionKey = "access.action.create_a_skill_from_a_package")
    public Result<SkillVO> createFromPackage(@RequestParam("file") MultipartFile file,
			@RequestParam(value = "type", defaultValue = "SKILL") String type,
			@RequestParam(value = "name", required = false) String name,
			@RequestParam(value = "description", required = false) String description,
			@RequestParam(value = "providers", required = false) List<String> providers) {
        return Result.ok(skillPackageService.createFromPackage(file, type, name, description, providers, currentWorkspaceId(), currentUserId()));
    }

    @GetMapping("/{id}")
    public Result<SkillVO> get(@PathVariable("id") Long id) {
        return Result.ok(skillService.get(id));
    }

    // The three package-content endpoints below deliberately omit method-level @RequireWorkspaceAccess:
    // they inherit the class-level READ_ONLY so "can see skill details" and "can see package content" have identical visibility.

    @GetMapping("/{id}/package/files")
    public Result<SkillPackageFilesVO> packageFiles(@PathVariable("id") Long id) {
        return Result.ok(skillPackageService.listPackageFiles(skillService.get(id)));
    }

    @GetMapping("/{id}/package/file")
    public Result<SkillPackageFileContentVO> packageFile(@PathVariable("id") Long id,
            @RequestParam("path") String path) {
        return Result.ok(skillPackageService.readPackageFile(skillService.get(id), path));
    }

    @GetMapping("/{id}/package/download")
    public ResponseEntity<byte[]> downloadPackage(@PathVariable("id") Long id) {
        try {
            SkillPackageService.PackageDownload download = skillPackageService.loadPackage(skillService.get(id));
            ContentDisposition disposition = ContentDisposition.attachment()
                    .filename(download.fileName(), StandardCharsets.UTF_8)
                    .build();
            HttpHeaders headers = new HttpHeaders();
            headers.setContentDisposition(disposition);
            headers.setContentType(packageMediaType(download.format()));
            headers.set("X-Content-Type-Options", "nosniff");
            return new ResponseEntity<>(download.bytes(), headers, HttpStatus.OK);
        } catch (BizException ex) {
            // The response body is raw bytes rather than Result, so the JSON produced by the global exception
            // handler would not get the right Content-Type; the frontend downloads with native fetch and must
            // be able to read message, so assemble the error body here.
            byte[] body = JSON.toJSONString(Result.fail(ex))
                    .getBytes(StandardCharsets.UTF_8);
            return ResponseEntity.status(downloadStatusFor(ex.getCode()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .header("X-Content-Type-Options", "nosniff")
                    .body(body);
        }
    }

    private static MediaType packageMediaType(String format) {
        return SkillPackageService.FORMAT_TAR_GZ.equals(format)
                ? MediaType.valueOf("application/gzip")
                : MediaType.valueOf("application/zip");
    }

    private static HttpStatus downloadStatusFor(String code) {
        if (ErrorCode.SKILL_NOT_FOUND.getCode().equals(code)) {
            return HttpStatus.NOT_FOUND;
        }
        // Unauthenticated/forbidden requests are thrown by the @Around aspect outside the method body and never
        // reach downloadPackage's catch, so UNAUTHORIZED needs no handling here — GlobalExceptionHandler responds uniformly.
        return HttpStatus.BAD_REQUEST;
    }

    @PostMapping("/{id}/connection-test")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "test a Skill connection", actionKey = "access.action.test_a_skill_connection")
    public Result<SkillConnectionTestVO> testConnection(@PathVariable("id") Long id,
            @RequestParam(value = "executorId", required = false) Long executorId) {
        return Result.ok(skillConnectionTestService.test(id, currentWorkspaceId(), executorId));
    }

    @GetMapping
    public Result<PageResult<SkillVO>> list(
            @RequestParam(value = "type", required = false) String type,
            @RequestParam(value = "categoryId", required = false) Long categoryId,
            @RequestParam(value = "includeDescendants", defaultValue = "true") boolean includeDescendants,
            @RequestParam(value = "uncategorized", defaultValue = "false") boolean uncategorized,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return Result.ok(skillService.listPage(currentWorkspaceId(), type, categoryId,
                includeDescendants, uncategorized, page, size));
    }

    // Category assignment is an association operation independent of skill content: the request body must carry
    // the categoryId field explicitly; JSON null means unassign, and a missing field is a parameter error
    // (consistent with MCP set_skill_category semantics)
    @PutMapping("/{id}/category")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "set a capability category", actionKey = "access.action.set_a_capability_category")
    public Result<Long> setCategory(@PathVariable("id") Long id, @RequestBody JsonNode body) {
        if (body == null || !body.has("categoryId")) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.category_id_required", new Object[]{}, "The categoryId parameter is required");
        }
        Long categoryId = requireCategoryId(body);
        return Result.ok(categoryService.setSkillCategory(id, categoryId, currentWorkspaceId(), currentUserId()));
    }

    @PostMapping("/category/batch")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "set capability categories in bulk", actionKey = "access.action.set_capability_categories_in_bulk")
    public Result<List<BatchSkillCategoryResultVO>> batchSetCategory(@RequestBody JsonNode body) {
        if (body == null || !body.has("skillIds") || !body.get("skillIds").isArray()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.skill_ids_required", new Object[]{}, "The skillIds parameter is required");
        }
        List<Long> skillIds = new ArrayList<>();
        for (JsonNode node : body.get("skillIds")) {
            if (!node.isIntegralNumber() || !node.canConvertToLong() || node.asLong() <= 0) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.skill_ids_invalid", new Object[]{}, "skillIds must be an array of numbers");
            }
            skillIds.add(node.asLong());
        }
        Long categoryId = requireCategoryId(body);
        return Result.ok(categoryService.batchSetSkillCategory(skillIds, categoryId,
                currentWorkspaceId(), currentUserId()));
    }

    private Long requireCategoryId(JsonNode body) {
        if (body == null || !body.has("categoryId")) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.category_id_required", new Object[]{}, "The categoryId parameter is required");
        }
        JsonNode node = body.get("categoryId");
        if (node.isNull()) return null;
        if (!node.isIntegralNumber() || !node.canConvertToLong() || node.asLong() <= 0) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "skill.category_id_type_invalid", new Object[]{}, "categoryId must be a positive integer or null");
        }
        return node.asLong();
    }

    @PutMapping("/{id}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "update a Skill", actionKey = "access.action.update_a_skill")
    public Result<SkillVO> update(@PathVariable("id") Long id, @RequestBody UpdateSkillRequest req) {
        return Result.ok(skillService.update(id, req, currentWorkspaceId(), currentUserId()));
    }

    @PutMapping("/{id}/package")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "update a Skill package", actionKey = "access.action.update_a_skill_package")
    public Result<SkillVO> updatePackage(@PathVariable("id") Long id, @RequestParam("file") MultipartFile file,
			@RequestParam(value = "name", required = false) String name,
			@RequestParam(value = "description", required = false) String description,
			@RequestParam(value = "providers", required = false) List<String> providers) {
        return Result.ok(skillPackageService.updatePackage(id, file, name, description, providers, currentWorkspaceId(), currentUserId()));
    }

    @DeleteMapping("/{id}")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "delete a Skill", actionKey = "access.action.delete_a_skill")
    public Result<Void> delete(@PathVariable("id") Long id) {
        skillService.delete(id, currentWorkspaceId(), currentUserId());
        return Result.ok(null);
    }

    private long currentUserId() {
        Long uid = AutoWonderContext.get().getUserId();
        if (uid == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return uid;
    }

    private long currentWorkspaceId() {
        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId == null) {
            throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        }
        return workspaceId;
    }
}

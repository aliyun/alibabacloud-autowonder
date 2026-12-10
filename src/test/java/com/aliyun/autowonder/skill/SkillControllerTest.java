package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.category.CategoryService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.PageResult;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.skill.dto.SkillVO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * QA-2 regression guard: SkillController.list previously had 0 test invocations (jacoco MISSED line 136),
 * and the core fix of this work item — "list isolated by current workspace + paginated structure with total" — had no executable assertion at the controller layer.
 * Here a mocked SkillService drives controller.list(...) directly, locking down three things:
 * 1) the tenant id comes from the current workspace in AutoWonderContext, not a hardcoded constant;
 * 2) the response is a PageResult whose list/total/pageNum/pageSize align with the frontend contract (total may exceed the current page size);
 * 3) without a workspace context it throws WORKSPACE_NOT_MEMBER and never falls through to a cross-tenant query.
 */
class SkillControllerTest {

    private static final long WORKSPACE_ID = 10002L;
    private static final long USER_ID = 7L;

    private SkillService skillService;
    private CategoryService categoryService;
    private SkillController controller;

    @BeforeEach
    void setUp() {
        skillService = mock(SkillService.class);
        categoryService = mock(CategoryService.class);
        controller = new SkillController(
                skillService,
                mock(SkillPackageService.class),
                mock(SkillConnectionTestService.class),
                categoryService);
    }

    @AfterEach
    void cleanup() {
        AutoWonderContext.destroy();
    }

    @Test
    void listPassesCurrentWorkspaceIdFromContextNotAConstant() {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        PageResult<SkillVO> page = new PageResult<>(List.of(vo(1L, "SKILL", "a")), 45L, 1, 20);
        when(skillService.listPage(WORKSPACE_ID, null, null, true, false, 1, 20)).thenReturn(page);

        Result<PageResult<SkillVO>> result = controller.list(null, null, true, false, 1, 20);

        // The controller must pass the current workspace from the context through to the service; if anyone reverts to a hardcoded constant, this verify fails
        verify(skillService).listPage(WORKSPACE_ID, null, null, true, false, 1, 20);
        assertTrue(result.isSuccess());
        assertSame(page, result.getData());
    }

    @Test
    void listReturnsPageResultWithFieldsAlignedToFrontendContract() {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        List<SkillVO> rows = List.of(vo(3L, "SKILL", "c"), vo(2L, "SKILL", "b"));
        PageResult<SkillVO> page = new PageResult<>(rows, 45L, 1, 20);
        when(skillService.listPage(WORKSPACE_ID, null, null, true, false, 1, 20)).thenReturn(page);

        PageResult<SkillVO> data = controller.list(null, null, true, false, 1, 20).getData();

        assertNotNull(data);
        assertEquals(2, data.getList().size());
        // total is the pagination total and can far exceed the current page size — this is exactly the fix for the original symptom "only one page returned, frontend cannot get total"
        assertEquals(45L, data.getTotal());
        assertEquals(1, data.getPageNum());
        assertEquals(20, data.getPageSize());
        assertTrue(data.getTotal() > data.getList().size());
    }

    @Test
    void listPassesTypePageAndSizeThroughUnchanged() {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        PageResult<SkillVO> page = new PageResult<>(List.of(), 0L, 2, 10);
        when(skillService.listPage(WORKSPACE_ID, "SKILL", null, true, false, 2, 10)).thenReturn(page);

        Result<PageResult<SkillVO>> result = controller.list("SKILL", null, true, false, 2, 10);

        verify(skillService).listPage(WORKSPACE_ID, "SKILL", null, true, false, 2, 10);
        assertSame(page, result.getData());
        assertEquals(2, result.getData().getPageNum());
        assertEquals(10, result.getData().getPageSize());
    }

    @Test
    void listForwardsCategoryFiltersToService() {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        PageResult<SkillVO> page = new PageResult<>(List.of(), 0L, 1, 20);
        // includeDescendants=false: query only the current node; uncategorized=true: query only uncategorized
        when(skillService.listPage(WORKSPACE_ID, "SKILL", 5L, false, true, 1, 20)).thenReturn(page);

        Result<PageResult<SkillVO>> result = controller.list("SKILL", 5L, false, true, 1, 20);

        verify(skillService).listPage(WORKSPACE_ID, "SKILL", 5L, false, true, 1, 20);
        assertSame(page, result.getData());
    }

    @Test
    void listWithoutWorkspaceContextThrowsInsteadOfQueryingAcrossTenants() {
        // Explicitly clear the context: without a current workspace, throwing is preferable to querying with a default tenant, which would leak data across tenants
        AutoWonderContext.destroy();

        BizException ex = assertThrows(BizException.class, () -> controller.list(null, null, true, false, 1, 20));
        assertEquals(ErrorCode.WORKSPACE_NOT_MEMBER.getCode(), ex.getCode());
        verifyNoInteractions(skillService);
    }

    @Test
    void setCategoryRequiresExplicitCategoryIdField() throws Exception {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
        // A missing categoryId field is a parameter error: explicit null (unassign) and a missing field must be distinguished
        JsonNode body = new ObjectMapper().readTree("{\"skillId\":1}");

        BizException ex = assertThrows(BizException.class, () -> controller.setCategory(1L, body));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        verifyNoInteractions(categoryService);
    }

    @Test
    void setCategorySendsExplicitNullAsClearAndNumberAsTag() throws Exception {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
        ObjectMapper mapper = new ObjectMapper();

        controller.setCategory(1L, mapper.readTree("{\"categoryId\":null}"));
        verify(categoryService).setSkillCategory(1L, null, WORKSPACE_ID, USER_ID);

        controller.setCategory(1L, mapper.readTree("{\"categoryId\":9}"));
        verify(categoryService).setSkillCategory(1L, 9L, WORKSPACE_ID, USER_ID);
    }

    @Test
    void batchSetCategoryRejectsMissingOrNonArraySkillIds() throws Exception {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
        ObjectMapper mapper = new ObjectMapper();

        BizException missing = assertThrows(BizException.class,
                () -> controller.batchSetCategory(mapper.readTree("{\"categoryId\":1}")));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), missing.getCode());

        BizException notArray = assertThrows(BizException.class,
                () -> controller.batchSetCategory(mapper.readTree("{\"skillIds\":5}")));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), notArray.getCode());
        verifyNoInteractions(categoryService);
    }

    @Test
    void categoryWritesRejectMissingAndMalformedIds() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        assertThrows(BizException.class, () -> controller.batchSetCategory(
                mapper.readTree("{\"skillIds\":[1,2]}")));
        for (String value : List.of("1.5", "true", "\"9\"", "-1", "0")) {
            var body = mapper.readTree("{\"skillIds\":[1],\"categoryId\":" + value + "}");
            assertThrows(BizException.class, () -> controller.setCategory(1L, body));
            assertThrows(BizException.class, () -> controller.batchSetCategory(body));
        }
        verifyNoInteractions(categoryService);
    }

    @Test
    void batchSetCategoryParsesSkillIdsAndNullableCategory() throws Exception {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
        when(categoryService.batchSetSkillCategory(anyList(), isNull(), eq(WORKSPACE_ID), eq(USER_ID)))
                .thenReturn(List.of());

        controller.batchSetCategory(new ObjectMapper().readTree("{\"skillIds\":[1,2],\"categoryId\":null}"));

        verify(categoryService).batchSetSkillCategory(eq(List.of(1L, 2L)), isNull(), eq(WORKSPACE_ID), eq(USER_ID));
    }

    private static SkillVO vo(long id, String type, String name) {
        SkillVO vo = new SkillVO();
        vo.setId(id);
        vo.setType(type);
        vo.setName(name);
        return vo;
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"false,'{}','The categoryId parameter is required','The categoryId parameter is required'", "true,'{}','The skillIds parameter is required','The skillIds parameter is required'", "true,'{\"skillIds\":[0]}','skillIds must be an array of numbers','skillIds must be an array of numbers'", "true,'{\"skillIds\":[1]}','The categoryId parameter is required','The categoryId parameter is required'", "false,'{\"categoryId\":0}','categoryId must be a positive integer or null','categoryId must be a positive integer or null'"})
    void categoryValidationKeepsOrderStatusAndRawRequest(boolean batch, String json, String raw, String en) throws Exception {
        var body = new ObjectMapper().readTree(json);
        var error = assertThrows(BizException.class, () -> {if(batch) controller.batchSetCategory(body); else controller.setCategory(1L,body);});
        assertEquals(raw,error.getMessage()); assertEquals(json,new ObjectMapper().writeValueAsString(body));
        assertEquals(BizException.class,error.getClass()); org.junit.jupiter.api.Assertions.assertNull(error.getCause());
        assertEquals(ErrorCode.PARAM_INVALID.getCode(),error.getCode()); verifyNoInteractions(categoryService);
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.US);
        try {var response = new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleBiz(error);
            assertEquals(400,response.getStatusCodeValue());assertEquals(en,response.getBody().getMessage());
        } finally {org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext();}
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"raw","owned"})
    void currentHttpJsonAddsOnlyActualOriginAndKeepsLegacyNullFieldsAndRawValues(String branch) throws Exception {
        var dao=mock(SkillDao.class);var skill=new SkillDO();skill.setId(1L);skill.setTenantId(WORKSPACE_ID);skill.setType("MCP");skill.setInstallSpec(null);
        when(dao.findById(1L)).thenReturn(skill);
        var connection=new SkillConnectionTestService(dao);
        if(branch.equals("raw")){
            var result=new com.aliyun.autowonder.skill.dto.SkillConnectionTestVO();result.setSuccess(false);result.setMessage("<b>raw</b>MCP configuration is empty");
            connection=mock(SkillConnectionTestService.class);when(connection.test(1L,WORKSPACE_ID,null)).thenReturn(result);
        }
        var current=new SkillController(skillService,mock(SkillPackageService.class),connection,categoryService);
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);AutoWonderContext.get().setUserId(USER_ID);
        var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(current).build();
        var body=new ObjectMapper().readTree(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/skills/1/connection-test"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        assertTrue(body.path("success").asBoolean());assertEquals("0",body.path("code").asText());var data=body.path("data");
        assertEquals(branch.equals("raw") ? "<b>raw</b>MCP configuration is empty" : "MCP configuration is empty",data.path("message").asText());
        assertTrue(data.has("durationMs"));assertTrue(!data.has("ownedFailureArgs"));
        if(branch.equals("owned"))assertEquals("EMPTY_CONFIG",data.path("ownedFailureCode").asText());
        else {assertTrue(data.path("durationMs").isNull());assertTrue(!data.has("ownedFailureCode"));}
        var rawSkill=new SkillVO();rawSkill.setModifierName("User #7");
        assertTrue(!new ObjectMapper().valueToTree(rawSkill).has("modifierNameKind"));
        assertEquals("User #7",rawSkill.getModifierName());
    }

}

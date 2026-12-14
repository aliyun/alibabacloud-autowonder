package com.aliyun.autowonder.category;

import com.aliyun.autowonder.category.dto.CategoryVO;
import com.aliyun.autowonder.category.dto.CreateCategoryRequest;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Thin-layer tests driving CategoryController directly: tenant id / user id must come from AutoWonderContext,
 * and the PUT body is parsed by field presence (explicit null = clear / move to top level, absent = keep the old value).
 */
class CategoryControllerTest {

    private static final long WORKSPACE_ID = 10002L;
    private static final long USER_ID = 7L;

    private final ObjectMapper mapper = new ObjectMapper();
    private CategoryService categoryService;
    private CategoryController controller;

    @BeforeEach
    void setUp() {
        categoryService = mock(CategoryService.class);
        controller = new CategoryController(categoryService);
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
    }

    @AfterEach
    void cleanup() {
        AutoWonderContext.destroy();
    }

    private static CategoryVO vo(long id, String name) {
        CategoryVO vo = new CategoryVO();
        vo.setId(id);
        vo.setName(name);
        vo.setPath(name);
        return vo;
    }

    @Test
    void parentIdsRejectCoercionAndOverflow() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        for (String value : List.of("10000.9", "9223372036854775808", "true", "\"10000\"", "0", "-1")) {
            String json = "{\"parentId\":" + value + "}";
            assertThrows(BizException.class, () -> controller.update(1L, mapper.readTree(json)));
            assertThrows(com.fasterxml.jackson.core.JsonProcessingException.class,
                    () -> mapper.readValue(json, com.aliyun.autowonder.category.dto.CreateCategoryRequest.class));
        }
        assertNull(mapper.readValue("{\"parentId\":null}",
                com.aliyun.autowonder.category.dto.CreateCategoryRequest.class).getParentId());
        assertEquals(10000L, mapper.readValue("{\"parentId\":10000}",
                com.aliyun.autowonder.category.dto.CreateCategoryRequest.class).getParentId());
    }

    @Test
    void listReturnsWorkspaceScopedTree() {
        List<CategoryVO> tree = List.of(vo(1L, "Coding"));
        when(categoryService.list(WORKSPACE_ID)).thenReturn(tree);

        Result<List<CategoryVO>> result = controller.list();

        assertSame(tree, result.getData());
        verify(categoryService).list(WORKSPACE_ID);
    }

    @Test
    void getDelegatesWithTenantScope() {
        CategoryVO vo = vo(2L, "Frontend");
        when(categoryService.get(2L, WORKSPACE_ID)).thenReturn(vo);

        assertSame(vo, controller.get(2L).getData());
        verify(categoryService).get(2L, WORKSPACE_ID);
    }

    @Test
    void createDelegatesRequestTenantAndUser() {
        CategoryVO created = vo(3L, "Frontend");
        when(categoryService.create(argThat(req -> "Frontend".equals(req.getName())
                && Long.valueOf(1L).equals(req.getParentId())), eq(WORKSPACE_ID), eq(USER_ID)))
                .thenReturn(created);

        CreateCategoryRequest req = new CreateCategoryRequest();
        req.setName("Frontend");
        req.setParentId(1L);

        assertSame(created, controller.create(req).getData());
    }

    @Test
    void updateParsesFieldPresenceAndExplicitNullParent() throws Exception {
        CategoryVO updated = vo(4L, "Coding");
        when(categoryService.update(eq(4L), argThat(req -> req.isNamePresent()
                && "New name".equals(req.getName())
                && req.isParentIdPresent() && req.getParentId() == null
                && req.isDescriptionPresent() && req.getDescription() == null),
                eq(WORKSPACE_ID), eq(USER_ID))).thenReturn(updated);

        JsonNode body = mapper.readTree("{\"name\":\"New name\",\"parentId\":null,\"description\":null}");

        assertSame(updated, controller.update(4L, body).getData());
    }

    @Test
    void updateKeepsAbsentFieldsUnmarked() throws Exception {
        CategoryVO updated = vo(4L, "Coding");
        when(categoryService.update(eq(4L), argThat(req -> !req.isNamePresent()
                && !req.isParentIdPresent() && !req.isDescriptionPresent()),
                eq(WORKSPACE_ID), eq(USER_ID))).thenReturn(updated);

        assertSame(updated, controller.update(4L, mapper.readTree("{}")).getData());

        // A null request body (no body) is likewise treated as "all fields absent"
        assertSame(updated, controller.update(4L, null).getData());
        verify(categoryService, times(2)).update(eq(4L), argThat(req -> true), eq(WORKSPACE_ID), eq(USER_ID));
    }

    @Test
    void deleteDelegatesAndReturnsOk() {
        Result<Void> result = controller.delete(5L);

        assertTrue(result.isSuccess());
        assertNull(result.getData());
        verify(categoryService).delete(5L, WORKSPACE_ID, USER_ID);
    }

    @Test
    void endpointsWithoutWorkspaceContextThrowInsteadOfCrossTenantQuery() {
        AutoWonderContext.destroy();

        BizException ex = assertThrows(BizException.class, () -> controller.list());
        assertEquals(ErrorCode.WORKSPACE_NOT_MEMBER.getCode(), ex.getCode());
        verifyNoInteractions(categoryService);
    }

    @Test
    void createWithoutUserIdThrowsUnauthorized() {
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(null);

        CreateCategoryRequest req = new CreateCategoryRequest();
        req.setName("Frontend");

        BizException ex = assertThrows(BizException.class, () -> controller.create(req));
        assertEquals(ErrorCode.UNAUTHORIZED.getCode(), ex.getCode());
        verifyNoInteractions(categoryService);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"0", "-1", "1.5", "true", "\"1\"", "9223372036854775808"})
    void manualParentRuleIsBilingualWhileCreateParserStillUsesGenericBadRequest(String value) throws Exception {
        var body=mapper.readTree("{\"parentId\":"+value+"}");
        var error=assertThrows(BizException.class,()->controller.update(1L,body));
        assertEquals("parentId must be a positive integer or null",error.getMessage()); assertEquals(ErrorCode.PARAM_INVALID.getCode(),error.getCode());
        assertEquals(BizException.class,error.getClass()); assertNull(error.getCause()); verifyNoInteractions(categoryService);
        try {
            for(var locale:List.of(java.util.Locale.CHINA,java.util.Locale.US)) {
                org.springframework.context.i18n.LocaleContextHolder.setLocale(locale);
                var result=new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleBiz(error);
                assertEquals(400,result.getStatusCodeValue());
                assertEquals("parentId must be a positive integer or null",result.getBody().getMessage());
                var parserError=assertThrows(com.fasterxml.jackson.core.JsonProcessingException.class,()->mapper.readValue(body.toString(),CreateCategoryRequest.class));
                var generic=new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleMessageNotReadable(
                    new org.springframework.http.converter.HttpMessageNotReadableException("raw parser",parserError));
                assertEquals(400,generic.getStatusCodeValue());
                assertEquals(com.aliyun.autowonder.common.i18n.SystemMessages.render(ErrorCode.PARAM_INVALID.getMessageKey(),null,ErrorCode.PARAM_INVALID.getMessage()),generic.getBody().getMessage());
            }
        } finally {org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext();}
    }

}

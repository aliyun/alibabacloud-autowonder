package com.aliyun.autowonder.category;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * Category maintenance is an administrator operation and must explicitly declare ADMIN; query endpoints declare no method-level annotation,
 * inheriting the class-level READ_ONLY (visibility consistent with viewing the skill library).
 */
class CategoryControllerPermissionTest {

    @Test
    void classLevelVisibilityIsReadOnlyForCategoryQueries() {
        RequireWorkspaceAccess classLevel = CategoryController.class.getAnnotation(RequireWorkspaceAccess.class);
        assertNotNull(classLevel);
        assertEquals(WorkspaceAccessLevel.READ_ONLY, classLevel.value());
        assertEquals("view categories", classLevel.action());
    }

    @Test
    void queryEndpointsInheritClassLevelReadOnly() throws NoSuchMethodException {
        List<Method> readEndpoints = List.of(
                CategoryController.class.getMethod("list"),
                CategoryController.class.getMethod("get", Long.class));

        for (Method endpoint : readEndpoints) {
            assertNull(endpoint.getAnnotation(RequireWorkspaceAccess.class),
                    endpoint.getName() + " must not declare a method-level access annotation; it must inherit the class-level READ_ONLY");
        }
    }

    @Test
    void maintenanceEndpointsRequireAdmin() throws NoSuchMethodException {
        assertAdmin(CategoryController.class.getMethod("create",
                com.aliyun.autowonder.category.dto.CreateCategoryRequest.class), "create a category");
        assertAdmin(CategoryController.class.getMethod("update", Long.class, JsonNode.class), "update a category");
        assertAdmin(CategoryController.class.getMethod("delete", Long.class), "delete a category");
    }

    private void assertAdmin(Method endpoint, String action) {
        RequireWorkspaceAccess access = endpoint.getAnnotation(RequireWorkspaceAccess.class);
        assertNotNull(access, endpoint.getName() + " must declare a method-level access annotation");
        assertEquals(WorkspaceAccessLevel.ADMIN, access.value(), endpoint.getName());
        assertEquals(action, access.action(), endpoint.getName());
    }
}

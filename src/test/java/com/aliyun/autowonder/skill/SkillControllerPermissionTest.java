package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

class SkillControllerPermissionTest {

    @Test
    void connectionTestRequiresReadWriteAccess() throws NoSuchMethodException {
        RequireWorkspaceAccess access = SkillController.class
                .getMethod("testConnection", Long.class, Long.class)
                .getAnnotation(RequireWorkspaceAccess.class);

        assertNotNull(access);
        assertEquals(WorkspaceAccessLevel.READ_WRITE, access.value());
        assertEquals("test a Skill connection", access.action());
    }

    @Test
    void packageContentEndpointsInheritReadOnlyVisibilityOfSkillDetail() throws NoSuchMethodException {
        RequireWorkspaceAccess classLevel = SkillController.class.getAnnotation(RequireWorkspaceAccess.class);
        assertNotNull(classLevel);
        assertEquals(WorkspaceAccessLevel.READ_ONLY, classLevel.value());
        assertEquals("view Skills", classLevel.action());

        // WorkspaceAccessAspect takes the method-level annotation first and falls back to the class level only when absent;
        // neither the three package-content endpoints nor the skill-detail endpoint declares a method-level annotation, so their visibility is identical (AC-6).
        List<Method> readEndpoints = List.of(
                SkillController.class.getMethod("get", Long.class),
                SkillController.class.getMethod("packageFiles", Long.class),
                SkillController.class.getMethod("packageFile", Long.class, String.class),
                SkillController.class.getMethod("downloadPackage", Long.class));

        for (Method endpoint : readEndpoints) {
            assertNull(endpoint.getAnnotation(RequireWorkspaceAccess.class),
                    endpoint.getName() + " must not declare a method-level permission annotation; it must inherit the class-level READ_ONLY");
        }

        assertEquals(ResponseEntity.class, SkillController.class.getMethod("downloadPackage", Long.class).getReturnType());
    }
}

package com.aliyun.autowonder.access;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

@Target({ElementType.TYPE, ElementType.METHOD})
@Retention(RetentionPolicy.RUNTIME)
public @interface RequireWorkspaceAccess {
    WorkspaceAccessLevel value() default WorkspaceAccessLevel.READ_ONLY;

    String action() default "access Workspace resources";

    /** Explicit system action identity; an omitted key preserves the raw action. */
    String actionKey() default "";

}

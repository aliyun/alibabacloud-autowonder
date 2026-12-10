package com.aliyun.autowonder.tenant;

import com.aliyun.autowonder.context.AutoWonderContext;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.SqlCommandType;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Plugin;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.reflection.MetaObject;
import org.apache.ibatis.reflection.SystemMetaObject;
import org.springframework.stereotype.Component;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.Set;

@Component
@Intercepts({
        @Signature(type = StatementHandler.class, method = "prepare",
                args = {Connection.class, Integer.class})
})
public class TenantInterceptor implements Interceptor {

    /**
     * Explicitly registered cross-tenant statements: the statement itself carries permission checks, or only
     * returns ownership identifiers (e.g. work item ownership resolution), and must read across projects, so it
     * is exempt from tenant rewriting; unregistered statements always stay isolated — never allow them by prefix or table name.
     */
    static final Set<String> CROSS_TENANT_STATEMENTS = Set.of(
            "com.aliyun.autowonder.workitem.WorkitemDao.findTenantIdById",
            // The notification center reads "own notifications + (current-workspace notifications OR platform-level
            // notifications visible to the user)": platform-level notifications are persisted with tenant_id = 0,
            // so appending the current workspace's tenant condition would hide registration-review, access-request
            // and activation-result reminders once an admin binds/switches workspaces. These four statements carry
            // their own recipient_id and scope ownership conditions; each is registered individually for exemption.
            "com.aliyun.autowonder.notification.NotificationDao.listByRecipient",
            "com.aliyun.autowonder.notification.NotificationDao.findByIdAndRecipient",
            "com.aliyun.autowonder.notification.NotificationDao.countUnread",
            "com.aliyun.autowonder.notification.NotificationDao.countByRecipient",
            // The workspace-level dashboard aggregates over the set of workspaces the caller can manage: the scope
            // is determined by SpaceDashboardService.resolveScope and passed down as workspaceIds; results must span
            // the tenant bound to the current token, otherwise they would be rewritten to the current workspace only.
            // Each statement is registered precisely — never allow them by prefix or table name.
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.listScopedWorkspaces",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countAgents",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countSquads",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countDistinctHumans",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countCreatedWorkitems",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countCompletedWorkitems",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.countInProgressWorkitems",
            "com.aliyun.autowonder.spacedashboard.SpaceDashboardDao.sumCredits",
            // Card IDs are server-derived; both statements also bind caller read authorization.
            "com.aliyun.autowonder.workspace.WorkspaceDao.countMembersByWorkspaceIds",
            "com.aliyun.autowonder.workspace.WorkspaceDao.countWorkitemsByWorkspaceIds");

    @Override
    public Object intercept(Invocation invocation) throws Throwable {
        StatementHandler handler = (StatementHandler) unwrapPlugin(invocation.getTarget());
        MetaObject meta = SystemMetaObject.forObject(handler);
        MappedStatement ms = (MappedStatement) meta.getValue("delegate.mappedStatement");
        BoundSql boundSql = (BoundSql) meta.getValue("delegate.boundSql");

        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId != null && ms.getSqlCommandType() == SqlCommandType.SELECT) {
            String original = boundSql.getSql();
            String rewritten = applyTenantScope(ms.getId(), original, workspaceId);
            if (!rewritten.equals(original)) {
                meta.setValue("delegate.boundSql.sql", rewritten);
            }
        }
        return invocation.proceed();
    }

    /**
     * Other MyBatis plugins may wrap this plugin on the outside; the target is then a Plugin JDK proxy rather
     * than the real StatementHandler. Unwrap layer by layer before reading delegate, otherwise every statement
     * would fail because the getters are missing.
     */
    static Object unwrapPlugin(Object target) {
        Object current = target;
        for (int depth = 0; depth < 5 && current != null; depth++) {
            if (!Proxy.isProxyClass(current.getClass())) {
                return current;
            }
            InvocationHandler proxyHandler = Proxy.getInvocationHandler(current);
            if (!(proxyHandler instanceof Plugin)) {
                return current;
            }
            try {
                Field pluginTarget = Plugin.class.getDeclaredField("target");
                pluginTarget.setAccessible(true);
                current = pluginTarget.get(proxyHandler);
            } catch (ReflectiveOperationException unavailable) {
                return current;
            }
        }
        return current;
    }

    static String applyTenantScope(String statementId, String sql, long tenantId) {
        if (CROSS_TENANT_STATEMENTS.contains(statementId)) {
            return sql;
        }
        return TenantSqlRewriter.rewriteSelect(sql, tenantId, TenantTables.TABLES);
    }

    @Override
    public Object plugin(Object target) {
        return Plugin.wrap(target, this);
    }
}

package com.aliyun.autowonder.workitem.duplicate;

import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Plugin;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.reflection.SystemMetaObject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Locale;
import java.util.Properties;

/**
 * Same-intent candidate reads must be truly streaming: Connector/J fetches row by row only with
 * fetchSize=Integer.MIN_VALUE; otherwise the driver buffers all rows first. Test databases such as
 * H2 reject negative fetchSize, so this is set only on MySQL connections and only for the candidate
 * scan and the work item progress scan.
 */
@Component
@Intercepts({
        @Signature(type = StatementHandler.class, method = "prepare",
                args = {Connection.class, Integer.class})
})
public class IntentCandidateStreamingInterceptor implements Interceptor {

    private static final Logger LOG = LoggerFactory.getLogger(IntentCandidateStreamingInterceptor.class);

    static final String STATEMENT_ID =
            "com.aliyun.autowonder.workitem.WorkitemDao.streamIntentCandidates";

    private static final String PROGRESS_STATEMENT_ID =
            "com.aliyun.autowonder.dispatch.DispatchRuntimeEventDao.streamForProgress";

    @Override
    public Object intercept(Invocation invocation) throws Throwable {
        Object prepared = invocation.proceed();
        if (!(prepared instanceof Statement)) {
            return prepared;
        }
        String statementId = mappedStatementId(invocation.getTarget());
        try {
            configure((Statement) prepared, (Connection) invocation.getArgs()[0], statementId);
        } catch (SQLException | RuntimeException ignored) {
            if (PROGRESS_STATEMENT_ID.equals(statementId)) {
                ((Statement) prepared).close();
                throw ignored;
            }
            // A failed setting does not block the query: candidate input is still protected by the application byte limit and query window.
            LOG.warn("duplicate intent streaming fetch size was not applied: {}", ignored.getMessage());
        }
        return prepared;
    }

    void configure(Statement statement, Connection connection, String statementId) throws SQLException {
        if (connection == null || !STATEMENT_ID.equals(statementId) && !PROGRESS_STATEMENT_ID.equals(statementId)) {
            return;
        }
        String product = connection.getMetaData().getDatabaseProductName();
        if (product != null && product.toLowerCase(Locale.ROOT).contains("mysql")) {
            statement.setFetchSize(Integer.MIN_VALUE);
        }
    }

    private static String mappedStatementId(Object target) {
        Object current = target;
        for (int depth = 0; depth < 5 && current != null; depth++) {
            // JDK proxies from other plugins also implement StatementHandler; unwrap before reading internal fields.
            if (Proxy.isProxyClass(current.getClass())) {
                current = pluginTarget(current);
                continue;
            }
            if (!(current instanceof StatementHandler)) {
                return null;
            }
            try {
                Object mapped = SystemMetaObject.forObject(current).getValue("delegate.mappedStatement");
                return mapped instanceof MappedStatement ? ((MappedStatement) mapped).getId() : null;
            } catch (RuntimeException unavailable) {
                return null;
            }
        }
        return null;
    }

    /** When other MyBatis plugins wrap the outside, target is Plugin's JDK proxy; unwrap layer by layer to find the real handler. */
    private static Object pluginTarget(Object candidate) {
        if (!Proxy.isProxyClass(candidate.getClass())) {
            return null;
        }
        InvocationHandler handler = Proxy.getInvocationHandler(candidate);
        if (!(handler instanceof Plugin)) {
            return null;
        }
        try {
            Field target = Plugin.class.getDeclaredField("target");
            target.setAccessible(true);
            return target.get(handler);
        } catch (ReflectiveOperationException unavailable) {
            return null;
        }
    }

    @Override
    public Object plugin(Object target) {
        return Plugin.wrap(target, this);
    }

    @Override
    public void setProperties(Properties properties) {
    }
}

package com.aliyun.autowonder.user;

import com.aliyun.autowonder.audit.AuditLogRecord;
import com.aliyun.autowonder.audit.AuditLogService;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Audit persistence for platform-level user operations (delete/restore/reset password/edit profile/employee-ID change).
 *
 * <p>audit_log.tenant_id is NOT NULL, but platform-level operations have no natural workspace ownership: uniformly
 * use the earliest active workspace the target user joined (same ownership rule as password-reset notifications,
 * see requirement §8.1); if the target user has no active workspace, fall back to the operator's own workspace;
 * if neither exists, skip and log a warning — never interrupt the business operation because ownership is missing.
 */
final class UserPlatformAudit {

    private static final Logger LOGGER = LoggerFactory.getLogger(UserPlatformAudit.class);
    static final String ACTOR_HUMAN = "HUMAN";
    static final String MODULE_USER = "USER";
    static final String TARGET_TYPE_USER = "USER";

    private UserPlatformAudit() {
    }

    static Long resolveTenantId(WorkspaceMemberDao memberDao, Long targetUserId, Long operatorId) {
        Long tenantId = memberDao.findEarliestActiveWorkspaceId(targetUserId);
        return tenantId != null ? tenantId : memberDao.findEarliestActiveWorkspaceId(operatorId);
    }

    static void record(AuditLogService auditLogService, Long tenantId, Long operatorId,
                       String action, Long targetUserId, String targetName) {
        if (tenantId == null) {
            LOGGER.warn("User {} audit skipped: no active workspace for target or operator, operatorId={} targetId={}",
                    action, operatorId, targetUserId);
            return;
        }
        AuditLogRecord record = new AuditLogRecord();
        record.setTenantId(tenantId);
        record.setActorId(operatorId);
        record.setActorType(ACTOR_HUMAN);
        record.setModule(MODULE_USER);
        record.setAction(action);
        record.setTargetType(TARGET_TYPE_USER);
        record.setTargetId(targetUserId);
        record.setTriggerType("EVENT");
        record.setTriggerSource("WEB");
        record.setEventType(action);
        record.detail("operatorId", operatorId)
                .detail("targetUserId", targetUserId)
                .detail("targetName", targetName);
        auditLogService.recordRequired(record);
    }
}

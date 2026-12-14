package com.aliyun.autowonder.feature;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.feature.dto.FeatureSwitchVO;
import com.aliyun.autowonder.feature.dto.UpdateFeatureSwitchRequest;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Global feature switches. Reads never write to the database: missing rows use their respective
 * defaults, and upgrades keep the defaults. Each key has its own stored row and version, so
 * updating the switches separately never overwrites one another.
 */
@Service
public class PlatformFeatureSwitchService {

    public static final String DUPLICATE_INTENT_KEY = "duplicateWorkitemIntentEnabled";
    public static final String USER_REGISTRATION_REVIEW_KEY = "userRegistrationReviewEnabled";
    public static final String WORKSPACE_CREATION_DEFAULT_ALLOWED_KEY = "workspaceCreationDefaultAllowed";

    private final PlatformFeatureSwitchDao featureSwitchDao;

    public PlatformFeatureSwitchService(PlatformFeatureSwitchDao featureSwitchDao) {
        this.featureSwitchDao = featureSwitchDao;
    }

    public FeatureSwitchVO get() {
        PlatformFeatureSwitchDO duplicate = featureSwitchDao.findByKey(DUPLICATE_INTENT_KEY);
        PlatformFeatureSwitchDO registrationReview = featureSwitchDao.findByKey(USER_REGISTRATION_REVIEW_KEY);
        PlatformFeatureSwitchDO workspaceCreation = featureSwitchDao.findByKey(WORKSPACE_CREATION_DEFAULT_ALLOWED_KEY);

        FeatureSwitchVO vo = new FeatureSwitchVO();
        vo.setDuplicateWorkitemIntentEnabled(isEnabled(duplicate));
        vo.setVersion(versionOf(duplicate));
        vo.setUserRegistrationReviewEnabled(isEnabled(registrationReview));
        vo.setUserRegistrationReviewVersion(versionOf(registrationReview));
        // When the row is missing, workspace creation is allowed by default, consistent with historical behavior.
        vo.setWorkspaceCreationDefaultAllowed(workspaceCreation == null || isEnabled(workspaceCreation));
        vo.setWorkspaceCreationDefaultAllowedVersion(versionOf(workspaceCreation));
        return vo;
    }

    /** Background detection reads the same global value; any read failure is treated as disabled, and the caller logs diagnostics. */
    public boolean duplicateIntentEnabled() {
        return isEnabled(featureSwitchDao.findByKey(DUPLICATE_INTENT_KEY));
    }

    /** Reads this value only once within the registration transaction. */
    public boolean registrationReviewEnabled() {
        return isEnabled(featureSwitchDao.findByKey(USER_REGISTRATION_REVIEW_KEY));
    }

    /** Default permission for workspace creation; a missing row means allowed. */
    public boolean workspaceCreationDefaultAllowed() {
        PlatformFeatureSwitchDO row = featureSwitchDao.findByKey(WORKSPACE_CREATION_DEFAULT_ALLOWED_KEY);
        return row == null || isEnabled(row);
    }

    @Transactional
    public FeatureSwitchVO update(long userId, UpdateFeatureSwitchRequest request) {
        applyIfPresent(DUPLICATE_INTENT_KEY, request.getDuplicateWorkitemIntentEnabled(),
                request.getExpectedVersion(), userId);
        applyIfPresent(USER_REGISTRATION_REVIEW_KEY, request.getUserRegistrationReviewEnabled(),
                request.getUserRegistrationReviewVersion(), userId);
        applyIfPresent(WORKSPACE_CREATION_DEFAULT_ALLOWED_KEY, request.getWorkspaceCreationDefaultAllowed(),
                request.getWorkspaceCreationDefaultAllowedVersion(), userId);
        return get();
    }

    /** Only updates switches explicitly submitted this time; switches not submitted keep their current values. */
    private void applyIfPresent(String key, Boolean requestedValue, Integer requestedVersion, long userId) {
        if (requestedValue == null) {
            return;
        }
        boolean enabled = requestedValue;
        int expectedVersion = requestedVersion == null ? 0 : requestedVersion;
        int updated = featureSwitchDao.updateEnabled(key, enabled ? 1 : 0, expectedVersion, userId);
        if (updated == 0) {
            if (expectedVersion != 0 || featureSwitchDao.findByKey(key) != null) {
                throw new BizException(ErrorCode.FEATURE_SWITCH_VERSION_CONFLICT);
            }
            PlatformFeatureSwitchDO row = new PlatformFeatureSwitchDO();
            row.setSwitchKey(key);
            row.setEnabled(enabled ? 1 : 0);
            row.setModifierId(userId);
            try {
                featureSwitchDao.insert(row);
            } catch (DuplicateKeyException concurrentInsert) {
                throw new BizException(ErrorCode.FEATURE_SWITCH_VERSION_CONFLICT);
            }
        }
    }

    private static boolean isEnabled(PlatformFeatureSwitchDO row) {
        return row != null && Integer.valueOf(1).equals(row.getEnabled());
    }

    private static int versionOf(PlatformFeatureSwitchDO row) {
        return row == null || row.getVersion() == null ? 0 : row.getVersion();
    }
}

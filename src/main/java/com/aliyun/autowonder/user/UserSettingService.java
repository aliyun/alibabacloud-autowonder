package com.aliyun.autowonder.user;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.dto.UserSettingVO;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Reads and writes user-level preferences. userId is always passed in by the caller from the login context and
 * participates in the filter of every DAO statement, so a user cannot read or write anyone else's settings.
 */
@Service
public class UserSettingService {

    /** Aligned with user_setting.setting_key VARCHAR(128). */
    static final int MAX_KEY_LENGTH = 128;
    /** Preferences are lightweight values; cap the size so the JSON column is not abused as general object storage for huge content. */
    static final int MAX_VALUE_JSON_LENGTH = 65536;

    private final UserSettingDao userSettingDao;

    public UserSettingService(UserSettingDao userSettingDao) {
        this.userSettingDao = userSettingDao;
    }

    /** Recipient preference is global per user; infrastructure failures remain failures. */
    public Locale recipientLocale(long userId) {
        UserSettingDO row = userSettingDao.findLive(userId, "ui.locale");
        if (row != null && row.getValueJson() != null) {
            try {
                Object value = JSON.parse(row.getValueJson());
                if (value instanceof String tag && "en-US".equals(tag)) return Locale.US;
            } catch (RuntimeException malformedJson) {
                // Invalid or unsupported stored scalars use the creation-language default.
            }
        }
        return Locale.CHINA;
    }

    /** When never set, returns a VO with the key populated and valueJson null, so callers need not distinguish "no record" from "no response". */
    public UserSettingVO get(long userId, String key) {
        validateKey(key);
        return toVO(key, userSettingDao.findLive(userId, key));
    }

    public List<UserSettingVO> listByUser(long userId) {
        List<UserSettingVO> result = new ArrayList<>();
        for (UserSettingDO row : userSettingDao.listByUser(userId)) {
            result.add(toVO(row.getSettingKey(), row));
        }
        return result;
    }

    @Transactional
    public UserSettingVO upsert(long userId, String key, String valueJson) {
        validateKey(key);
        String normalized = normalizeValueJson(valueJson);
        UserSettingDO existing = userSettingDao.findByUk(userId, key);
        if (existing == null) {
            UserSettingDO row = new UserSettingDO();
            row.setUserId(userId);
            row.setSettingKey(key);
            row.setValueJson(normalized);
            row.setCreatorId(userId);
            row.setModifierId(userId);
            try {
                userSettingDao.insert(row);
            } catch (DuplicateKeyException e) {
                // Concurrent first write: two requests both find no existing row and both insert; the later one
                // collides with uk_user_setting. The unique key is exactly (user_id, setting_key), so converting to
                // an update of the same row persists idempotently instead of amplifying the race into a 500
                // (the delivery review of work item 55511 already flagged this race).
                UserSettingDO raced = userSettingDao.findByUk(userId, key);
                if (raced == null) {
                    throw e;
                }
                userSettingDao.update(raced.getId(), userId, normalized, userId);
            }
        } else {
            userSettingDao.update(existing.getId(), userId, normalized, userId);
        }
        UserSettingVO vo = new UserSettingVO();
        vo.setKey(key);
        vo.setValueJson(normalized);
        return vo;
    }

    /** Idempotent: deleting a nonexistent key returns immediately, so the frontend can implement "restore defaults" as a single delete. */
    @Transactional
    public void delete(long userId, String key) {
        validateKey(key);
        UserSettingDO existing = userSettingDao.findByUk(userId, key);
        if (existing == null) {
            return;
        }
        userSettingDao.softDelete(existing.getId(), userId);
    }

    private void validateKey(String key) {
        if (key == null || key.isBlank() || key.length() > MAX_KEY_LENGTH) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
    }

    /**
     * Parse as JSON once before persisting: value_json is a MySQL JSON column, and invalid text would make the
     * INSERT throw a raw SQL exception and surface as a 500; convert it to a readable parameter error up front.
     * null means clearing the value and is valid input.
     */
    private String normalizeValueJson(String valueJson) {
        if (valueJson == null) {
            return null;
        }
        if (valueJson.isBlank() || valueJson.length() > MAX_VALUE_JSON_LENGTH) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        try {
            JSON.parse(valueJson);
        } catch (RuntimeException e) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        return valueJson;
    }

    private UserSettingVO toVO(String key, UserSettingDO row) {
        UserSettingVO vo = new UserSettingVO();
        vo.setKey(key);
        vo.setValueJson(row == null ? null : row.getValueJson());
        return vo;
    }
}

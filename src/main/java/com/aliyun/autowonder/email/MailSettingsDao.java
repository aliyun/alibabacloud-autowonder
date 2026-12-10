package com.aliyun.autowonder.email;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface MailSettingsDao {
    MailSettingsDO find();

    int insert(MailSettingsDO row);

    /** Optimistic-lock update of the draft; active_* fields are filled by the caller based on the activation result. */
    int updateDraft(@Param("row") MailSettingsDO row, @Param("expectedVersion") long expectedVersion);

    /** Updates only the test result without advancing the version; testing does not change config content. */
    int recordTest(@Param("row") MailSettingsDO row, @Param("expectedVersion") long expectedVersion);

    /** Saves a new secret to the draft and advances the secret version; config unchanged; the draft-version conditional update prevents concurrent overwrites. */
    int updateDraftSecret(@Param("secretRef") String secretRef, @Param("secretVersion") long secretVersion,
                          @Param("updatedBy") Long updatedBy,
                          @Param("expectedVersion") long expectedVersion);
}

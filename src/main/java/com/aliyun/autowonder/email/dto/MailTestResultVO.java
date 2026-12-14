package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Test send result: success only means the SMTP service accepted the mail, not final delivery. */
@Getter
@Setter
public class MailTestResultVO {
    private boolean success;
    /** Sanitized failure classification, rendered by the frontend per language; null on success. */
    private String failureCode;
    private String fingerprint;
    private Date testedAt;
    private MailSettingsVO settings;
}

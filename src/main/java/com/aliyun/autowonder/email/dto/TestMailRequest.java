package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

/** Test send using the current form (including unsaved fields and the retained secret); a successful test does not auto-save the config. */
@Getter
@Setter
public class TestMailRequest extends UpdateMailSettingsRequest {
    private String recipient;
}

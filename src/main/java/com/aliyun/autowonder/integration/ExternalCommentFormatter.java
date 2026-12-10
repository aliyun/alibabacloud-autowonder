package com.aliyun.autowonder.integration;

import org.springframework.stereotype.Component;

@Component
public class ExternalCommentFormatter {

    public String format(String identityName, String sourceText, String body) {
        String name = blank(identityName) ? "System" : identityName.trim();
        String source = blank(sourceText) ? "AutoWonder System" : sourceText.trim();
        String content = body == null ? "" : body.trim();
        return "AutoWonder · " + name + "\n"
                + "Source: " + source + "\n\n"
                + content;
    }

    private boolean blank(String value) {
        return value == null || value.isBlank();
    }
}

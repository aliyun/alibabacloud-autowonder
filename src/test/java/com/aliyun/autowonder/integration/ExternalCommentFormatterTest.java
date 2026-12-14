package com.aliyun.autowonder.integration;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class ExternalCommentFormatterTest {

    @Test
    void formatsAutoWonderSignatureWithIdentityAndBody() {
        ExternalCommentFormatter formatter = new ExternalCommentFormatter();

        String content = formatter.format("R&D agent", "Agent: coding-agent-01 (ID: 10001)",
                "Implementation completed, MR: https://example.com/mr/1");

        assertEquals("""
                AutoWonder · R&D agent
                Source: Agent: coding-agent-01 (ID: 10001)

                Implementation completed, MR: https://example.com/mr/1""", content);
    }

    @Test
    void fallsBackToSystemIdentity() {
        ExternalCommentFormatter formatter = new ExternalCommentFormatter();

        String content = formatter.format(null, null, "Sync status");

        assertEquals("""
                AutoWonder · System
                Source: AutoWonder System

                Sync status""", content);
    }
}

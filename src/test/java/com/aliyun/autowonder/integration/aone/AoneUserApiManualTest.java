package com.aliyun.autowonder.integration.aone;

import com.aliyun.autowonder.json.JSONObject;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * Manually verifies whether an Aone comment userId can be resolved to a real identity through UserApiFacade.
 *
 * <p>Not executed automatically by regular tests or CI. Run with:</p>
 * <pre>
 * AONE_ACCESS_SECRET='...' mvn -Dtest=AoneUserApiManualTest \
 *   -Daone.manual.user-api.enabled=true test
 * </pre>
 *
 * <p>Optional environment variables: AONE_USER_ID, AONE_BASE_URL, AONE_CLIENT_KEY, AONE_REGION_ID.</p>
 */
class AoneUserApiManualTest {

    private static final String DEFAULT_BASE_URL = "http://aone-api.alibaba-inc.com";
    private static final String DEFAULT_CLIENT_KEY = "terraform-competition-dashboard";
    private static final String DEFAULT_REGION_ID = "1";
    // userId of comment 126034247; the comment's author can be verified as Chenyi via A1.
    private static final String DEFAULT_USER_ID = "48730503";

    @Test
    void getByIdReturnsIdentityForCommentAuthor() {
        assumeTrue(Boolean.getBoolean("aone.manual.user-api.enabled"),
                "Manual execution only: add -Daone.manual.user-api.enabled=true");

        String accessSecret = requiredEnv("AONE_ACCESS_SECRET");
        String userId = envOrDefault("AONE_USER_ID", DEFAULT_USER_ID);
        AoneOpenApiConfig config = new AoneOpenApiConfig(
                envOrDefault("AONE_BASE_URL", DEFAULT_BASE_URL),
                envOrDefault("AONE_CLIENT_KEY", DEFAULT_CLIENT_KEY),
                accessSecret,
                envOrDefault("AONE_REGION_ID", DEFAULT_REGION_ID));

        JSONObject result = new AoneOpenApiClient(AoneClientTestSupport.enabledProperties()).get(config,
                "/ak/project/openapi/UserApiFacade/getById", Map.of("id", userId));

        assertNotNull(result);
        System.out.println("Aone user lookup identity=" + identitySummary(result));
    }

    private static String requiredEnv(String name) {
        String value = System.getenv(name);
        assumeTrue(value != null && !value.isBlank(), "Missing environment variable " + name);
        return value;
    }

    private static String envOrDefault(String name, String defaultValue) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? defaultValue : value;
    }

    /** Print only identity fields to avoid writing unrelated user-profile fields into console logs. */
    private static JSONObject identitySummary(JSONObject result) {
        Map<String, Object> summary = new LinkedHashMap<>();
        for (String field : new String[]{"id", "userId", "staffId", "nickName", "realName", "name", "displayName"}) {
            if (result.containsKey(field)) {
                summary.put(field, result.get(field));
            }
        }
        return new JSONObject(summary);
    }
}

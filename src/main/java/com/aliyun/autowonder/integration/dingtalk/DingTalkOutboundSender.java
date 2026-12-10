package com.aliyun.autowonder.integration.dingtalk;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class DingTalkOutboundSender {

    public static final String DEFAULT_BASE_URL = "https://api.dingtalk.com";

    /** Narrow interface: POST returns the response body string; the real implementation talks to the DingTalk gateway. */
    public interface HttpExchange {
        String post(String url, String jsonBody, java.util.Map<String, String> headers);
    }

    private static final class TokenEntry {
        String token;
        long expireAtMs;
    }

    private final HttpExchange http;
    private final ConcurrentHashMap<TokenCacheKey, TokenEntry> tokenCache =
            new ConcurrentHashMap<>();

    public DingTalkOutboundSender(HttpExchange http) {
        this.http = http;
    }

    /**
     * Fetch (and cache) the access token. TODO(#DingTalk): align with the real token endpoint and response fields.
     */
    public String accessToken(String appKey, String appSecret, String baseUrl, long nowMs) {
        String resolvedBaseUrl = resolveBaseUrl(baseUrl);
        TokenCacheKey cacheKey =
                new TokenCacheKey(appKey, resolvedBaseUrl, fingerprint(appSecret));
        TokenEntry e = tokenCache.get(cacheKey);
        if (e != null && e.expireAtMs > nowMs + 60_000) {
            return e.token;
        }
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("appKey", appKey);
        payload.put("appSecret", appSecret);
        String resp = http.post(resolvedBaseUrl + "/v1.0/oauth2/accessToken",
                payload.toJSONString(), java.util.Map.of());
        String token = com.aliyun.autowonder.json.JSON.parseObject(resp).getString("accessToken");
        long expiresIn = com.aliyun.autowonder.json.JSON.parseObject(resp).getLongValue("expireIn");
        if (token == null || token.isBlank()) {
            throw new IllegalStateException("DingTalk access token response is incomplete");
        }
        TokenEntry ne = new TokenEntry();
        ne.token = token;
        ne.expireAtMs = nowMs + (expiresIn > 0 ? expiresIn * 1000 : 7200_000);
        tokenCache.put(cacheKey, ne);
        return token;
    }

    /**
     * The bot proactively sends markdown to a conversation. TODO(#DingTalk): align with the real endpoint / request body.
     */
    public void sendMarkdown(String appKey, String appSecret, String baseUrl, String robotCode,
            String openConversationId, String markdown, long nowMs) {
        sendGroupMarkdown(appKey, appSecret, baseUrl, robotCode, openConversationId, markdown,
                List.of(), nowMs);
    }

    public void sendSessionWebhookMarkdown(String sessionWebhook, String markdown,
            List<String> atUserIds) {
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("msgtype", "markdown");

        com.aliyun.autowonder.json.JSONObject markdownPayload = new com.aliyun.autowonder.json.JSONObject(true);
        markdownPayload.put("title", "Auto Wonder");
        markdownPayload.put("text", markdown);
        payload.put("markdown", markdownPayload);

        com.aliyun.autowonder.json.JSONObject at = new com.aliyun.autowonder.json.JSONObject(true);
        at.put("isAtAll", false);
        at.put("atUserIds", atUserIds == null ? List.of() : atUserIds);
        payload.put("at", at);

        http.post(sessionWebhook, payload.toJSONString(), Map.of());
    }

    public void sendSessionWebhookText(String sessionWebhook, String text, List<String> atUserIds) {
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("msgtype", "text");

        com.aliyun.autowonder.json.JSONObject textPayload = new com.aliyun.autowonder.json.JSONObject(true);
        textPayload.put("content", text);
        payload.put("text", textPayload);

        com.aliyun.autowonder.json.JSONObject at = new com.aliyun.autowonder.json.JSONObject(true);
        at.put("isAtAll", false);
        at.put("atUserIds", atUserIds == null ? List.of() : atUserIds);
        payload.put("at", at);

        http.post(sessionWebhook, payload.toJSONString(), Map.of());
    }

    public void sendGroupMarkdown(String appKey, String appSecret, String baseUrl, String robotCode,
            String openConversationId, String markdown, List<String> atUserIds, long nowMs) {
        String resolvedBaseUrl = resolveBaseUrl(baseUrl);
        String token = accessToken(appKey, appSecret, baseUrl, nowMs);
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("robotCode", robotCode);
        payload.put("openConversationId", openConversationId);
        payload.put("msgKey", "sampleMarkdown");
        com.aliyun.autowonder.json.JSONObject param = new com.aliyun.autowonder.json.JSONObject(true);
        param.put("title", "Auto Wonder");
        param.put("text", markdown);
        if (atUserIds != null && !atUserIds.isEmpty()) {
            param.put("atUserIds", atUserIds);
        }
        payload.put("msgParam", param.toJSONString());
        http.post(resolvedBaseUrl + "/v1.0/robot/groupMessages/send", payload.toJSONString(),
                Map.of("x-acs-dingtalk-access-token", token));
    }

    public void sendGroupText(String appKey, String appSecret, String baseUrl, String robotCode,
            String openConversationId, String text, List<String> atUserIds, long nowMs) {
        String resolvedBaseUrl = resolveBaseUrl(baseUrl);
        String token = accessToken(appKey, appSecret, baseUrl, nowMs);
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("robotCode", robotCode);
        payload.put("openConversationId", openConversationId);
        payload.put("msgKey", "sampleText");
        com.aliyun.autowonder.json.JSONObject param = new com.aliyun.autowonder.json.JSONObject(true);
        param.put("content", text);
        if (atUserIds != null && !atUserIds.isEmpty()) {
            param.put("atUserIds", atUserIds);
        }
        payload.put("msgParam", param.toJSONString());
        http.post(resolvedBaseUrl + "/v1.0/robot/groupMessages/send", payload.toJSONString(),
                Map.of("x-acs-dingtalk-access-token", token));
    }

    public void sendSingleMarkdown(String appKey, String appSecret, String baseUrl, String robotCode,
            List<String> userIds, String markdown, long nowMs) {
        String resolvedBaseUrl = resolveBaseUrl(baseUrl);
        String token = accessToken(appKey, appSecret, baseUrl, nowMs);
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("robotCode", robotCode);
        payload.put("userIds", userIds == null ? List.of() : userIds);
        payload.put("msgKey", "sampleMarkdown");
        com.aliyun.autowonder.json.JSONObject param = new com.aliyun.autowonder.json.JSONObject(true);
        param.put("title", "Auto Wonder");
        param.put("text", markdown);
        payload.put("msgParam", param.toJSONString());
        http.post(resolvedBaseUrl + "/v1.0/robot/oToMessages/batchSend", payload.toJSONString(),
                Map.of("x-acs-dingtalk-access-token", token));
    }

    public void replyReceivedEmotion(String appKey, String appSecret, String baseUrl,
            String robotCode, String openConversationId, String openMsgId, String emotionName,
            long nowMs) {
        sendEmotion(appKey, appSecret, baseUrl, robotCode, openConversationId, openMsgId,
                "/v1.0/robot/emotion/reply", emotionName, nowMs);
    }

    public void recallReceivedEmotion(String appKey, String appSecret, String baseUrl,
            String robotCode, String openConversationId, String openMsgId, String emotionName,
            long nowMs) {
        sendEmotion(appKey, appSecret, baseUrl, robotCode, openConversationId, openMsgId,
                "/v1.0/robot/emotion/recall", emotionName, nowMs);
    }

    private void sendEmotion(String appKey, String appSecret, String baseUrl, String robotCode,
            String openConversationId, String openMsgId, String path, String emotionName,
            long nowMs) {
        String resolvedBaseUrl = resolveBaseUrl(baseUrl);
        String token = accessToken(appKey, appSecret, baseUrl, nowMs);
        com.aliyun.autowonder.json.JSONObject payload = new com.aliyun.autowonder.json.JSONObject(true);
        payload.put("robotCode", robotCode);
        payload.put("openConversationId", openConversationId);
        payload.put("openMsgId", openMsgId);
        payload.put("emotionType", 2);
        payload.put("emotionName", emotionName);
        com.aliyun.autowonder.json.JSONObject textEmotion = new com.aliyun.autowonder.json.JSONObject(true);
        textEmotion.put("emotionId", "2659900");
        textEmotion.put("emotionName", emotionName);
        textEmotion.put("text", emotionName);
        textEmotion.put("backgroundId", "im_bg_1");
        payload.put("textEmotion", textEmotion);
        http.post(resolvedBaseUrl + path, payload.toJSONString(),
                java.util.Map.of("x-acs-dingtalk-access-token", token));
    }

    private String resolveBaseUrl(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return DEFAULT_BASE_URL;
        }
        return baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
    }

    private static String fingerprint(String secret) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((secret == null ? "" : secret).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private record TokenCacheKey(String appKey, String baseUrl, String credentialFingerprint) {
    }
}

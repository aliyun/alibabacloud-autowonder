package com.aliyun.autowonder.harness;

import java.util.List;
import java.util.Locale;

/**
 * A model family declared in the release manifest: matched by the live catalog's labels and IDs,
 * so model IDs are never hard-coded into business prompts.
 */
public record HarnessModelFamily(String name, List<String> labelContains, List<String> labelExcludes,
        List<String> idPrefixes, List<String> idPrefixExcludes, List<String> excludeIds) {

    public boolean matches(String modelId, String label) {
        if (modelId == null || modelId.isBlank()) {
            return false;
        }
        String id = modelId.toLowerCase(Locale.ROOT);
        String idLower = id;
        if (excludeIds.stream().map(value -> value.toLowerCase(Locale.ROOT)).anyMatch(idLower::equals)) {
            return false;
        }
        String text = (label == null ? "" : label).toLowerCase(Locale.ROOT);
        if (!labelContains.isEmpty()
                && labelContains.stream().map(value -> value.toLowerCase(Locale.ROOT)).anyMatch(term -> !text.contains(term))) {
            return false;
        }
        if (labelExcludes.stream().map(value -> value.toLowerCase(Locale.ROOT)).anyMatch(text::contains)) {
            return false;
        }
        boolean prefixMatched = idPrefixes.isEmpty()
                || idPrefixes.stream().map(value -> value.toLowerCase(Locale.ROOT)).anyMatch(id::startsWith);
        if (!prefixMatched) {
            return false;
        }
        return idPrefixExcludes.stream().map(value -> value.toLowerCase(Locale.ROOT)).noneMatch(id::startsWith);
    }
}

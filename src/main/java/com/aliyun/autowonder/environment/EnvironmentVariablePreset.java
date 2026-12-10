package com.aliyun.autowonder.environment;

import com.aliyun.autowonder.common.i18n.SystemLabelKeys;

/**
 * Preset entries for the environment variable library. The server records the description source
 * key only for registered preset keys whose variable name matches; unregistered keys, name
 * mismatches, or user edits to the description/name invalidate the source key, and the description
 * is displayed as the user's original text.
 */
public enum EnvironmentVariablePreset {
    QODER("qoder", "QODER_PERSONAL_ACCESS_TOKEN", SystemLabelKeys.ENV_PRESET_QODER),
    QODER_CN("qodercn", "QODERCN_PERSONAL_ACCESS_TOKEN", SystemLabelKeys.ENV_PRESET_QODER_CN);

    private final String key;
    private final String variableName;
    private final String labelKey;

    EnvironmentVariablePreset(String key, String variableName, String labelKey) {
        this.key = key;
        this.variableName = variableName;
        this.labelKey = labelKey;
    }

    /**
     * Resolves the preset description source key; returns null when the preset key is unregistered
     * or does not match the variable name, so forged sources are never accepted.
     */
    public static String labelKeyFor(String presetKey, String variableName) {
        if (presetKey == null || variableName == null) {
            return null;
        }
        for (EnvironmentVariablePreset preset : values()) {
            if (preset.key.equals(presetKey)) {
                return preset.variableName.equals(variableName) ? preset.labelKey : null;
            }
        }
        return null;
    }
}

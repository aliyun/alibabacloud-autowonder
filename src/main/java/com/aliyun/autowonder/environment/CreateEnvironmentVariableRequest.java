package com.aliyun.autowonder.environment;

import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Getter
@Setter
@NoArgsConstructor
public class CreateEnvironmentVariableRequest {
    private String name;
    private String value;
    private String description;
    /** Preset key selected in the frontend; the server records the description source only after validating it against a limited registry. */
    private String presetKey;

    public CreateEnvironmentVariableRequest(String name, String value, String description) {
        this(name, value, description, null);
    }

    public CreateEnvironmentVariableRequest(String name, String value, String description, String presetKey) {
        this.name = name;
        this.value = value;
        this.description = description;
        this.presetKey = presetKey;
    }
}

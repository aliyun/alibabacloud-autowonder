package com.aliyun.autowonder.agent;

import lombok.AllArgsConstructor;
import lombok.Getter;

@Getter
@AllArgsConstructor
public class AgentEnvironmentVariableRefVO {
    private final Long id;
    private final String name;
    private final String description;
    private final String value;
    /** Display key for the preset description; null once the user edits the description or renames it. */
    private final String descriptionLabelKey;
}

package com.aliyun.autowonder.harness;

import java.util.Map;

/** A Skill package bundled with the template; files maps package-relative paths to original content. */
public record HarnessSkill(String key, String name, String type, String description, Map<String, String> files) {
}

package com.aliyun.autowonder.harness;

import java.util.List;

/** An agent in the template; a null sdlc means the role does not need an SDLC. */
public record HarnessAgent(String roleCode, String name, String roleName, String businessBackground,
        String responsibilities, String evolutionMode, List<String> skillRefs, HarnessSdlc sdlc) {
}

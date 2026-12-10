package com.aliyun.autowonder.harness;

import java.util.List;

/** An SDLC flow in the template; roles without an SDLC keep null and no flow is generated. */
public record HarnessSdlc(String name, String description, String workType, List<HarnessSdlcStep> steps) {
}

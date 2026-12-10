package com.aliyun.autowonder.websocket.frame;

import lombok.Getter;
import lombok.Setter;

/**
 * The debugLog section of the TASK_DISPATCH frame (protocol contract, verbatim identical to the
 * runtime plan): {"enabled": true, "maxBytes": 209715200}. maxBytes is the hard cap for one turn's
 * log, defaulting to 200MB.
 */
@Getter
@Setter
public class DebugLogDirective {
    private Boolean enabled;
    private Long maxBytes;
}

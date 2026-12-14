package com.aliyun.autowonder.common.i18n;

import java.util.Set;

/**
 * Finite display-key registry for system-seeded/preset copy.
 *
 * <p>Only system seeding and preset write paths may use these keys; user-defined names and descriptions carry no
 * source key and are displayed verbatim by the frontend. The frontend only accepts keys declared here; unknown keys
 * safely fall back to the original text, and arbitrary server strings must never be treated as translation keys.</p>
 */
public final class SystemLabelKeys {
    public static final String STATUS_TEMPLATE_REQ = "statusTemplate.REQ";
    public static final String STATUS_TEMPLATE_TASK = "statusTemplate.TASK";
    public static final String STATUS_TEMPLATE_BUG = "statusTemplate.BUG";

    public static final String STATUS_NODE_REQ_NEW = "statusNode.REQ.new";
    public static final String STATUS_NODE_REQ_DEVELOPING = "statusNode.REQ.developing";
    public static final String STATUS_NODE_REQ_VERIFYING = "statusNode.REQ.verifying";
    public static final String STATUS_NODE_REQ_RELEASED = "statusNode.REQ.released";
    public static final String STATUS_NODE_REQ_CANCELED = "statusNode.REQ.canceled";

    public static final String STATUS_NODE_TASK_TODO = "statusNode.TASK.todo";
    public static final String STATUS_NODE_TASK_DOING = "statusNode.TASK.doing";
    public static final String STATUS_NODE_TASK_DONE = "statusNode.TASK.done";

    public static final String STATUS_NODE_BUG_OPEN = "statusNode.BUG.open";
    public static final String STATUS_NODE_BUG_FIXING = "statusNode.BUG.fixing";
    public static final String STATUS_NODE_BUG_VERIFYING = "statusNode.BUG.verifying";
    public static final String STATUS_NODE_BUG_CLOSED = "statusNode.BUG.closed";

    public static final String STATUS_TRANSITION_FORWARD = "statusTransition.forward";
    public static final String STATUS_TRANSITION_CANCEL = "statusTransition.cancel";

    public static final String ENV_PRESET_QODER = "envPreset.qoder";
    public static final String ENV_PRESET_QODER_CN = "envPreset.qodercn";

    private static final Set<String> REGISTERED = Set.of(
            STATUS_TEMPLATE_REQ, STATUS_TEMPLATE_TASK, STATUS_TEMPLATE_BUG,
            STATUS_NODE_REQ_NEW, STATUS_NODE_REQ_DEVELOPING, STATUS_NODE_REQ_VERIFYING,
            STATUS_NODE_REQ_RELEASED, STATUS_NODE_REQ_CANCELED,
            STATUS_NODE_TASK_TODO, STATUS_NODE_TASK_DOING, STATUS_NODE_TASK_DONE,
            STATUS_NODE_BUG_OPEN, STATUS_NODE_BUG_FIXING, STATUS_NODE_BUG_VERIFYING,
            STATUS_NODE_BUG_CLOSED,
            STATUS_TRANSITION_FORWARD, STATUS_TRANSITION_CANCEL,
            ENV_PRESET_QODER, ENV_PRESET_QODER_CN);

    private SystemLabelKeys() {
    }

    public static boolean isRegistered(String key) {
        return key != null && REGISTERED.contains(key);
    }
}

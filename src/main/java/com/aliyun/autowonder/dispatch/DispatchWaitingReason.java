package com.aliyun.autowonder.dispatch;

/** Closed scheduling outcomes: retryable states remain queued; permanent states fail visibly. */
public enum DispatchWaitingReason {
    NO_EXECUTOR_CAPACITY(true, "Waiting for available executor capacity"),
    CAPACITY_LOCK_BUSY(true, "Waiting for the scheduling capacity lock"),
    EXECUTOR_AT_CAPACITY(true, "Executor capacity is full; waiting to retry"),
    EXECUTOR_RECOVERING(true, "The executor is recovering local tasks"),
    NO_EXECUTOR_ONLINE(true, "Waiting for an executor to come online"),
    AGENT_NOT_PUBLISHED(false, "The agent has not been published"),
    AGENT_VERSION_NOT_FOUND(false, "The published version does not exist"),
    RUNTIME_INCOMPATIBLE(false, "The executor version is incompatible"),
    SELECTION_INTERNAL_ERROR(false, "Internal scheduler error; the task was not dispatched");

    private final boolean retryable;
    private final String userMessage;

    DispatchWaitingReason(boolean retryable, String userMessage) {
        this.retryable = retryable;
        this.userMessage = userMessage;
    }

    public boolean retryable() { return retryable; }
    public String userMessage() { return userMessage; }
    public String error() { return name() + ": " + userMessage; }
}

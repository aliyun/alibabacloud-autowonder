package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

/**
 * One command in the slash-command snapshot. Commands are conversation-level capability data, used
 * only for the frontend's `/`-triggered command palette completion; they do not enter the turn event stream.
 */
@Data
public class ClarificationSlashCommandVO {
    private String name;
    private String description;
    private Input input;

    @Data
    public static class Input {
        private String hint;
    }
}

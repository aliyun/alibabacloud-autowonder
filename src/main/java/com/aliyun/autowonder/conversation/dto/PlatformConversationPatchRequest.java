package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

@Data
public class PlatformConversationPatchRequest {
    /** Non-null renames; after a rename the title source is fixed to USER and will never be overwritten by auto titles again. */
    private String title;
    /** true archives, false unarchives, null leaves the archive state untouched this time. */
    private Boolean archived;
}

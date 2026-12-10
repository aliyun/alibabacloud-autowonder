package com.aliyun.autowonder.conversation.dto;

import lombok.Builder;
import lombok.Data;

import java.util.Date;
import java.util.List;

@Data
@Builder
public class PlatformConversationVO {
    private boolean questionHistoryPaged;
    private Long id;
    /** The immutable conversation owner; the frontend decides whether to show write-operation entries based on this. */
    private Long ownerUserId;
    /** Whether the current caller is the Owner; false for grantees, who can only read. */
    private boolean owner;
    private Long agentId;
    private String agentName;
    private String channelConversationId;
    private String title;
    /** AUTO means the server generated it from the first message; USER means the user renamed it and it will no longer be auto-overwritten. */
    private String titleSource;
    private String status;
    private boolean executorOnline;
    private boolean streamingSupported;
    private boolean cancelSupported;
    private boolean acpInteractionSupported;
    /** Whether the runtime can receive the Owner's selected file manifest. */
    private boolean attachmentManifestSupported;
    /** Whether the runtime can return generated files for preview and download. */
    private boolean artifactOutputSupported;
    /** Whether the runtime can accept a parameter-frozen action plan; when false the frontend must hide all write operations. */
    private boolean actionPlanSupported;
    private String cliSessionRef;
    private String processingStatus;
    private Long processingTurnId;
    private Date archivedAt;
    private Date lastTurnAt;
    private Date gmtCreate;
    /** Populated only by the detail API. */
    private List<PlatformTurnVO> turns;
    private boolean turnsHasMore;
    private Long nextBeforeTurnId;
    /** Detail API only, and visible only to the Owner: the share list itself is private. */
    private List<PlatformShareVO> shares;
    /** Populated only by the detail API: restores unresolved question cards after a page refresh. */
    private List<ClarificationElicitationVO> pendingElicitations;
    private List<ClarificationElicitationVO> answerDeliveries;
    /** Bounded settled questions, including expired and legacy answers; detail only. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private List<ClarificationElicitationVO> questionHistory;
    /** Populated only by the detail API: the slash-command snapshot. */
    private List<ClarificationSlashCommandVO> availableCommands;
}

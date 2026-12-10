package com.aliyun.autowonder.conversation.dto;

import lombok.Builder;
import lombok.Data;
import java.util.Date;
import java.util.List;

@Data
@Builder
public class ClarificationConversationVO {
    private boolean questionHistoryPaged;
    private Long id;
    private Long agentId;
    private String agentName;
    private String channelConversationId;
    private String status;
    private boolean executorOnline;
    private boolean streamingSupported;
    private boolean cancelSupported;
    /** True when the executor declares CONVERSATION_ACP_INTERACTION_V1; the frontend enables card interaction based on this. */
    private boolean acpInteractionSupported;
    private String cliSessionRef;
    private String processingStatus;
    private Long processingTurnId;
    private Date lastTurnAt;
    private Date gmtCreate;
    private List<ClarificationTurnVO> turns;
    private boolean turnsHasMore;
    private Long nextBeforeTurnId;
    /** Populated only by the detail API: restores unresolved question cards after a page refresh. */
    private List<ClarificationElicitationVO> pendingElicitations;
    private List<ClarificationElicitationVO> answerDeliveries;
    /** Bounded settled questions, including expired and legacy answers; detail only. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private List<ClarificationElicitationVO> questionHistory;
    /** Populated only by the detail API: the slash-command snapshot cached by the last probe, shown instantly when the frontend opens (may be empty). */
    private List<ClarificationSlashCommandVO> availableCommands;
}

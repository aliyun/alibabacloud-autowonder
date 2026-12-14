package com.aliyun.autowonder.conversation.dto;

import lombok.Builder;
import lombok.Data;

import java.util.Date;

/**
 * Echo of unresolved question cards. After a browser refresh the frontend restores cards from this,
 * instead of stranding the user on a blank spot with neither a question nor an input box.
 */
@Data
@Builder
public class ClarificationElicitationVO {
    private Long historyId;
    private boolean contentHasMore;
    private String requestId;
    private Long turnId;
    private String mode;
    private String message;
    /** ACP requestedSchema passed through verbatim; the frontend renders the form per JSON Schema. */
    private String requestedSchema;
    private String status;
    private String answerId;
    private String deliveryStatus;
    private String answerJson;
    private Integer dispatchAttempt;
    private Date gmtCreate;

    public static ClarificationElicitationVO fromDelivery(com.aliyun.autowonder.conversation.AgentConversationElicitationDO row) {
        return ClarificationElicitationVO.builder().historyId(row.getId()).contentHasMore(row.isHistoryContentHasMore())
                .requestId(row.getRequestId()).turnId(row.getTurnId())
                .mode(row.getMode()).message(row.getMessage()).requestedSchema(row.getSchemaJson())
                .status(row.getStatus()).answerId(row.getAnswerId()).deliveryStatus(row.getDeliveryStatus())
                .answerJson(row.getAnswerJson()).dispatchAttempt(row.getDispatchAttempt()).gmtCreate(row.getGmtCreate()).build();
    }
}

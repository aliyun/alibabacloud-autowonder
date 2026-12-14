package com.aliyun.autowonder.workitem.dto;

import com.aliyun.autowonder.aiusage.dto.WorkitemUsageSummaryVO;
import lombok.Getter;
import lombok.Setter;
import java.util.List;

@Getter
@Setter
public class DeliveryProgressVO {
    /** All executions, including comment interactions and executions without a workflow step. */
    private List<DispatchAttemptVO> executions;
    private List<DeliveryStepVO> steps;
    private List<AgentDeliveryProgressVO> agents;
    private WorkflowPlanVO workflowPlan;
    private ProcessGraphVO processGraph;
    /** Wall-clock time from the first dispatch to now/completion; includes handoffs and queueing gaps between agents. */
    private Long totalDurationMs;
    /** Credits accumulated over all execution rounds in the work item plus requirement clarifications bound to it; excludes conversations not bound to a work item. Null when there is no positive consumption, so the frontend hides it. */
    private WorkitemUsageSummaryVO totalUsage;
    /** Whether the delivery gate is closed; after closing, the necessary finish/force-finish actions are still kept. */
    private Boolean closed;
    private Boolean canReopen;
    private String reopenReasonKey;
    private List<String> reopenReasonArgs;
}

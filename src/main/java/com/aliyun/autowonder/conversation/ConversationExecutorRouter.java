package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.agent.AgentEnvironmentVariableRefDao;
import com.aliyun.autowonder.dispatch.ExecutorProtocolFeatures;
import com.aliyun.autowonder.dispatch.ExecutorSelector;
import org.springframework.stereotype.Component;

/** Applies agent-version wire requirements before a conversation selects its executor. */
@Component
public class ConversationExecutorRouter {
    private final AgentEnvironmentVariableRefDao refs;
    private final ExecutorSelector selector;

    public ConversationExecutorRouter(AgentEnvironmentVariableRefDao refs,
            ExecutorSelector selector) {
        this.refs = refs;
        this.selector = selector;
    }

    public Long select(long tenantId, long agentId, long agentVersionId,
            Long preferredExecutorId) {
        var bindings = refs.listByVersion(tenantId, agentVersionId);
        if (bindings == null || bindings.isEmpty()) {
            return selector.select(agentId, preferredExecutorId);
        }
        return selector.select(agentId, preferredExecutorId,
                ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1);
    }
    public Long selectDesign(long tenantId, long agentId, long version, Long preferred,
            boolean managedPreparation) {
        String features = designFeatures(tenantId, version, managedPreparation);
        Long available = selector.select(agentId, preferred, features);
        return available != null ? available : selector.selectQueueOwner(agentId, preferred, features);
    }

    public Long selectDesignPreparationReplacement(long tenantId, long agentId, long version,
            Long previousOwner, boolean managedPreparation) {
        return selector.selectQueueOwner(agentId, null,
                designFeatures(tenantId, version, managedPreparation), previousOwner);
    }

    public Long selectDesignOwner(long tenantId, long agentId, long version, Long owner) {
        return owner == null ? null : selector.selectStrict(agentId, owner, environmentFeature(tenantId, version));
    }

    public boolean canQueueDesignOnOwner(long tenantId, long agentId, long version, Long owner) {
        return selector.canQueueOnOwner(agentId, owner, environmentFeature(tenantId, version));
    }

    private String environmentFeature(long tenantId, long version) {
        var bindings = refs.listByVersion(tenantId, version);
        return bindings == null || bindings.isEmpty()
                ? null : ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1;
    }

    private String designFeatures(long tenantId, long version, boolean managedPreparation) {
        String environment = environmentFeature(tenantId, version);
        if (!managedPreparation) return environment;
        String preparation = ExecutorProtocolFeatures.PRD_DESIGN_HANDOFF_V1;
        return environment == null ? preparation : preparation + "," + environment;
    }

    public Long selectPlatform(long tenantId, long agentId, long agentVersionId, Long preferredExecutorId) {
        var bindings = refs.listByVersion(tenantId, agentVersionId);
        String required = ConversationProtocolFeatures.TURN_EVENT;
        if (bindings != null && !bindings.isEmpty()) required += "," + ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1;
        return selector.select(agentId, preferredExecutorId, required);
    }

    /** Same route requirements as selection, without permission to dispatch. */
    public boolean canQueueOnOwner(long tenantId, long agentId, long agentVersionId,
            Long ownerExecutorId, boolean platform) {
        var bindings = refs.listByVersion(tenantId, agentVersionId);
        String required = platform ? ConversationProtocolFeatures.TURN_EVENT : null;
        if (bindings != null && !bindings.isEmpty()) {
            required = required == null ? ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1
                    : required + "," + ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1;
        }
        return selector.canQueueOnOwner(agentId, ownerExecutorId, required);
    }

}

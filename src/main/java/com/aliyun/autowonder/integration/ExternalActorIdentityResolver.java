package com.aliyun.autowonder.integration;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.user.UserAccountStates;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import org.springframework.stereotype.Component;

@Component
public class ExternalActorIdentityResolver {

    private final UserDao userDao;
    private final AgentDao agentDao;

    public ExternalActorIdentityResolver(UserDao userDao, AgentDao agentDao) {
        this.userDao = userDao;
        this.agentDao = agentDao;
    }

    public Identity resolve(String actorType, Long actorRef) {
        if ("AGENT".equals(actorType) && actorRef != null) {
            AgentDO agent = agentDao.findById(actorRef);
            String name = agent == null ? null : firstNonBlank(agent.getName(), "Agent");
            return new Identity(firstNonBlank(name, "Agent"), "Agent: " + firstNonBlank(name, "Agent") + " (ID: " + actorRef + ")");
        }
        if ("HUMAN".equals(actorType) && actorRef != null) {
            UserDO user = userDao.findByIdIncludingDeleted(actorRef);
            String name = user == null ? null : UserAccountStates.displayName(user);
            return new Identity(firstNonBlank(name, "User"), "User: " + firstNonBlank(name, "User") + " (ID: " + actorRef + ")");
        }
        return new Identity("System", "AutoWonder System");
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }

    public record Identity(String displayName, String sourceText) {
    }
}

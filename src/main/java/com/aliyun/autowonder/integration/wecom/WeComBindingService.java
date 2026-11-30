package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import com.aliyun.autowonder.im.ImGroupIds;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.Objects;

@Service
public class WeComBindingService {
    public record Request(String groupId, Long agentId, String status, Integer version) {}
    private final WeComBindingDao dao;
    private final AgentDao agents;
    private final PlatformImChannelConfigService configs;
    public WeComBindingService(WeComBindingDao dao, AgentDao agents, PlatformImChannelConfigService configs) {
        this.dao = dao; this.agents = agents; this.configs = configs;
    }
    public List<WeComBinding> list(Long tenantId) { return dao.list(tenantId); }
    @Transactional
    public WeComBinding save(Long tenantId, Long userId, Long id, Request request) {
        if (request == null) throw new BizException(ErrorCode.PARAM_INVALID);
        configs.lockSelection();
        WeComBinding old = id == null ? null : dao.find(tenantId, id, true);
        if (id != null && old == null) throw new BizException(ErrorCode.NOT_FOUND);
        if (old != null && !Objects.equals(request.version(), old.getVersion())) throw new BizException(ErrorCode.CONFLICT);
        Long agentId = request.agentId();
        var agent = agentId == null ? null : agents.findById(agentId);
        if (agent == null || !Objects.equals(tenantId, agent.getTenantId()) || Integer.valueOf(1).equals(agent.getIsDeleted())) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "integration.wecom_agent_required", new Object[0], "请选择当前空间内可用的数字人");
        }
        String group = ImGroupIds.normalize("WECOM", request.groupId());
        String status = request.status() == null ? "ENABLED" : request.status();
        if (!List.of("ENABLED", "DISABLED").contains(status)) throw new BizException(ErrorCode.PARAM_INVALID);
        var row = old == null ? new WeComBinding() : old;
        if (old == null) {
            configs.requireSelected("WECOM");
            var config = configs.findGroupChat("WECOM");
            if (config == null || !configs.isGroupChatReady("WECOM")) throw new BizException(ErrorCode.IM_CHANNEL_NOT_READY);
            row.setTenantId(tenantId); row.setPlatformConfigId(config.getId()); row.setCreatorId(userId);
        }
        var occupant = dao.findGroup(row.getPlatformConfigId(), group);
        if (occupant != null && !Objects.equals(occupant.getId(), id)) throw groupConflict();
        long route = row.getRouteVersion() == null ? 0L : row.getRouteVersion();
        if (old != null && (!Objects.equals(row.getGroupId(), group) || !Objects.equals(row.getAgentId(), agentId)
                || !Objects.equals(row.getStatus(), status))) route++;
        row.setRouteVersion(route); row.setGroupId(group); row.setAgentId(agentId); row.setStatus(status); row.setModifierId(userId);
        try {
            if (old == null) dao.insert(row);
            else {
                if (dao.update(row) != 1) throw new BizException(ErrorCode.CONFLICT);
                row.setVersion(row.getVersion() + 1);
            }
        } catch (DuplicateKeyException e) { throw groupConflict(); }
        return row;
    }
    @Transactional
    public void delete(Long tenantId, Long id) {
        configs.lockSelection();
        if (dao.find(tenantId, id, true) == null) throw new BizException(ErrorCode.NOT_FOUND);
        dao.delete(tenantId, id);
    }
    private BizException groupConflict() {
        return BizException.keyed(ErrorCode.CONFLICT, "integration.group_already_bound", new Object[0], "该群已绑定到数字人，请先解除原绑定");
    }
}

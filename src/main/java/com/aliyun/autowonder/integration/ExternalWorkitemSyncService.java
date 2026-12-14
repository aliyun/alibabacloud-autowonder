package com.aliyun.autowonder.integration;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.integration.common.ExternalProjectBindingDO;
import com.aliyun.autowonder.integration.common.ExternalProjectBindingDao;
import com.aliyun.autowonder.integration.common.ExternalWorkitemLinkDO;
import com.aliyun.autowonder.integration.common.ExternalWorkitemLinkDao;
import com.aliyun.autowonder.integration.dto.AoneSyncResult;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class ExternalWorkitemSyncService {

    private final ExternalWorkitemLinkDao linkDao;
    private final ExternalProjectBindingDao bindingDao;
    private final AoneInboundSyncService aoneInboundSyncService;

    public ExternalWorkitemSyncService(ExternalWorkitemLinkDao linkDao, ExternalProjectBindingDao bindingDao,
                                       AoneInboundSyncService aoneInboundSyncService) {
        this.linkDao = linkDao;
        this.bindingDao = bindingDao;
        this.aoneInboundSyncService = aoneInboundSyncService;
    }

    public AoneSyncResult syncLocalWorkitem(long workitemId, long tenantId, long userId) {
        ExternalWorkitemLinkDO link = linkDao.findByWorkitem(tenantId, AoneIntegrationService.PROVIDER, workitemId);
        if (link == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "integration.sync_link_missing", new Object[0], "This work item is not linked to an Aone work item");
        }
        ExternalProjectBindingDO binding = bindingDao.findById(link.getBindingId());
        if (binding == null || !Long.valueOf(tenantId).equals(binding.getTenantId())) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "integration.sync_binding_missing", new Object[0], "Aone integration configuration does not exist");
        }
        return aoneInboundSyncService.refreshIssueIds(binding, List.of(link.getExternalWorkitemId()), userId);
    }
}

package com.aliyun.autowonder.squad.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.List;

/**
 * Copy pre-check result: when eligible=false, missingOnlineVersions lists the digital workers without an online version,
 * and missingDependencies lists dangling member/capability/flow references (e.g. agent#42, skill#7).
 */
@Getter
@Setter
public class CopyCheckResultVO {

    private boolean eligible = true;
    private List<MissingOnlineVersionVO> missingOnlineVersions = new ArrayList<>();
    private List<String> missingDependencies = new ArrayList<>();

    @Getter
    @Setter
    public static class MissingOnlineVersionVO {
        private Long agentId;
        private String agentName;

        public MissingOnlineVersionVO() {
        }

        public MissingOnlineVersionVO(Long agentId, String agentName) {
            this.agentId = agentId;
            this.agentName = agentName;
        }
    }
}

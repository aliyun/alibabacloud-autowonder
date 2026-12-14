package com.aliyun.autowonder.squad.dto;

import lombok.Getter;
import lombok.Setter;
import java.util.List;

@Getter
@Setter
public class SquadMemberVO {
    private Long agentId;
    private String agentName;
    /** STANDARD=regular digital worker / PLATFORM=platform agent */
    private String agentKind;
    private String roleCode;
    private String roleName;
    private String responsibilities;
    private Long sdlcId;
    private String sdlcName;
    private List<SdlcStepSummaryVO> sdlcSteps;
    /** Whether this digital worker has at least one online executor */
    private boolean executorOnline;

    @Getter
    @Setter
    public static class SdlcStepSummaryVO {
        private Long id;
        private Integer stepOrder;
        private String name;
        private String handlerType;
        private String handlerRoleRef;
    }
}

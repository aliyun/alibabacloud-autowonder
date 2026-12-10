package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/** Workspace-creation permission request state: pending means a request is already pending (the button shows "Requested"). */
@Getter
@Setter
public class WorkspaceCreationRequestVO {
    private boolean canCreate;
    private boolean pending;
    private Long requestId;
    /** Available platform-administrator contacts, returned only without permission, for the restricted dialog. */
    private List<AdministratorContactVO> administratorContacts;
}

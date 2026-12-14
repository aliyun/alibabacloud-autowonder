package com.aliyun.autowonder.workspace;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.dto.AdministratorContactVO;

import java.util.List;

/** An authenticated user lacks workspace creation permission: the response carries available platform administrator contacts for the shared contact dialog. */
public class WorkspaceCreationDeniedException extends BizException {

    private final List<AdministratorContactVO> administratorContacts;

    public WorkspaceCreationDeniedException(List<AdministratorContactVO> administratorContacts) {
        super(ErrorCode.WORKSPACE_CREATION_PERMISSION_DENIED.getCode(),
                ErrorCode.WORKSPACE_CREATION_PERMISSION_DENIED.getMessageKey(), null,
                ErrorCode.WORKSPACE_CREATION_PERMISSION_DENIED.getMessage());
        this.administratorContacts = administratorContacts == null ? List.of() : List.copyOf(administratorContacts);
    }

    public List<AdministratorContactVO> getAdministratorContacts() {
        return administratorContacts;
    }
}

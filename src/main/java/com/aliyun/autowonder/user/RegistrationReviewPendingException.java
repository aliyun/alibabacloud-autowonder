package com.aliyun.autowonder.user;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.dto.AdministratorContactVO;

import java.util.List;

/**
 * A pending-review account is denied login even with correct credentials: the error payload carries the contact
 * details of available platform administrators for the login-page dialog; wrong credentials still get the original 10401.
 */
public class RegistrationReviewPendingException extends BizException {

    private final List<AdministratorContactVO> administratorContacts;

    public RegistrationReviewPendingException(List<AdministratorContactVO> administratorContacts) {
        super(ErrorCode.USER_REGISTRATION_PENDING_REVIEW.getCode(),
                ErrorCode.USER_REGISTRATION_PENDING_REVIEW.getMessageKey(), null,
                ErrorCode.USER_REGISTRATION_PENDING_REVIEW.getMessage());
        this.administratorContacts = administratorContacts == null ? List.of() : List.copyOf(administratorContacts);
    }

    public List<AdministratorContactVO> getAdministratorContacts() {
        return administratorContacts;
    }
}

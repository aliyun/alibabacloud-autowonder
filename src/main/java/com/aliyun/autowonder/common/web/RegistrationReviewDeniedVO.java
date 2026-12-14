package com.aliyun.autowonder.common.web;

import com.aliyun.autowonder.user.dto.AdministratorContactVO;
import lombok.Getter;

import java.util.List;

/** Unified denial payload for pending-review login / restricted workspace creation: contains only available platform administrator contacts. */
@Getter
public class RegistrationReviewDeniedVO {
    private final List<AdministratorContactVO> administratorContacts;

    public RegistrationReviewDeniedVO(List<AdministratorContactVO> administratorContacts) {
        this.administratorContacts = administratorContacts == null ? List.of() : List.copyOf(administratorContacts);
    }
}

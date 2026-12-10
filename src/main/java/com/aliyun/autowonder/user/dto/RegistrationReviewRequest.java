package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class RegistrationReviewRequest {
    /** APPROVE or REJECT. */
    private String decision;
}

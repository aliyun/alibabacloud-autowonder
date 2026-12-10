package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

/** Contact details of an available platform administrator; nickname and email only, missing fields stay null. */
@Getter
@Setter
public class AdministratorContactVO {
    private String nickname;
    private String email;

    public AdministratorContactVO() {
    }

    public AdministratorContactVO(String nickname, String email) {
        this.nickname = nickname;
        this.email = email;
    }
}

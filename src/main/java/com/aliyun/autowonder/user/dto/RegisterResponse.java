package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/** Successful-registration response: keeps the original user fields; when pending review, adds the review flag and available platform-administrator contacts. */
@Getter
@Setter
public class RegisterResponse {
    private Long id;
    private String username;
    private String nickname;
    private String email;
    /** true means the account entered pending review; the frontend should prompt the user to contact an administrator. */
    private boolean reviewRequired;
    /** Provided only in successful pending-review responses; null otherwise. */
    private List<AdministratorContactVO> administratorContacts;

    public static RegisterResponse from(UserVO user) {
        RegisterResponse response = new RegisterResponse();
        response.setId(user.getId());
        response.setUsername(user.getUsername());
        response.setNickname(user.getNickname());
        response.setEmail(user.getEmail());
        return response;
    }
}

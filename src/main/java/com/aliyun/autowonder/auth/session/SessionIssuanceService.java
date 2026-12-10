package com.aliyun.autowonder.auth.session;

import com.aliyun.autowonder.auth.jwt.JwtProperties;
import com.aliyun.autowonder.auth.jwt.JwtService;
import com.aliyun.autowonder.auth.jwt.TokenPayload;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.email.EmailVerificationPolicyService;
import com.aliyun.autowonder.email.EmailVerificationTokenService;
import com.aliyun.autowonder.user.UserAccountStates;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.dto.LoginResponse;
import com.aliyun.autowonder.user.dto.UserVO;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.Date;
import java.util.UUID;

/**
 * Shared session issuance: both password login and federation login come here after identity verification,
 * guaranteeing that the AW sessions issued by both entries (access/refresh and the user view) are identical.
 * When email verification is required, a 15-minute restricted credential is issued instead of a usable
 * regular session.
 */
@Service
public class SessionIssuanceService {

    public static final String PURPOSE_EMAIL_VERIFICATION = "EMAIL_VERIFICATION";

    private final JwtService jwtService;
    private final SessionService sessionService;
    private final JwtProperties jwtProperties;

    /**
     * Optional gate dependencies: the three-arg constructor is kept for existing callers and tests;
     * Spring injects them at application runtime.
     */
    @Autowired(required = false)
    private EmailVerificationPolicyService emailVerificationPolicyService;
    @Autowired(required = false)
    private EmailVerificationTokenService emailVerificationTokenService;

    public SessionIssuanceService(JwtService jwtService, SessionService sessionService,
                                  JwtProperties jwtProperties) {
        this.jwtService = jwtService;
        this.sessionService = sessionService;
        this.jwtProperties = jwtProperties;
    }

    public LoginResponse issue(UserDO user) {
        // All issuance paths (password login, federation login, post-binding login) share the same guard: no session is issued for pending-review or deactivated accounts.
        if (UserAccountStates.isPendingReview(user)) {
            throw new BizException(ErrorCode.USER_REGISTRATION_PENDING_REVIEW);
        }
        if (UserAccountStates.isLegacyDeactivated(user) || UserAccountStates.isDeleted(user)) {
            throw new BizException(ErrorCode.DEACTIVATION_ACCOUNT_DISABLED);
        }
        if (emailVerificationPolicyService != null && emailVerificationTokenService != null
                && emailVerificationPolicyService.requiresVerification(user)) {
            String restrictedToken = emailVerificationTokenService.issueRestricted(user.getId());
            LoginResponse restricted = new LoginResponse(user.getId(), null, null, toVO(user));
            restricted.setSessionPurpose(PURPOSE_EMAIL_VERIFICATION);
            restricted.setRestrictedToken(restrictedToken);
            restricted.setRestrictedExpiresAt(new Date(System.currentTimeMillis()
                    + EmailVerificationTokenService.RESTRICTED_TTL_SECONDS * 1000L));
            return restricted;
        }
        String jti = UUID.randomUUID().toString();
        String accessToken = jwtService.signAccess(new TokenPayload(user.getId(), null, jti));
        String refreshToken = UUID.randomUUID().toString();
        sessionService.storeRefresh(refreshToken, user.getId(), (int) jwtProperties.getRefreshTtlSeconds());
        return new LoginResponse(user.getId(), accessToken, refreshToken, toVO(user));
    }

    private UserVO toVO(UserDO user) {
        UserVO vo = new UserVO();
        vo.setId(user.getId());
        vo.setUsername(user.getUsername());
        vo.setNickname(user.getNickname());
        vo.setEmail(user.getEmail());
        vo.setIsAdmin(Integer.valueOf(1).equals(user.getIsAdmin()));
        return vo;
    }
}

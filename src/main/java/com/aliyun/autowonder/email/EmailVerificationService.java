package com.aliyun.autowonder.email;

import com.aliyun.autowonder.auth.session.SessionIssuanceService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.user.dto.LoginResponse;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;

/**
 * Email verification orchestration shared by registration, the profile page and the restricted page:
 * code verification, proof issuance/consumption, and the restricted page's atomic completion with session re-issuance.
 */
@Service
public class EmailVerificationService {

    private final EmailVerificationPolicyService policyService;
    private final EmailCodeService codeService;
    private final EmailVerificationTokenService tokenService;
    private final UserDao userDao;
    private final SessionIssuanceService sessionIssuanceService;

    public EmailVerificationService(EmailVerificationPolicyService policyService,
                                    EmailCodeService codeService,
                                    EmailVerificationTokenService tokenService,
                                    UserDao userDao,
                                    SessionIssuanceService sessionIssuanceService) {
        this.policyService = policyService;
        this.codeService = codeService;
        this.tokenService = tokenService;
        this.userDao = userDao;
        this.sessionIssuanceService = sessionIssuanceService;
    }

    public EmailCodeService.Challenge sendCode(EmailVerificationPurpose purpose, String email,
                                               Long userId, String ip) {
        if (!policyService.verificationEnabled()) {
            throw new BizException(ErrorCode.EMAIL_VERIFICATION_DISABLED);
        }
        String target = normalizeEmail(email);
        if (target == null || !policyService.isEmailCompliant(target)) {
            throw new BizException(ErrorCode.EMAIL_SUFFIX_NOT_ALLOWED);
        }
        return codeService.send(purpose, target, userId, ip);
    }

    /** Verifies the code and issues a one-time proof bound to the purpose/user/target email; the registration flow does not create an account. */
    public String verifyForProof(EmailVerificationPurpose purpose, String email, Long userId,
                                 String challengeId, String code) {
        String target = normalizeEmail(email);
        if (target == null) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        codeService.verify(purpose, target, userId, challengeId, code);
        return tokenService.issueProof(purpose, userId, target);
    }

    /** Consumes the registration proof before registration succeeds; the proof is bound to the target email and cannot be reused for another email. */
    public void consumeRegisterProof(String proof, String email) {
        tokenService.consumeProof(proof, EmailVerificationPurpose.REGISTER, null, email);
    }

    /** Consumes the email-change proof when the profile is saved. */
    public void consumeProfileProof(Long userId, String email, String proof) {
        tokenService.consumeProof(proof, EmailVerificationPurpose.PROFILE_EMAIL, userId, email);
    }

    /**
     * Restricted-page "verify and continue": atomically consumes the code, updates the email and verification state,
     * then re-checks the account state and issues a normal session.
     */
    @Transactional
    public LoginResponse completeRestricted(Long userId, String email, String challengeId, String code) {
        UserDO user = userDao.findById(userId);
        if (user == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        String target = normalizeEmail(email);
        if (target == null || !policyService.isEmailCompliant(target)) {
            throw new BizException(ErrorCode.EMAIL_SUFFIX_NOT_ALLOWED);
        }
        codeService.verify(EmailVerificationPurpose.RESTRICTED, target, userId, challengeId, code);

        Date now = new Date();
        Date firstVerifiedAt = user.getFirstVerifiedAt() == null ? now : user.getFirstVerifiedAt();
        try {
            if (userDao.updateEmailWithVerification(userId, target, target, now, firstVerifiedAt) != 1) {
                throw new BizException(ErrorCode.UNAUTHORIZED);
            }
        } catch (DuplicateKeyException e) {
            throw BizException.keyed(ErrorCode.CONFLICT, "user.email_in_use", null, "Email is already in use.");
        }
        UserDO updated = userDao.findById(userId);
        if (updated == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        // Re-check the disabled/pending-review state; issue a normal session once it passes.
        return sessionIssuanceService.issue(updated);
    }

    public void revokeRestricted(String token) {
        tokenService.revokeRestricted(token);
    }

    private String normalizeEmail(String email) {
        if (email == null) {
            return null;
        }
        String trimmed = email.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}

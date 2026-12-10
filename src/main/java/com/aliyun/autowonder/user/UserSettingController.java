package com.aliyun.autowonder.user;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.user.dto.UpsertUserSettingRequest;
import com.aliyun.autowonder.user.dto.UserSettingVO;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * Preference settings for the currently logged-in user. Deliberately no {@code @RequireWorkspaceAccess}: preferences
 * belong to the user, not to any workspace; adding it would make the same user read different send methods in
 * different workspaces. userId is taken only from the login context, never from request parameters, so nobody can
 * read or write another user's settings.
 */
@RestController
@RequestMapping("/api/users/me/settings")
public class UserSettingController {

    private final UserSettingService userSettingService;

    public UserSettingController(UserSettingService userSettingService) {
        this.userSettingService = userSettingService;
    }

    @GetMapping
    public Result<List<UserSettingVO>> list() {
        return Result.ok(userSettingService.listByUser(currentUserId()));
    }

    @GetMapping("/{key}")
    public Result<UserSettingVO> get(@PathVariable("key") String key) {
        return Result.ok(userSettingService.get(currentUserId(), key));
    }

    @PutMapping("/{key}")
    public Result<UserSettingVO> upsert(@PathVariable("key") String key,
                                        @RequestBody UpsertUserSettingRequest req) {
        String valueJson = req == null ? null : req.getValueJson();
        return Result.ok(userSettingService.upsert(currentUserId(), key, valueJson));
    }

    @DeleteMapping("/{key}")
    public Result<Void> delete(@PathVariable("key") String key) {
        userSettingService.delete(currentUserId(), key);
        return Result.ok(null);
    }

    private long currentUserId() {
        Long userId = AutoWonderContext.get().getUserId();
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return userId;
    }
}

package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.im.PlatformImChannelConfigService;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.notification.dto.NotificationPageVO;
import com.aliyun.autowonder.notification.dto.NotificationVO;
import com.aliyun.autowonder.notification.dto.NotifyPrefVO;
import com.aliyun.autowonder.notification.dto.UpdatePrefRequest;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.List;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    private final NotificationDao notificationDao;
    private final NotifyPrefDao prefDao;
    private final NotifyService notifyService;
    private final PlatformImChannelConfigService imConfigs;

    public NotificationController(NotificationDao notificationDao, NotifyPrefDao prefDao,
                                   NotifyService notifyService, PlatformImChannelConfigService imConfigs) {
        this.notificationDao = notificationDao;
        this.prefDao = prefDao;
        this.notifyService = notifyService;
        this.imConfigs = imConfigs;
    }

    @GetMapping
    public Result<NotificationPageVO> list(
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        // Platform-level notifications do not depend on a workspace: admins still see their own notifications without selecting a workspace or after switching workspaces.
        Long tenantId = currentWorkspaceId();
        long userId = currentUserId();
        int p = Math.max(page, 1);
        int sz = Math.min(Math.max(size, 1), 100);
        int offset = (p - 1) * sz;
        List<NotificationVO> items = new ArrayList<>();
        for (NotificationDO n : notificationDao.listByRecipient(tenantId, userId, status, offset, sz)) {
            items.add(toVO(n));
        }
        long total = notificationDao.countByRecipient(tenantId, userId, status);
        return Result.ok(new NotificationPageVO(items, total));
    }

    /** Notifications outside the current page can also be opened by ID; ownership is constrained by SQL, and a miss returns through the existing NOT_FOUND boundary. */
    @GetMapping("/{id}")
    public Result<NotificationVO> detail(@PathVariable("id") Long id) {
        Long tenantId = currentWorkspaceId();
        long userId = currentUserId();
        NotificationDO record = id == null || id <= 0
                ? null
                : notificationDao.findByIdAndRecipient(id, tenantId, userId);
        if (record == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "error.notification_not_found", null, "Notification not found");
        }
        return Result.ok(toVO(record));
    }

    @GetMapping("/unread-count")
    public Result<Integer> unreadCount() {
        return Result.ok(notifyService.unreadCount(currentWorkspaceId(), currentUserId()));
    }

    @PostMapping("/{id}/read")
    public Result<Void> markRead(@PathVariable("id") Long id) {
        notifyService.markRead(id, currentWorkspaceId(), currentUserId());
        return Result.ok(null);
    }

    @PostMapping("/read-all")
    public Result<Void> markAllRead() {
        notifyService.markAllRead(currentWorkspaceId(), currentUserId());
        return Result.ok(null);
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable("id") Long id) {
        notifyService.delete(id, currentWorkspaceId(), currentUserId());
        return Result.ok(null);
    }

    @GetMapping("/prefs")
    public Result<List<NotifyPrefVO>> listPrefs() {
        List<NotifyPrefVO> result = new ArrayList<>();
        Long tenantId = currentWorkspaceId();
        if (tenantId == null) {
            throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        }
        for (NotifyPrefDO p : prefDao.listByUser(tenantId, currentUserId())) {
            NotifyPrefVO vo = new NotifyPrefVO();
            vo.setType(p.getType());
            vo.setInApp(p.getInApp() != null && p.getInApp() == 1);
            vo.setDingtalk("DINGTALK".equals(imConfigs.selectedProvider()) && Integer.valueOf(1).equals(p.getDingtalk()));
            vo.setFeishu("FEISHU".equals(imConfigs.selectedProvider()) && Integer.valueOf(1).equals(p.getFeishu()));
            result.add(vo);
        }
        return Result.ok(result);
    }

    @PutMapping("/prefs")
    public Result<Void> updatePrefs(@RequestBody UpdatePrefRequest req) {
        Long tenantId = currentWorkspaceId();
        if (tenantId == null) {
            throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        }
        if (req.getItems() == null || req.getItems().isEmpty()) {
            return Result.ok(null);
        }
        long userId = currentUserId();
        for (UpdatePrefRequest.PrefItem item : req.getItems()) {
            if (item.isDingtalk()) imConfigs.requireSelected("DINGTALK");
            if (item.isFeishu()) imConfigs.requireSelected("FEISHU");
        }
        for (UpdatePrefRequest.PrefItem item : req.getItems()) {
            NotifyPrefDO existing = prefDao.findByUserAndType(tenantId, userId, item.getType());
            if (existing == null) {
                NotifyPrefDO pref = new NotifyPrefDO();
                pref.setTenantId(tenantId);
                pref.setUserId(userId);
                pref.setType(item.getType());
                pref.setInApp(item.isInApp() ? 1 : 0);
                pref.setDingtalk(item.isDingtalk() ? 1 : 0);
                pref.setFeishu(item.isFeishu() ? 1 : 0);
                prefDao.insert(pref);
            } else {
                prefDao.update(existing.getId(), item.isInApp() ? 1 : 0, item.isDingtalk() ? 1 : 0, item.isFeishu() ? 1 : 0);
            }
        }
        return Result.ok(null);
    }

    private NotificationVO toVO(NotificationDO n) {
        NotificationVO vo = new NotificationVO();
        vo.setId(n.getId());
        vo.setType(n.getType());
        vo.setTitle(n.getTitle());
        vo.setContent(n.getContent());
        vo.setLink(n.getLink());
        vo.setRefType(n.getRefType());
        vo.setRefId(n.getRefId());
        vo.setStatus(n.getStatus());
        vo.setGmtCreate(n.getGmtCreate());
        vo.setRelatedLinks(NotificationLinkJson.decode(n.getRelatedLinksJson()));
        return vo;
    }

    private long currentUserId() {
        Long uid = AutoWonderContext.get().getUserId();
        if (uid == null) { throw new BizException(ErrorCode.UNAUTHORIZED); }
        return uid;
    }

    /** The current workspace may be null: listing, detail, read and delete of platform-level notifications never require the user to have joined a workspace. */
    private Long currentWorkspaceId() {
        return AutoWonderContext.get().getCurrentWorkspaceId();
    }
}

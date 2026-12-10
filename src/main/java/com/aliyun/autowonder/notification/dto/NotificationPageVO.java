package com.aliyun.autowonder.notification.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/** Field names items/total follow the notification-list pagination contract in section 5 of the requirements spec. */
@Getter
@Setter
public class NotificationPageVO {
    private List<NotificationVO> items;
    private long total;

    public NotificationPageVO() {}

    public NotificationPageVO(List<NotificationVO> items, long total) {
        this.items = items;
        this.total = total;
    }
}

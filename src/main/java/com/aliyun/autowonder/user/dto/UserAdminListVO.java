package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.List;

/**
 * User-management paginated result. {@code totalAll} is the total number of all users (including deleted), shown
 * fixed and unaffected by filters; {@code total} is the result count under the current filters (the paginator's basis).
 */
@Getter
@Setter
public class UserAdminListVO {
    private long totalAll;
    private long total;
    private int pageNum;
    private int pageSize;
    private List<UserAdminUserVO> list = new ArrayList<>();
}

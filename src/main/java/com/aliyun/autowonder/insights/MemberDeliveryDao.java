package com.aliyun.autowonder.insights;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.Date;
import java.util.List;

@Mapper
public interface MemberDeliveryDao {
    List<MemberDeliveryService.Member> members(@Param("tenantId") long tenantId);
    /** Period counts grouped by (memberId, workType); takes no work_type parameter — the summary's type narrowing is done by the Service. */
    List<MemberDeliveryService.TypeCounts> counts(@Param("tenantId") long tenantId,
            @Param("start") Date start, @Param("end") Date end);
}

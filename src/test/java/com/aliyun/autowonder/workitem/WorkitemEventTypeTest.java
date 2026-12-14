package com.aliyun.autowonder.workitem;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WorkitemEventTypeTest {

    @Test
    void keepsPersistedCodesAndPresentationLabelsCentralized() {
        assertEquals("EXTERNAL_BUSINESS_OWNER_CHANGE", WorkitemEventType.EXTERNAL_BUSINESS_OWNER_CHANGE.code());
        assertEquals("External business owner changed", WorkitemEventType.EXTERNAL_BUSINESS_OWNER_CHANGE.actionLabel());
        assertEquals("TAG_CHANGE", WorkitemEventType.TAG_CHANGE.code());
        assertEquals("Work item tags updated", WorkitemEventType.TAG_CHANGE.actionLabel());
        assertTrue(WorkitemEventType.fromCode("AONE_UPDATE").isPresent());
    }
}

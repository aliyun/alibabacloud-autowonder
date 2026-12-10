package com.aliyun.autowonder.conversation;

import lombok.Data;

import java.util.Date;

/** Bounded scan progress for background history discovery: raw-table primary-key range + highest raw primary key seen. */
@Data
public class ConversationEventDisplayScanDO {

    /** Scan progress row shared by a single instance; also distinguishes "not yet discovered" from "genuinely no visible events". */
    public static final String SCAN_KEY_RAW = "RAW";

    private String scanKey;
    private Long lastRawId;
    private Long highWaterRawId;
    private Long generation;
    /** Postponed deadline when the last full scan produced no backfills; null means every round must scan. */
    private Date quietUntil;
}

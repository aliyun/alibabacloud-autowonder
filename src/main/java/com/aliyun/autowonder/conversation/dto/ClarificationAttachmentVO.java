package com.aliyun.autowonder.conversation.dto;

import lombok.Builder;
import lombok.Data;

import java.util.Date;

@Data
@Builder
public class ClarificationAttachmentVO {
    private Long id;
    private String name;
    private String contentType;
    private Long size;
    /** Bitmaps (PNG/JPEG/GIF/WEBP/BMP) confirmed safe for inline preview by server-side magic-number sniffing. */
    private boolean previewable;
    private Date gmtCreate;
}

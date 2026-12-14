package com.aliyun.autowonder.workitem.duplicate;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/** Precheck result: same-title results are ready synchronously, same-intent results asynchronously. */
@Getter
@Setter
public class DuplicateCheckVO {
    private Long checkId;
    private String title;
    private List<DuplicateMatchVO> exactMatches;
    private long exactTotal;
    /** True when same-title candidates exceed the server scan limit; the UI must not claim all are listed. */
    private boolean exactTruncated;
    /** Current value of the global intent switch. */
    private boolean intentEnabled;
    /** PENDING / RUNNING / SUCCEEDED / FAILED / CANCELED / SKIPPED; null when the switch is off. */
    private String intentStatus;
    private List<DuplicateMatchVO> intentMatches;
    /** True when this check did not cover all candidates. */
    private boolean intentPartial;
}

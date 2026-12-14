package com.aliyun.autowonder.repo;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.*;

class RepoNameValidatorTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "api-tool-agent/terraform-provider-alicloud",
            "group\\repo",
            "a/b/c",
            ".",
            "..",
            "/etc",
            "C:repo",
            "c:\\repo",
            "~root",
            "%home",
            "repo\u0000name",
            "repo\nname",
    })
    void rejectsInvalidNames(String name) {
        String problem = RepoNameValidator.validate(name);
        assertNotNull(problem, name + " should be rejected as invalid");
        assertTrue(problem.contains("single directory segment") || problem.contains("cannot be empty")
                || problem.contains("~ or %") || problem.contains("control characters"),
                "The error message should explain the single directory segment constraint; actual: " + problem);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "terraform-provider-alicloud",
            "auto-wonder",
            "auto_wonder.client",
            "repo-01",
            "中文仓库",
            "  trimmed-legal  ",
    })
    void acceptsLegalNames(String name) {
        assertNull(RepoNameValidator.validate(name), name + " should be a legal name");
    }

    @Test
    void rejectsBlankAndNull() {
        assertEquals("The repository name cannot be empty", RepoNameValidator.validate(null));
        assertEquals("The repository name cannot be empty", RepoNameValidator.validate(""));
        assertEquals("The repository name cannot be empty", RepoNameValidator.validate("   "));
    }

    @Test
    void separatorMessageGuidesWithNamespaceIdentifierNotation() {
        String problem = RepoNameValidator.validate("api-tool-agent/terraform-provider-alicloud");
        assertTrue(problem.contains("“api-tool-agent/terraform-provider-alicloud”"), problem);
        assertTrue(problem.contains("namespace/repo-name"), problem);
        assertTrue(problem.contains("Git repository URL"), problem);
        assertFalse(problem.contains("e.g. terraform-provider-alicloud"), problem);
    }

    @Test
    void trailingSeparatorStillRejectedWithNamespaceIdentifierGuidance() {
        String problem = RepoNameValidator.validate("group/");
        assertNotNull(problem);
        assertTrue(problem.contains("namespace/repo-name"), problem);
    }

    @Test
    void dotSegmentMessageGuidesWithNamespaceIdentifierNotation() {
        String problem = RepoNameValidator.validate("..");
        assertTrue(problem.contains("“..”"), problem);
        assertTrue(problem.contains("single directory segment"), problem);
        assertTrue(problem.contains("namespace/repo-name"), problem);
    }

    @Test
    void finiteProblemIdentityPreservesExactRawStringsTrimAndDecisionOrder() {
        assertEquals(RepoNameValidator.Problem.EMPTY,RepoNameValidator.inspect(null));
        assertEquals("The repository name cannot be empty",RepoNameValidator.validate(null));
        assertEquals(RepoNameValidator.Problem.RESERVED_PREFIX,RepoNameValidator.inspect(" ~raw "));
        assertEquals("The repository name cannot start with ~ or %",RepoNameValidator.validate(" ~raw "));
        assertEquals(RepoNameValidator.Problem.CONTROL_CHARACTER,RepoNameValidator.inspect("raw\u0000name"));
        assertEquals("The repository name cannot contain control characters",RepoNameValidator.validate("raw\u0000name"));
        assertEquals(RepoNameValidator.Problem.INVALID_SEGMENT,RepoNameValidator.inspect(" ~raw/path "));
        assertEquals("The repository name “~raw/path” must be a single directory segment, without path separators, ., .., or an absolute path. If it is a namespace/repo-name identifier, put the full identifier in the Git repository URL and use only one directory segment as the name.",RepoNameValidator.validate(" ~raw/path "));
        assertNull(RepoNameValidator.inspect(" raw-name ")); assertNull(RepoNameValidator.validate(" raw-name "));
    }

}

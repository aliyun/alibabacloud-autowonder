package com.aliyun.autowonder.repo;

/**
 * A repository name must map to a single directory segment under the workspace (workspace/repos/&lt;name&gt;).
 * Aligned with the Runtime engine's single-path-segment constraint: rejects path separators, `.`/`..`, absolute paths,
 * and Windows drive forms, and rejects names that are blank after trimming leading/trailing whitespace.
 */
public final class RepoNameValidator {

    private RepoNameValidator() {
    }

    /**
     * @return null when valid; otherwise an actionable correction message to show the user.
     */
    public enum Problem { EMPTY, INVALID_SEGMENT, RESERVED_PREFIX, CONTROL_CHARACTER }

    public static String validate(String rawName) {
        Problem problem = inspect(rawName);
        if (problem == null) return null;
        return switch (problem) {
            case EMPTY -> "The repository name cannot be empty";
            case INVALID_SEGMENT -> invalidSegmentMessage(rawName.trim());
            case RESERVED_PREFIX -> "The repository name cannot start with ~ or %";
            case CONTROL_CHARACTER -> "The repository name cannot contain control characters";
        };
    }

    public static Problem inspect(String rawName) {
        if (rawName == null || rawName.isBlank()) {
            return Problem.EMPTY;
        }
        String name = rawName.trim();
        if (name.isEmpty()) {
            return Problem.EMPTY;
        }
        if (name.contains("/") || name.contains("\\")) {
            return Problem.INVALID_SEGMENT;
        }
        if (".".equals(name) || "..".equals(name)) {
            return Problem.INVALID_SEGMENT;
        }
        if (name.startsWith("~") || name.startsWith("%")) {
            return Problem.RESERVED_PREFIX;
        }
        if (isWindowsDrive(name)) {
            return Problem.INVALID_SEGMENT;
        }
        if (name.chars().anyMatch(c -> Character.isISOControl(c))) {
            return Problem.CONTROL_CHARACTER;
        }
        return null;
    }

    private static boolean isWindowsDrive(String name) {
        // C: / C:sub forms are interpreted as absolute paths on Windows.
        return name.length() >= 2 && name.charAt(1) == ':'
                && ((name.charAt(0) >= 'a' && name.charAt(0) <= 'z')
                        || (name.charAt(0) >= 'A' && name.charAt(0) <= 'Z'));
    }

    private static String invalidSegmentMessage(String name) {
        return "The repository name “" + name + "” must be a single directory segment, without path separators, "
                + "., .., or an absolute path. If it is a namespace/repo-name identifier, "
                + "put the full identifier in the Git repository URL and use only one directory segment as the name.";
    }
}

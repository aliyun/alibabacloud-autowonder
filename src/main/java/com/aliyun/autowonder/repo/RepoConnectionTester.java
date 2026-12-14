package com.aliyun.autowonder.repo;

import com.aliyun.autowonder.configuration.ThreadPoolManager;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.repo.dto.TestRepoConnectionRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@Component
public class RepoConnectionTester {

    private final String gitBinary;
    private final int timeoutSeconds;

    public RepoConnectionTester(
            @Value("${autowonder.repo.test.git-binary:git}") String gitBinary,
            @Value("${autowonder.repo.test.timeout-sec:30}") int timeoutSeconds) {
        this.gitBinary = gitBinary;
        this.timeoutSeconds = timeoutSeconds;
    }

    public RepoConnectionTestResult test(TestRepoConnectionRequest req) {
        if (req == null || req.getUrl() == null || req.getUrl().isBlank()) {
            return RepoConnectionTestResult.fail(SystemMessages.render("repo.connection.url_required", new Object[]{}, "The repository address cannot be empty"));
        }
        Path tempDir = null;
        try {
            // Use an empty directory as cwd to avoid inheriting the git config of the caller's repository
            tempDir = Files.createTempDirectory("autowonder-repo-test-");
            ProcessBuilder pb = new ProcessBuilder(buildLsRemoteCommand(req));
            pb.directory(tempDir.toFile());
            // Reuse local git permissions; when the machine lacks access, stop git from hanging on an interactive username/password prompt
            pb.environment().put("GIT_TERMINAL_PROMPT", "0");
            Process process = pb.start();
            CompletableFuture<String> stdout = CompletableFuture.supplyAsync(
                    () -> read(process.getInputStream()), ThreadPoolManager.networkCallPool);
            CompletableFuture<String> stderr = CompletableFuture.supplyAsync(
                    () -> read(process.getErrorStream()), ThreadPoolManager.networkCallPool);
            boolean finished = process.waitFor(timeoutSeconds, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                return RepoConnectionTestResult.fail(SystemMessages.render("repo.connection.timeout", new Object[]{}, "Connection test timed out. Check the repository address, network and local git permissions"));
            }
            stdout.join();
            String err = stderr.join();
            if (process.exitValue() == 0) {
                return RepoConnectionTestResult.ok(SystemMessages.render("repo.connection.success", new Object[]{}, "Connection succeeded; read access verified"));
            }
            return RepoConnectionTestResult.fail(sanitizeGitError(err));
        } catch (Exception e) {
            return RepoConnectionTestResult.fail(SystemMessages.render("repo.connection.failed_detail", new Object[]{e.getMessage()}, "Connection test failed: " + e.getMessage()));
        } finally {
            deleteQuietly(tempDir);
        }
    }

    List<String> buildLsRemoteCommand(TestRepoConnectionRequest req) {
        List<String> command = new ArrayList<>();
        command.add(gitBinary);
        command.add("ls-remote");
        command.add("--heads");
        command.add(req.getUrl());
        if (req.getDefaultBranch() != null && !req.getDefaultBranch().isBlank()) {
            command.add(req.getDefaultBranch().trim());
        }
        return command;
    }

    private String sanitizeGitError(String err) {
        if (err == null || err.isBlank()) {
            return SystemMessages.render("repo.connection.failed", new Object[]{}, "Connection test failed. Check the repository address, network and local git permissions");
        }
        String trimmed = err.replaceAll("(?m)^Warning: Permanently added .*$\\n?", "").trim();
        if (trimmed.length() > 500) {
            trimmed = trimmed.substring(0, 500);
        }
        return SystemMessages.render("repo.connection.failed_detail", new Object[]{trimmed}, "Connection test failed: " + trimmed);
    }

    private String read(InputStream stream) {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
        } catch (IOException ignored) {
            return "";
        }
        return sb.toString();
    }

    private void deleteQuietly(Path path) {
        if (path == null || !Files.exists(path)) {
            return;
        }
        try {
            Files.walk(path)
                    .sorted((a, b) -> b.getNameCount() - a.getNameCount())
                    .forEach(p -> {
                        try {
                            Files.deleteIfExists(p);
                        } catch (IOException ignored) {
                            // best effort cleanup
                        }
                    });
        } catch (IOException ignored) {
            // best effort cleanup
        }
    }
}

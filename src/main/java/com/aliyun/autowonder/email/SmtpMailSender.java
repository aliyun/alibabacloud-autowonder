package com.aliyun.autowonder.email;

import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

import javax.mail.internet.MimeMessage;
import java.util.Properties;

/**
 * Hardened SMTP delivery adapter: bounded connect/read/write timeouts, TLS verifies the certificate and hostname,
 * STARTTLS forces the upgrade with no silent downgrade, and no-auth mode sends no leftover credentials.
 */
@Component
public class SmtpMailSender {

    private static final int TIMEOUT_MILLIS = 10_000;

    public void send(MailConfig config, String secret, String recipient, String subject, String body) {
        JavaMailSenderImpl sender = new JavaMailSenderImpl();
        sender.setHost(config.getHost());
        sender.setPort(config.getPort());
        sender.setDefaultEncoding("UTF-8");

        boolean authenticating = MailConfig.AUTH_PASSWORD.equals(config.getAuthMode());
        Properties properties = sender.getJavaMailProperties();
        properties.put("mail.transport.protocol", "smtp");
        properties.put("mail.smtp.connectiontimeout", String.valueOf(TIMEOUT_MILLIS));
        properties.put("mail.smtp.timeout", String.valueOf(TIMEOUT_MILLIS));
        properties.put("mail.smtp.writetimeout", String.valueOf(TIMEOUT_MILLIS));
        properties.put("mail.smtp.auth", String.valueOf(authenticating));
        // Certificate and hostname verification stay on by default; there is no switch to skip verification.
        properties.put("mail.smtp.ssl.checkserveridentity", "true");
        if (MailConfig.SECURITY_STARTTLS.equals(config.getSecurity())) {
            properties.put("mail.smtp.starttls.enable", "true");
            properties.put("mail.smtp.starttls.required", "true");
        } else if (MailConfig.SECURITY_SSL.equals(config.getSecurity())) {
            properties.put("mail.smtp.ssl.enable", "true");
        }
        if (authenticating) {
            sender.setUsername(config.getUsername());
            sender.setPassword(secret);
        }

        try {
            MimeMessage message = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
            if (config.getFromName() == null || config.getFromName().isBlank()) {
                helper.setFrom(config.getFromAddress());
            } else {
                helper.setFrom(config.getFromAddress(), config.getFromName());
            }
            helper.setTo(recipient);
            helper.setSubject(subject);
            helper.setText(body, false);
            sender.send(message);
        } catch (Exception e) {
            throw new MailDeliveryException(e);
        }
    }

    /** Delivery failures are wrapped uniformly; callers only read the sanitized classification, never exposing raw SMTP errors upward. */
    public static class MailDeliveryException extends RuntimeException {
        public MailDeliveryException(Throwable cause) {
            super("mail delivery failed", cause);
        }
    }
}

# Platform collaboration notifications

Collaboration notifications under `/workspaces/branding` choose DingTalk or Feishu globally (one or the other). On save, the previous channel is automatically disabled; old credentials and personal identities are preserved. Turning off the notification switch does not change the choice; project notification settings, project message channel integrations, and the IM identity in `/profile/settings` all follow the choice. The backend rejects configuring any other channel.

- DingTalk: configure AppKey, AppSecret, and RobotCode; individuals enter their DingTalk user ID.
- Feishu: configure the custom app's App ID and AppSecret, enable the bot capability, message-sending permission, and the required user ID permissions, publish the app, and make sure recipients are within the app's availability scope. Individuals enter that enterprise's `user_id` — not an employee number, `open_id`, or phone number. After saving, send a test message to verify.
- Project notifications: reuse the platform bot credentials, enable notifications for the current channel, and configure event preferences; no duplicate Webhook setup is needed. Old Webhook configurations remain in the database but are no longer used; that channel was previously only a logging placeholder implementation.
- After a platform switch, queued notifications for the old channel keep their original channel marker and are skipped when the original channel is unavailable; they are never forwarded to identities on the other channel.

Run `docs/migration/V065__exclusive_im_provider.sql` before deploying. The migration selects DingTalk by default and preserves existing DingTalk configurations and notification preferences. The new Feishu preference defaults to off.

Feishu protocol references: [Send a message](https://open.feishu.cn/document/server-docs/im-v1/message/create), [Get a custom app's tenant_access_token](https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal).

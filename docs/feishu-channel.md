# Feishu message channel integration

In the current version, new bindings use the platform's shared group-chat app: after a platform administrator configures a Feishu app for GROUP_CHAT use, project ADMINs bind external group IDs to agents. One platform app can serve multiple groups and projects; @mentioning the bot in a group triggers a conversation. Existing LEGACY standalone-app bindings remain maintainable and keep their original direct-message and group behavior.

This version uses HTTP event subscription; it does not include long-lived connections, marketplace apps, file/image input, or card interactions, and it does not replace platform-level DingTalk notifications or users' DingTalk identities. The agent's executor and online version use the existing conversation engine configuration.

## Deployment

1. For existing databases, run [V060__feishu_agent_conversation.sql](migration/V060__feishu_agent_conversation.sql) first. `autowonder-schema.sql` for fresh databases already includes the new tables. Do not start the application and then wait for automatic table creation.
2. Set `autowonder.public-base-url` to an externally reachable HTTPS address. The gateway must allow POST `/api/integrations/feishu/callback` and pass through the request body and the `X-Lark-Request-Timestamp`, `X-Lark-Request-Nonce`, and `X-Lark-Signature` headers unchanged.
3. The service must be able to reach `https://open.feishu.cn`. This domain is fixed in the backend; the configuration page does not accept custom outbound addresses.
4. Enable the bot capability on the Feishu app, grant message permissions, and publish a version. Configure an online executor for each bound agent.

## Creating a shared group-chat binding

1. The platform administrator configures the Feishu GROUP_CHAT app and callback verification credentials under "Platform configuration → Collaboration notifications" and selects Feishu as the current collaboration channel.
2. On the Feishu Open Platform, enable the bot, message permissions, and event subscription, and publish the app; the callback uses `/api/integrations/feishu/group-callback?configId=<platform configuration ID>` as shown by the platform.
3. Add the bot to the target group; a project ADMIN selects the group ID and agent in the Feishu binding form. The agent must have an online version and an executor.
4. After saving, @mention the bot in the group and send a message to verify the round trip; no confirmation code is used, and no standalone-app credential fields are submitted.

## Maintaining existing LEGACY standalone apps

The legacy callback and credential instructions below are only for maintaining existing standalone bindings; do not use them to create new bindings.
The creation API no longer accepts standalone-app payloads such as App ID / App Secret / Verification Token.


1. Create a custom enterprise app on the Feishu Open Platform and record the App ID / App Secret.
2. Get the Verification Token under "Events & callbacks → Encryption strategy"; if Encrypt Key is enabled, configure the same value in this system.
3. Edit the existing LEGACY Feishu binding, verify the agent and credentials, and save; for new bindings use the shared group-chat flow above.
4. Copy the callback URL shown after saving, for example `https://wonder.example/api/integrations/feishu/callback?bindingId=10000`.
5. In Feishu event subscription select "Send events to developer server" and enter that URL. The system supports both plaintext and encrypted URL verification challenges.
6. Subscribe to `im.message.receive_v1`. Enable `im:message.p2p_msg:readonly` (direct messages), `im:message.group_at_msg:readonly` (group @bot mentions), and `im:message:send_as_bot` (send messages as the app) as your use case requires; publish the app and configure its availability scope per the Feishu console requirements.
7. Add the bot to a group and @mention it, or chat with it directly, sending a text message to verify sending and receiving.

Official documentation: [Receive message events](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive), [Reply to messages](https://open.feishu.cn/document/server-docs/im-v1/message/reply), [Get tenant_access_token](https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal), [Event subscription methods](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case). For signature and encryption compatibility, see the official Feishu Java SDK's [EventDispatcher](https://github.com/larksuite/oapi-sdk-java/blob/v2_main/larksuite-oapi/src/main/java/com/lark/oapi/event/EventDispatcher.java) and [Decryptor](https://github.com/larksuite/oapi-sdk-java/blob/v2_main/larksuite-oapi/src/main/java/com/lark/oapi/core/utils/Decryptor.java).

## Behavior and troubleshooting

- App Secret, Verification Token, and Encrypt Key are stored as one credential bundle encrypted via SecretCrypto; the API never returns plaintext. When editing, leaving a secret blank keeps the original value; clearing Encrypt Key requires an explicit checkbox and updating the Feishu configuration accordingly. App ID cannot be modified in place.
- Ordinary events verify the Verification Token and App ID; with encryption enabled, the raw request body signature and a five-minute time window are also verified. URL verification uses Token verification per the Feishu protocol and must not require the ordinary event signature on that request.
- The callback returns success only after the event is persisted; the background polls the inbox every three seconds by default so the callback never waits for agent execution. Duplicate Feishu deliveries are deduplicated by the `(binding_id, message_id)` unique key, and after entering the conversation by message IDs with channel/binding prefixes.
- Group messages confirm via the bot info API that the @mention targets the current bot; messages between other members and messages from other bots are not answered. Non-text input is ignored. Replies are text with Markdown markers shown as-is; long text is split by Unicode characters into segments, each carrying a stable UUID to reduce the risk of duplicate sends on retry.
- Inbox processing failures are attempted at most five times, at 30/60/90/120-second intervals; after a process exits, in-flight records can be reclaimed once their two-minute lease expires. The binding list shows the last successful processing time and the latest error. After an agent is disabled, deleted, or replaced, queued old messages are not routed to the new agent.
- `last_success_at` means the last successful conversation submission or reply send; it does not reflect long-connection status. On persistent failures, first check Feishu app publication and permissions, SecretCrypto, the service's outbound network, and the agent's online version and executor status. After fixing, send a new message to verify; messages that hit the retry limit stay `FAILED` and are not retried indefinitely.
- The inbox stores the message content of verified events, not callback tokens; it is runtime data and is not included in project configuration backups. Operators may clean up old `DONE` / `FAILED` records per the retention policy, keeping in-flight and retry-pending records. Messages already received into a conversation are still deduplicated by the conversation unique key.
- Project backups include Feishu apps, agent mappings, and status, but **do not export the Feishu credential bundle** (which contains the callback verification credentials). After migrating environments, re-enter the three secrets and update the callback URL.

Real Feishu acceptance: URL verification passes; direct-message round trip succeeds; group @current-bot round trip succeeds; @mentioning other users does not trigger; duplicate messages do not produce a second round; a disabled agent is no longer invoked; after changing secrets, old tokens/signatures become invalid.

## Platform shared group-chat mode

After a platform administrator saves a set of platform-level Feishu app credentials (`GROUP_CHAT` purpose) under "Platform configuration → Collaboration notifications", every workspace can reuse the same Feishu bot, binding it per group to different agents without creating a separate Feishu app per workspace.

- App credentials exist only in platform configuration; group binding rows do not store App Secret / Verification Token / Encrypt Key. A binding row's `credential_ref` must be empty, and binding, backup, and APIs never return plaintext secrets.
- The platform shared group-chat callback URL is `https://<domain>/api/integrations/feishu/group-callback?configId=<platform configuration ID>`. `configId` only locates the platform app credentials; ordinary events still verify Verification Token, App ID, signature, and the five-minute time window per the Feishu protocol, and URL verification is also bound to that `configId`.
- Callbacks are persisted via `feishu_message_inbox`; `binding_id` records the group binding matched at receipt, and `receipt_context` stores the routing snapshot at receipt. Historical records from before the upgrade have no snapshot and are handled via the old path. Inbox polling, deduplication, and failure-retry rules match standalone bindings. When not selected as the current collaboration channel, group callbacks still verify signatures but no longer route new messages.
- Creating a shared group binding only requires selecting the external group and agent; the current version has removed the group confirmation flow — no confirmation code is generated and no in-group confirmation is needed. Only the currently selected collaboration channel receives new messages.
- Group messages are processed only when they @mention the bot. The platform shared app replies with text; existing standalone bindings keep their original mode, and new bindings use the platform shared app.
- After a platform administrator switches the collaboration channel, only the currently selected channel processes new group messages; the switched-away channel enters a draining state and already-received messages continue processing. Group runtime states (ACTIVE / DRAINING / PAUSED / DISABLED / ERROR) and backlog counts are visible on the platform configuration page to judge whether group messages are still being delivered.
- Project backups export shared bindings' mode, group ID, agent, status, and routing version, but not platform app credentials. After cross-environment restore, re-select the platform configuration; restored legacy standalone bindings still require re-entering secrets.
- When old clients submit only standalone-app fields, the API rejects such requests after shared channels are created and prompts an upgrade; use the group binding form in the new UI.

To upgrade shared group chat, run V094 per this version's release notes first, then V100 to remove this round's transitional confirmation columns; back up and stop old instances before operating, and do not roll back to the new structure with old binaries. Fresh installs use the complete schema.
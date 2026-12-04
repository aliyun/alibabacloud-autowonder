# 企业微信智能机器人

平台管理 → 消息渠道可选择 `WECOM`，分别配置协作通知和共享群聊机器人。机器人使用 **API 模式 → 使用长连接**，服务端连接 `wss://openws.work.weixin.qq.com`，无需公网回调，不使用普通群 Webhook。

## 升级与配置

已有数据库在部署新代码前执行 `docs/migration/V131__wecom_smart_robot.sql`，可重复执行。迁移新增 `notify_pref.wecom`（默认关闭）及 `wecom_robot_binding`，保留已有渠道选择与凭据。新安装使用 `docs/autowonder-schema.sql`。不需要新增环境变量。

滚动升级时，先执行迁移，再升级所有应用副本，最后在平台管理选择企业微信并启用机器人。旧版本不识别 WECOM，不应在新旧版本混跑时激活该渠道。

| 字段 | 用途与约束 | 默认 / 必填 | 敏感性与安全示例 | 首次记录 | 废弃 | 最近变更 |
| --- | --- | --- | --- | --- | --- | --- |
| Bot ID（API `appKey`） | 两种用途必须使用不同机器人，最多 128 字符 | 启用必填 | 身份标识：`<bot-id>` | 2026-11-20 | - | 2026-11-20 |
| Secret（API `appSecret`） | 首次启用或更换机器人必须填写；同一机器人留空保留旧值，最多 1024 字符 | 启用必填，已有值可保留 | SecretCrypto 加密保存、读取接口不返回：`<bot-secret>` | 2026-11-20 | - | 2026-11-20 |
| `NOTIFY.wecom_enabled` | 空间设置中的通知总开关，沿用已有设置优先级 | 未配置时不额外禁用 | 非敏感：`true` | 2026-11-20 | - | 2026-11-20 |
| `notify_pref.wecom` | 用户各事件的企业微信偏好，仅当前选中渠道可开启 | 默认关闭 | 非敏感：`0` | 2026-11-20 | - | 2026-11-20 |

1. 在平台管理选择企业微信，保存通知和群聊各自的 Bot ID / Secret。新的 Bot ID 不继承旧机器人的 Secret。
2. 给**协作通知机器人**单聊发送固定命令「用户信息」，获取自己的 userid。在个人设置 → 协作通知填写该 ID，保存后发送测试消息。不要填写姓名、手机号或企业 ID。
3. 在空间通知设置中开启企业微信及事件偏好。投递复用原有通知队列、接收者语言快照和重试机制，队列中的 WECOM 标识不会退化为钉钉。
4. 将**共享群聊机器人**加入群，@机器人发送固定命令「群信息」获取 chatid。在空间 → 渠道集成创建“群 ID → 数字人”绑定。需要空间 ADMIN 权限；服务端校验数字人归属和群的全局唯一性，更新使用 version 乐观锁。
5. 群内 @机器人发送文本，通过原有 AgentConversationService 执行，最终结果以 Markdown 主动发回原群，支持耗时任务结束后发送，不依赖临时回调 URL。当前不处理图片、文件和语音，也不把群聊机器人的单聊转发给任意空间数字人。

## 连接与投递

每个机器人使用 Redis 20 秒租约，只由一个服务副本连接；其他副本经短期 Redis 队列发送请求。认证成功后定时心跳，断线后退避重连，失去租约或 Redis 不可用时关闭连接。队列与 ACK 结果使用 30 秒过期时间；发送前丢弃已等待超过 10 秒的请求，不保存机器人 Secret。

只有匹配 req_id 的 `errcode=0` ACK 才代表投递成功。ACK 超时、连接中断等不确定结果按 UNKNOWN 处理，不盲目重复发送。正文上限为 20480 个 UTF-8 字节，超限明确失败，不截断内容。

入站复用渠道准入和消息去重，保存空间、数字人、绑定与配置路由版本快照；连接的 selection generation 与当前值不符时拒绝旧回调。消息没有 create_time 时采用接收时间，并仍校验连接 generation。回复在现有发送围栏内重新校验目标；删除、停用、换群或换数字人后拒绝旧回复。切换渠道后新消息不再准入，旧任务可在原配置仍有效时收尾。

群聊状态仅在配置完整、选中渠道且 Redis 中有已认证连接标记时显示 ACTIVE。

「群信息」在原长连接上直接回复，未绑定的群也可使用。排查时查看持有机器人连接的副本日志。`wecom subscription authenticated` 表示认证成功，`wecom group info command received` 表示命中命令，`wecom group info reply acknowledged` 表示企业微信确认回复。回复失败记录 `wecom group info reply failed` 和原因。启用 `WeComConnectionManager` 的 DEBUG 日志后，可通过 `wecom message callback received` 确认是否收到了消息回调。

协议依据：[企业微信官方 SDK](https://github.com/WecomTeam/aibot-node-sdk)、[长连接协议](https://developer.work.weixin.qq.com/document/path/101463)。

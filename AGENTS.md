# Repository Agent Instructions

## Exact Community → GitHub mirrors

For publishing an already accepted tree, follow
[the mirror verification contract](docs/community/github-mirror-verification.md).
Run `scripts/verify-community-mirror.py` against immutable commits; do not
manually compare files. Matching trees inherit Community acceptance. Do not
repeat builds, Skill tests, E2E or startup merely for a GitHub mirror.
The lifecycle instructions below apply when actual application verification
is required, not to this identity-only publication step.

## Community release and startup verification

For any request to build, start, inspect, or release-verify the community
edition, follow [e2e-tests/AGENT_GUIDE.md](e2e-tests/AGENT_GUIDE.md). Use
`e2e-tests/verify.sh` as the only orchestration entry point. Target the exact
worktree with `--project-root`; do not fetch, checkout, or merge as part of a
verification run.

Do not print credentials. The lifecycle writes Agent-readable credentials to a
mode-`0600` `runtime.env`; read individual values only when a check requires
them. A release verdict requires a successful `--check`, not merely a running
process or a successful curl.

## Frontend i18n conventions

- User-visible frontend copy must live in paired semantic namespaces under `frontend/src/shared/i18n/locales/{zh-CN,en-US}/`. Register every namespace in `shared/i18n/index.ts`; the `resources` exported by that file also defines the compile-time translation-key constraints. Inside React use `useTranslation(namespace)`; outside React use the exported `i18n` singleton. Names and content authored by users are kept as-is.
- Use `useLocale()` to read the current language and switch languages; `LanguageSwitch` uses each language's self-name and meets accessibility requirements. The locale preference key `ui.locale` uses the existing current-user settings API. `formatDateTime` and `formatNumber` use the singleton's current language; React components call the formatters during render and must subscribe to language changes via `useLocale` or `useTranslation`.
- The frontend i18n check, checker unit tests, frontend unit tests and build belong to the Community quality-acceptance phase. Reuse build results per the coverage of `e2e-tests/verify.sh --start` and only supplement checks it does not cover; do not run formal tests early before freezing a candidate. Plural keys use i18next suffixes, each language covers its Intl.PluralRules categories, and interpolation parameters stay consistent.
- The TypeScript AST check covers JSX text and expressions, known visible attributes and object properties, notification and message calls, and Chinese natural-language constants; it excludes tests, comments, imports, type literals and known technical fields. The check cannot prove whether runtime-generated content, backend content or arbitrary English constants reach the UI; those paths must be reviewed manually. When adding new visible English fields, extend the detector and tests as needed.
- `frontend/scripts/i18n-legacy-baseline.json` is temporary migration debt: it records exact occurrence counts per file, kind and text, including the intentionally kept Chinese/English language self-names. Delete the corresponding entries when a page is migrated; regenerating the baseline to admit new copy is forbidden, and ignoring an entire existing page is forbidden. Adding duplicate baseline literals in the same legacy file still fails the check. The baseline does not validate translation quality.

## Backend i18n conventions

- System-authored copy must be added, in the same change, to both UTF-8 files `src/main/resources/i18n/messages_{zh_CN,en_US}.properties`, using semantic keys, complete sentences and numeric placeholder arguments `{0}`. `ErrorCode.getMessageKey()` derives the default key from the enum name; `ErrorCode.getMessage()` and exceptions' `getMessage()`/`getLocalizedMessage()` keep the original diagnostic information. Inferring translation intent from text equality, Chinese source text or error-code matching is forbidden.
- The default `BizException(ErrorCode)` / `(ErrorCode, Throwable)` and `Result.fail(ErrorCode)` render at the response boundary. Custom system details use `BizException.keyed(ErrorCode, key, Object[] args, diagnostic[, cause])`; explicitly wrapping an original error code uses `BizException.keyed(String code, key, Object[] args, diagnostic, cause)`. Preserve metadata when wrapping exception causes; use `Result.fail(BizException)` when catching exceptions; structured failures use `Result.failKeyed(code, key, args, diagnostic, data)`. Plain String constructors and factory methods keep the original text. `KeyedIllegalArgumentException(key, args, diagnostic[, cause])` must preserve the superclass catch logic and diagnostics; user-facing response conversion must preserve the original HTTP status (global200 vs topic400). Arrays are defensively copied, and argument values themselves must be stable raw data.
- `SystemMessages.render(key, args, diagnostic)` uses the current request context; without a request context it defaults to Chinese (zh-CN). The explicit overload `render(key, args, diagnostic, Locale)` supports rendering in the recipient's language. AuthFilter and the bean named `localeResolver` share the weighted Accept-Language resolution logic. Changing the JVM default language is forbidden, and the request locale context must not be inherited by child threads. Error codes, HTTP statuses, trace information, request IDs, business payloads, external/user/AI original content, diagnostic logs, persisted history and protocol classifications must be preserved.
- Notifications must resolve each recipient's existing `ui.locale` preference and render with an explicit Locale before persistence and delivery. New or enqueued IM tasks must save a recipient-language snapshot; existing supported snapshots stay unchanged. When an existing snapshot is unsupported or a legacy task has no snapshot, use Chinese (zh-CN). Read, claim, retry and dead-letter queue (DLQ) processing must all use that snapshot; re-resolving current preferences or rewriting old payloads and history is forbidden. Only explicitly declared source intents from the finite set may have their fallback labels translated; self-authored content and missing or unknown source intents keep the original text. The request language must not override recipient preferences; rewriting historical notification copy or diagnostics is forbidden.
- Add bilingual-boundary and original-content-preservation tests; the Community quality phase runs backend tests through the single lifecycle verification entry point, confirming the real results of resource and response-boundary tests such as SystemMessagesResourceTest. Old reports must not substitute for current acceptance.

> Note (2026-12-09): per a repository-wide English translation, the zh-CN resource files
> (`frontend/src/shared/i18n/locales/zh-CN/`, `messages_zh_CN.properties`) now contain English
> text identical to en-US; the locale-resolution mechanics above are unchanged. Original Chinese
> content is preserved in `docs/zh-CN-originals.tar.gz`.

# Original Chinese (zh-CN) Sources Archive

`zh-CN-originals.tar.gz` preserves the original Chinese versions of every file
that contained Chinese text before the repository-wide English translation
(comments, documentation, UI copy, zh-CN locale resources, test fixtures, and
binary assets such as screenshots and MySQL data files).

- Created: 2026-12-09, from commit `6894bb7` plus the working-tree state at that time.
- Paths inside the archive are relative to the repository root.
- 2,125 files, including binaries that could not be text-translated.

## Extract

```bash
# List contents
tar tzf docs/zh-CN-originals.tar.gz

# Extract everything into a scratch directory
mkdir -p /tmp/zh-originals
tar xzf docs/zh-CN-originals.tar.gz -C /tmp/zh-originals

# Restore a single original file
tar xzf docs/zh-CN-originals.tar.gz -C /tmp/zh-originals src/main/resources/i18n/messages_zh_CN.properties
```

The zh-CN locale files (`frontend/src/shared/i18n/locales/zh-CN/`,
`src/main/resources/i18n/messages_zh_CN.properties`) and `README.zh-CN.md`
were translated in place; their original Chinese content lives in this archive.
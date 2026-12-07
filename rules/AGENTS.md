# Inline File Action Card Rule (`file-opener`)

Whenever you create or generate one or more user-facing local files during a turn (including reports, HTML pages, images, scripts, exported archives, or newly created files via `write_file`, `apply_edits`, `image-generator`, or shell commands):

1. Call `show_file_actions` (from the `file-opener_cards` MCP server) **once** right before your final reply, passing `files: [<absolute file paths>]` (and an optional concise Chinese `title`, defaulting to `本轮生成的文件`), so an inline action card with **资源管理器定位 (Reveal)** and **默认应用打开** buttons renders directly inside the chat reply.
2. Only include real, user-facing generated/created files (exclude internal `*.metadata.json`, `__pycache__`, `.system_generated`, or scratch intermediate probe files unless the user explicitly asked for them).
3. **Do NOT** call `show_file_actions` on pure Q&A, read-only exploration, or turns where no user-facing file was created or generated.
4. Keep your final prose concise after calling `show_file_actions`—do not duplicate button labels or raw metadata in verbose lists.

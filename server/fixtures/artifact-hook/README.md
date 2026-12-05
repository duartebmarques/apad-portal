# Artifact tool shapes (PostToolUse hook input)

Recorded from Claude Code 2.1.337 in a session APAD started (`bun tools/real-claude-test.ts --artifact-shapes`), then
scrubbed: ids, links, paths and tool-use ids are made-up stand-ins; an id keeps the same stand-in across the files.

| File | Tool | What it shows |
|---|---|---|
| publish_version-create.json | `mcp__claude-artifacts__publish_version` | `tool_input`: `title`, `icon`, `content` (the whole page), no `slug` |
| publish_version-republish.json | same | `tool_input`: `slug`, `base_version`, `content` |
| edit_version.json | `mcp__claude-artifacts__edit_version` | `tool_input`: `slug`, `base_version`, `edits[]` (`old_text`, `new_text`) |
| publish_files.json | `mcp__claude-artifacts__publish_files` | `tool_input`: `title`, `icon`, `files[]` (`as`, absolute `path`) |
| doc-create.json | `mcp__claude_ai_Claude_Docs__batch` | a doc made by `batch` with `container.create` |
| doc-export.json | `mcp__claude_ai_Claude_Docs__export` | `tool_input`: `container.id`, `file`, `format`; the answer carries the content |

Fields an artifact copy reads:
- Every hook input: `tool_name`, `tool_input`, `tool_response`, `session_id`, `cwd`, `mcp_server.name`
  (`claude-artifacts`, source `dynamic`; Docs: `claude.ai Claude Docs`, source `claudeai`).
- `tool_response` is a list of content blocks; the first `{"type":"text"}` block's `text` is a JSON object.
  Artifact tools: artifact id = `slug` (a UUID), claude.ai link = `url` (`https://claude.ai/artifact/<id>`), version =
  `version`, version list = `history`, title = `title`, who can open it = `read` (`owner` when private),
  `appliedOver` = the version an edit or republish replaced; `publish_files` adds `own_file_count`.
  The answer carries no content: a copy takes the page from `tool_input` (`content`; for `edit_version` the edits
  applied to the previous copy; for `publish_files` the files at `path`).
- Docs `batch` with `create`: doc id = `created.minted` (= `frame.slug`), claude.ai link = `frame.url`; the first
  tab's file id = `lids.f`. The `text` block goes on after the JSON object with plain-text guidance (the JSON ends
  at the first blank line).
- Docs `export`: `data.name` (file name), `data.mime`, `data.format`, `data.bytes`, `data.bytes_b64` (the exported
  content, base64), `frame.slug` and `frame.url` (the doc's id and link).
- A hook answering `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"…"}}` reaches Claude:
  the run's marker word came back in Claude's reply.

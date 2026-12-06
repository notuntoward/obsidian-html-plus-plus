---
name: obsidian-hotkey-conflicts
description: Diagnose duplicate Obsidian hotkeys and safely prioritize a view-scoped plugin command.
---

# Obsidian Hotkey Conflicts

Use this when a plugin command works from the command palette but its assigned shortcut is consumed by another command, or when a view-scoped shortcut must take priority only in a particular view.

## Diagnose the dispatcher before changing code

1. Reproduce in an isolated Obsidian app with a synthetic competing command using the same chord. Record which command runs, the active leaf/view, and whether the competing command is global or context-checked.
2. Do not assume `checkCallback` makes Obsidian try the next command for a duplicate chord. In this repository's isolated Obsidian test, the hotkey manager used the first matching baked binding and stopped after `executeCommand`; a first command that was unavailable in the current view could still prevent the competing command from running.
3. Do not assume a `window` capture listener registered from plugin `onload()` runs before Obsidian's dispatcher. In the same test, the competing command ran before a later plugin `window` listener, so `stopImmediatePropagation()` could not undo it.
4. Test both contexts: the intended view must run the plugin command, and another view must preserve the competing command's behavior. Test the actual assigned chord as well as command-palette invocation.

## Active-view checks

After programmatic tab selection, generic active-view lookup can be stale in some test conditions. This repository's regression deliberately made `getActiveViewOfType()` return `null` while an HTML++ leaf was selected; `commons/workspace`'s `getActiveLeafInFocusedWindow(app)?.view` still resolved the selected leaf. That proves resilience to the stale lookup, not that another plugin or Commons caused a particular live failure; attribute a cause only after observing the failing runtime state.

## Internal hotkey-manager workarounds

Obsidian's public declarations in this repository do not expose `HotkeyManager`, although methods such as `getHotkeys()` and `bake()` exist at runtime. Treat them and fields such as `bakedIds` and `bakedHotkeys` as unsupported internals, not a general plugin pattern. Prefer supported command registration when conflicts do not need to be overridden; use internals only when the requirement justifies the compatibility risk and the user accepts it.

If an internal priority workaround is necessary, inspect the installed runtime in a disposable app first, feature-detect the exact shape, preserve the normal command order outside the intended view, and surface an error if the internal shape changes. Keep user shortcuts unset by default when requested; only prioritize bindings the user actually assigned. Add a regression for the conflict and for behavior outside the target view. Recheck the runtime artifact and Obsidian behavior after upgrades.

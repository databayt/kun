---
name: Screenshot
description: View most recent screenshot from Desktop or Downloads
when_to_use: "Use when the most recent screenshot from Desktop or Downloads should be opened and read — usually a UI bug or design reference just captured. Triggers on: look at my screenshot, I just took a screenshot, check the image I saved, see the screen grab."
argument-hint: "[path]"
allowed-tools: ["Read", "Bash(ls *)"]
lane: build
effort: medium
---

# View Recent Screenshot

Find and display the most recent screenshot.

## Argument: $ARGUMENTS

## Instructions

1. If user provided a specific path, read that file directly
2. Otherwise, find the most recent screenshot:
   ```bash
   # macOS saves to Desktop; Windows to Pictures/Screenshots (often under OneDrive); Linux to Pictures
   find ~/Desktop ~/Pictures ~/OneDrive/Desktop ~/OneDrive/Pictures ~/Downloads -maxdepth 2 -iname '*screen*shot*.png' -mtime -30 -exec ls -t {} + 2>/dev/null | head -1
   ```
3. If nothing is found (a Windows in another language names the file differently), take the newest image:
   ```bash
   find ~/Desktop ~/Pictures ~/OneDrive ~/Downloads -maxdepth 3 -name '*.png' -mtime -2 -exec ls -t {} + 2>/dev/null | head -1
   ```
4. Display the screenshot and describe what you see

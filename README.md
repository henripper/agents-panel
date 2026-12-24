# agents-panel

A Claude Code mod that shows your session's sub-agents live, in a panel beside the chat.

- Running and finished counts, and a count per model
- A card per agent: title, model, time, recent tool activity, and the code it is editing or running
- Each agent's last words, its recent steps with ✓ or ✗ and how long they took, and a call count
- Files as agents make them: written, edited, saved by a command, or a screenshot taken or looked at. Pictures show as thumbnails. The newest stays bright, older ones dim after 20 seconds and go after 3 minutes or when newer ones push them out
- Press a picture or document to open it in its own app; any other file, scripts included, is shown in its folder
- Cards shrink as more agents run or the panel gets shorter

It also puts the time on chat messages, and marks replies that arrived since your last message with **new**.

The panel opens when the first sub-agent starts. `/agent-panel` reopens it.

Screenshots that come without a file are kept in the plugin's data folder, the newest 40. Thumbnails are drawn in the desktop app and in terminals that show images; elsewhere you get the file name.

## Install

At the prompt of a terminal session:

```
/plugin install agents-panel --marketplace henripper/agents-panel
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `henripper/agents-panel`, then Add plugin.

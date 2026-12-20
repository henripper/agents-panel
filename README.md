# agents-panel

A Claude Code mod that shows your session's sub-agents live, in a panel beside the chat.

- Running and finished counts, and a count per model
- A card per agent: title, model, time, recent tool activity, and the code it is editing or running
- Cards shrink as more agents run or the panel gets shorter

It also puts the time on chat messages, and marks replies that arrived since your last message with **new**.

The panel opens when the first sub-agent starts. `/agent-panel` reopens it.

## Install

At the prompt of a terminal session:

```
/plugin install agents-panel --marketplace henripper/agents-panel
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `henripper/agents-panel`, then Add plugin.

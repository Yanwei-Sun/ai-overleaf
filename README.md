# Ask AI in Overleaf

Your own AI inside Overleaf: **one specific chat (session)** of Claude Code, Codex, or any other agent, the one that already knows your paper.

<img src="pictures/ask.png" width="830" alt="1: the same sentence is selected in the LaTeX source, and in the PDF, each time with the button Ask AI beside it. 2: the request is: Say why, in a few words. The new words stand in the source and in the PDF, in blue, and the box shows the change with the buttons Undo and Keep.">

- **Select words in the LaTeX source or in the PDF, press Ask AI, and say what you want.** The AI answers in the box, or makes the change in your paper, also in a file that is not open. From the PDF it gets the page and the words around your selection.
- **Write in the same file at the same time.** The AI writes through Overleaf's own editor, the way a co-author does, while you keep typing. Its new words are blue; press **Keep** or **Undo**. When both of you change the same sentence, you see both versions and choose.
- **One specific chat for each paper.** Connect each Overleaf project to its own Claude Code or Codex session.

<img src="pictures/projects.png" width="830" alt="Three Overleaf projects, each with a line to an AI of its own: one to a chat with Claude, one to a chat with GPT, and one to a new chat for each question.">

To connect a chat, press **Ask AI**, choose **Connect a chat**, and paste the sentence it gives you into the session that knows the paper. With **New chat**, a fresh session answers each question. The top of the box shows who answers.

## Set it up

Paste this into your AI agent:

```text
Set up "Ask AI in Overleaf" for me: read https://github.com/Yanwei-Sun/ai-overleaf/blob/main/SETUP.md and do every step. My paper in Overleaf: <its address>
```

Your agent does the rest and tells you where to click. It works on Mac, Windows and Linux. You need Chrome.

Your questions and your paper stay on your computer and go only to the AI you use.

---

For AI agents: [SETUP.md](SETUP.md) sets it up, [AGENTS.md](AGENTS.md) explains how to connect to a paper and answer.

# Ask AI in Overleaf

Your own AI inside Overleaf: **one specific chat (session)** of Claude Code, Codex, or any other agent, the one that already knows your paper. It answers beside your text and writes in your paper with you.

- **Select words in the PDF or in the source, and press Ask AI.** Ask a question, or say what to change.
- **Write in the same file at the same time.** You keep typing while the AI's words come in, in blue. Press **Keep** or **Undo**.
- **One specific chat for each paper.** Connect each Overleaf project to its own Claude Code or Codex session.

[Set it up](#set-it-up) with one line for your AI agent.

## Select words in the PDF

<img src="pictures/pdf.png" width="830" alt="1: a sentence is selected in the PDF, with the button Ask AI beside it. 2: the box with these words, the question and the answer.">

Select words while you read, press **Ask AI**, and type your question. The answer stands in the box. When you ask for a change, the AI makes it in the source.

## Select words in the source

<img src="pictures/text.png" width="830" alt="A sentence is selected in the source. The request is: This is wordy. Can you say it in one short sentence? The new words stand in the paper, in blue.">

Say what you want as you would to a co-author. The new words go straight into the paper, and the box shows what has changed.

## Write in the same file at the same time

<img src="pictures/together.gif" width="830" alt="Somebody types a sentence, and at the same time the AI's new words come into another paragraph of the same file.">

The AI writes through Overleaf's own editor, the way a co-author does. It changes the words you asked about, and your cursor and your typing stay where they are. When both of you change the same sentence, the box shows both versions and you choose.

Its words are blue in the PDF and in the source, where they stand in `\ai{…}`. **Keep** makes them yours.

## One specific chat for each paper

<img src="pictures/projects.png" width="830" alt="Three Overleaf projects, each with a line to an AI of its own: one to a chat with Claude, one to a chat with GPT, and one to a new chat for each question.">

- **Connect a chat:** choose the session that already knows the paper. The button gives you a sentence; paste it into that chat, and from then on it answers in this project.
- **New chat:** a fresh session answers each question.

The top of the box shows who answers, for example "my paper · Opus 5.6 max". Switch there whenever you like.

## Set it up

Paste this into your AI agent:

```text
Set up "Ask AI in Overleaf" for me: read https://github.com/Yanwei-Sun/ai-overleaf/blob/main/SETUP.md and do every step. My paper in Overleaf: <its address>
```

Your agent does the rest and tells you where to click. You need Chrome and a Mac; Windows and Linux are next.

Your questions and your paper stay on your computer and go only to the AI you use.

---

For AI agents: [SETUP.md](SETUP.md) sets it up, [AGENTS.md](AGENTS.md) explains how to connect to a paper and answer.

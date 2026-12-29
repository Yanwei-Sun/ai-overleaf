# Ask AI in Overleaf

A button in Overleaf that asks your own AI, Claude Code or Codex for instance, and lets it write in your paper.

- **Ask in the source or in the PDF.** Select words, press **Ask AI**, and say what you want. A question is answered beside the text. A change goes straight into the paper, in blue, until you press **Keep** or **Undo**.
- **You and the AI write in the same file at the same time.** You go on typing while its new words come in.
- **Each paper has its own AI.** Connect one Overleaf project to one chat and the next project to another, so that the AI that answers knows the paper.

## Words in the source

<img src="pictures/box.png" width="830" alt="A sentence is selected in the source. The request is: This is wordy. Can you say it in one short sentence? The new words stand in the paper, in blue.">

Say it as you would say it to a co-author. The new words replace the old ones, and the box shows what has changed.

## Words in the PDF

Read the PDF, and ask where you stop. You can ask for a change there as well: the AI finds the place in the source and writes it there.

## You and the AI in the same file

Both of you can write in one file at the same time.

- The AI's words go in through Overleaf's own editor, like those of a co-author who types. No file is ever uploaded over yours.
- Only the words concerned change. Your cursor, your selection and what you are typing stay as they are, and your ⌘Z takes back only what you have written yourself.
- If you or a co-author have changed the same passage meanwhile, nothing is overwritten. The box shows both versions, and you decide.
- New words for another file go in there, and your file stays open.
- The paper has to be open in Chrome. Otherwise the new words wait until you open it.

In the source, new words stand in `\ai{…}`, or in a mark with a name of your own (`aiMark` in the settings). If the paper does not know such a command yet, a line before `\begin{document}` defines it.

## Each paper has its own AI

Every Overleaf project has a connection of its own. The chat that answers in one paper never gets the questions of another one, unless you connect it there too. A project that is new says "Not connected", and nobody answers there until you choose:

- **Connect a chat:** a chat that already knows the paper answers. The box copies a sentence with the address of the project. Paste it into that chat, on the computer with the server.
- **New chat:** a new AI answers each question.

The top of the box shows who answers, for example "my paper · Opus 5.6 max", and you can change it there at any time. If your chat does not know the skill in that sentence, say instead:

> Read AGENTS.md in the folder ai-overleaf, and answer my questions in the Overleaf project https://www.overleaf.com/project/…

It then runs one of these:

```sh
# Claude Code (in its Monitor tool)
while true; do node bridge/listen.mjs --name "my paper" --overleaf https://www.overleaf.com/project/… 2>&1; sleep 20; done

# Codex
node bridge/projects.mjs --connect https://www.overleaf.com/project/… --codex $CODEX_THREAD_ID
```

Short requests such as "explain" or "fix grammar" always go to a new AI, because it answers in seconds.

## How it works

The button belongs to Chrome. It sends the question to a small server on a computer that is always on, and there your own AI answers: Claude Code, Codex, or any other that can run a command. Yanwei's computers share one server. Friends and co-authors [run their own](#for-a-friend-or-co-author), with their own AI and for their own papers.

## Install the button

Once on each Mac of Yanwei. Paste this into the AI agent there:

```text
Please install my Chrome extension "Ask AI in Overleaf" on this Mac. You have my OK for every step below.

1. Run: gh repo clone Yanwei-Sun/ai-overleaf ~/ai-overleaf && ~/ai-overleaf/install.sh
   If gh is missing or not signed in, tell me. The script keeps a copy in ~/Library/Application Support/Ask AI in Overleaf/ai-overleaf, which is brought up to date by itself. After that, delete ~/ai-overleaf.
2. In the Google Chrome that I already use, open chrome://extensions, switch on Developer mode (it must stay on), press "Load unpacked" and choose the folder "extension" in that copy. Do not quit Chrome, do not start a second one, and leave my other extensions alone.
   If you cannot click in Chrome yourself: tell me to open that page, to switch on Developer mode, and to drag the folder "extension", which the Finder shows, onto the page.
3. Reload my Overleaf tab. The button "Ask AI" must be at the bottom right of the text. Press it. If the box shows a four-digit number, tell me the number.
```

Or by hand:

1. In the Terminal: `gh repo clone Yanwei-Sun/ai-overleaf && ai-overleaf/install.sh`
2. In Chrome, open `chrome://extensions`, switch on **Developer mode** and leave it on. Drag the folder `extension`, which the Finder shows, onto that page.
3. Reload your Overleaf tab. The button **Ask AI** is at the bottom right of the text.

**If the box shows a number,** type it into a chat with your AI on the computer with the server. That connects this computer.

## A link to one file

Overleaf has no link to a single file of a project. With the button there is one: put `#file=` and the path of the file behind the address of the project, for instance `https://www.overleaf.com/project/<number of the project>#file=sections/model.tex`. Overleaf then opens with that file. Without the button, such a link opens the project as usual.

## Updates

They come by themselves. Each computer looks here every 15 minutes, and the button in Chrome renews itself as soon as its box is closed. Overleaf need not be loaded again.

Whoever can write to this project can therefore change the button on all of these computers. Give that right to nobody whom you would not let use your Overleaf account.

To take the button away, run `~/Library/Application\ Support/Ask\ AI\ in\ Overleaf/ai-overleaf/uninstall.sh`, and press **Remove** on `chrome://extensions`.

## For a friend or co-author

You need a Mac with Node 22.13 or newer, `gh` signed in to GitHub, and Claude Code or Codex. Your questions go to your own AI, on your own Mac:

```sh
gh repo clone Yanwei-Sun/ai-overleaf && cd ai-overleaf
npm ci && npm run build
./install.sh http://127.0.0.1:47190   # the button, for the server on this Mac
npm start                             # the server; leave it running
```

- Then steps 2 and 3 above. Take the folder `extension` that the Finder shows, not the one in this folder.
- Chrome asks once whether www.overleaf.com may access other apps and services on this device. Press **Allow**.
- When the box shows a number, say to your own AI: "Read AGENTS.md in the folder ai-overleaf. The number is …" Never say it to the AI of somebody else: whoever is connected asks in the name of that person and reads all questions and answers.
- Your AI always gets the file that is open in Overleaf. It can read the rest of the paper only if Git on your Mac is signed in to git.overleaf.com.
- The button renews itself, the server does not: `git pull && npm ci && npm run build`, then start it again.

## What stays private

- This project has no key in it. A computer can ask only after you have typed its number into your chat.
- Your questions, the answers and a copy of the paper stay on the computer with the server, in its folder `data`. They never come into this project.
- The AI that answers gets your question and can read the paper.
- Between Yanwei's computers everything passes through latex.yanweisun.com, which keeps nothing.
- The button works only on the pages of your projects in Overleaf.

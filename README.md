# Ask AI in Overleaf

Select words in your Overleaf paper, press **Ask AI**, and say what you want. The answer to a question stands in the box. New words go straight into the paper, in blue, until you press **Keep** or **Undo**.

<img src="pictures/box.png" width="820" alt="Selected words in Overleaf, a request about them, and the new words in the paper">

In the source, new words stand in `\ai{…}`, or in a mark with a name of your own (`aiMark` in the settings). If the paper does not know such a command yet, a line before `\begin{document}` defines it. New words for another file go in there as well, and your file stays open.

The button belongs to Chrome. It sends the question to a small server on a computer that is always on, and there your own AI answers: Claude Code, Codex, or any other that can run a command. Yanwei's computers share one server. Co-authors [run their own](#for-a-co-author).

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

## Connect an AI to a paper

Each Overleaf project has its own connection. In a project without one the box says "Not connected", and nobody answers there until you choose:

- **Connect a chat:** a chat that knows the paper answers. The box copies a sentence with the address of the project. Paste it into that chat, on the computer with the server.
- **New chat:** a new AI answers each question.

The top of the box shows which chat answers, for example "my paper · Opus 5.6 max", and you can change it there. If your chat does not know the skill in that sentence, say instead:

> Read AGENTS.md in the folder ai-overleaf, and answer my questions in the Overleaf project https://www.overleaf.com/project/…

It then runs one of these:

```sh
# Claude Code (in its Monitor tool)
while true; do node bridge/listen.mjs --name "my paper" --overleaf https://www.overleaf.com/project/… 2>&1; sleep 20; done

# Codex
node bridge/projects.mjs --connect https://www.overleaf.com/project/… --codex $CODEX_THREAD_ID
```

Short requests such as "explain" or "fix grammar" always go to a new AI, because it answers in seconds.

## A link to one file

Overleaf has no link to a single file of a project. With the button there is one: put `#file=` and the path of the file behind the address of the project, for instance `https://www.overleaf.com/project/<number of the project>#file=sections/model.tex`. Overleaf then opens with that file. Without the button, such a link opens the project as usual.

## Updates

They come by themselves. Each computer looks here every 15 minutes, and the button in Chrome renews itself as soon as its box is closed. Overleaf need not be loaded again.

Whoever can write to this project can therefore change the button on all of these computers. Give that right to nobody whom you would not let use your Overleaf account.

To take the button away, run `~/Library/Application\ Support/Ask\ AI\ in\ Overleaf/ai-overleaf/uninstall.sh`, and press **Remove** on `chrome://extensions`.

## For a co-author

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

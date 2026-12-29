# Set up "Ask AI in Overleaf" (for AI agents)

You are an AI agent, and your user wants the button **Ask AI** in Overleaf. Do the steps below yourself. They work on macOS, Windows and Linux. The user does two things: drag a folder into Chrome, and press the button in Overleaf. Keep your messages to the user short and plain, one step at a time, and leave out commands and technical words.

What you set up:

- **the server**, a small program on this computer, at `http://127.0.0.1:47190`
- **the button**, a Chrome extension
- **the connection** between a chat, usually this one, and the user's Overleaf project

The commands are the same in zsh, bash and PowerShell. If PowerShell says that running scripts is disabled, write `npm.cmd` instead of `npm`.

## 1. Look at the computer

| Needed | macOS | Windows | Linux |
|---|---|---|---|
| **Node 22.22 or newer:** `node --version` | `brew install node`, or the installer from https://nodejs.org | `winget install OpenJS.NodeJS.LTS` | https://nodejs.org/en/download |
| **Git:** `git --version` | `xcode-select --install` | `winget install Git.Git` | the package `git` |
| **Google Chrome,** from https://www.google.com/chrome | `/Applications/Google Chrome.app` | `Google\Chrome\Application\chrome.exe` in `$env:ProgramFiles` or `$env:LOCALAPPDATA` | `google-chrome --version` |

Ask the user before you install something. On Windows, your shell finds a new program after this:

```powershell
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
```

## 2. Get the project

It stays where you put it: the server runs from this folder, and Chrome loads the button from it. The home folder of the user is a good place.

```sh
cd ~
git clone https://github.com/Yanwei-Sun/ai-overleaf.git
cd ai-overleaf
npm install
```

All commands from here on run in this folder.

## 3. Start the server

It has to run whenever the user works in Overleaf. Ask the user: "Shall it start by itself when you log in? Then the button always works."

**If yes,** this starts it in the background, now and at every login:

```sh
npm run autostart
```

A few seconds later it says "Ask AI in Overleaf is running." It uses what the system has for this:

| | What it sets up | See it |
|---|---|---|
| macOS | a LaunchAgent, `~/Library/LaunchAgents/ai-overleaf.server.plist` | `launchctl print gui/$(id -u)/ai-overleaf.server` |
| Windows | a task of the Task Scheduler, "Ask AI in Overleaf" | `schtasks /query /tn "Ask AI in Overleaf"` |
| Linux | a service of systemd for this user, `~/.config/systemd/user/ai-overleaf.service` | `systemctl --user status ai-overleaf` |

`data/server.log` keeps what the server has to say. On a Mac, the system may show the user a note about a new background item; that is this one.

**If no,** run `npm start` in the background with your own tools, or let the user keep it open in a terminal window. Ctrl+C stops it.

Check it: this says 200, and there is a folder `button` now.

```sh
node -e "fetch('http://127.0.0.1:47190/ask').then(r => console.log(r.status))"
```

## 4. Put the button into Chrome

The server has written the button into the folder `button`, with everything in it that it needs. Show it to the user in a window: `open -R button` on macOS, `explorer.exe .` on Windows, `xdg-open .` on Linux.

Say to the user: "Please open `chrome://extensions` in Chrome, switch on **Developer mode** at the top right, and drag the folder **button** from the window that I have opened onto that page."

**Load unpacked** on that page does the same, for a user who would rather choose the folder than drag it. If you can work in the user's Chrome yourself, take that way. Use the Chrome window that is open, and leave Developer mode on.

## 5. Press it in Overleaf

Say to the user: "Please reload your paper in Overleaf. If Chrome asks at the top left about apps on this device, press **Allow**. Then press **Ask AI** at the bottom right of the text."

Check it: the paper is in this list now, with its number and its name.

```sh
node bridge/projects.mjs
```

## 6. Connect this chat to the paper

Read [AGENTS.md](AGENTS.md): "Connect this session to a project" and "Answer". Connect the project whose address the user has given you. If there is none, take the one from step 5, and ask first: "Shall I answer in '<name of the paper>'?"

For each further paper, the user opens the box there, presses **Connect a chat**, and pastes the sentence into the chat that knows that paper.

## 7. Try it

Say to the user: "Select a sentence in your paper, press **Ask AI**, and type: What do you think of this sentence?" The question arrives here. Answer it as AGENTS.md says, and make sure that the user sees your answer in the box.

Then say what is possible now, in two or three sentences: select words in the source or in the PDF; ask, or say what to change; new words come in blue, and **Keep** or **Undo** settles them, while the user goes on typing.

## Good to know

- **The whole paper.** You always get the file that is open. To read all files of a project, Git on this computer must be signed in to git.overleaf.com. The user makes a token in Overleaf (Account settings, Git integration), runs `git ls-remote https://git.overleaf.com/<number of the project>` in a terminal, and types `git` as the name and the token as the password. On Linux, first let Git keep it: `git config --global credential.https://git.overleaf.com.helper store`.
- **Links to a file.** With the button, `https://www.overleaf.com/project/<number>#file=sections/model.tex` opens that file.
- **New chats.** With **New chat**, and for short requests such as "explain this" or "fix the grammar", the server starts `claude`, the program of Claude Code. It has to be installed on this computer and signed in. For another program, more than one AI, the model, and the colour of new words, see "Run the server" in AGENTS.md.
- **Updates.** `git pull`, then `npm install`, then `npm run autostart` once more (or stop the server and `npm start`). Chrome takes over a newer button by itself, a few minutes later.
- **Another computer of the user** gets its own: do the same steps there. One server can also serve them all, see "Run the server" in AGENTS.md.
- **An own version.** Fork the project, and clone the fork in step 2.
- **Keep it private.** The folders `button` and `data` have the key to the user's questions and answers in them. They stay on this computer.
- **Remove it.** `npm run autostart off`, then **Remove** on the card "Ask AI in Overleaf" on `chrome://extensions`, then delete the folder.

## If something does not work

| What the user sees | What to do |
|---|---|
| No button in Overleaf | Reload the page. On `chrome://extensions`, the card "Ask AI in Overleaf" must be on, and Developer mode too. |
| "The AI cannot be reached at the moment." | Check the server as in step 3; `npm run autostart` starts it anew, and the end of `data/server.log` says what is wrong. |
| "Please click "Allow" at the top left." | Chrome asks there, once, whether Overleaf may reach the server on this computer. After **Allow** the box is there. |
| "Chrome does not let Overleaf reach your AI." | The user has pressed **Block**. The box says how to change it, and comes by itself then. |
| A four-digit number | The button has an old key. On `chrome://extensions`, press the round arrow on its card, then reload Overleaf. |
| "Not connected" | Step 6: no chat is connected to this project yet. |
| "… is not connected right now. Your question waits." | The chat is not listening. Start the command from AGENTS.md again; the question comes then. |
| "Not logged in · Please run /login" | New chats use Claude Code on this computer. The user starts `claude` in a terminal once and signs in. |
| "The program "claude" was not found." | The same: install Claude Code, or choose another program ("Run the server" in AGENTS.md). A connected chat works without it. |

| What you see | What to do |
|---|---|
| "Another program uses http://127.0.0.1:47190." | Choose another number: `npm run autostart -- http://127.0.0.1:47290`. If the button is in Chrome already, press the round arrow on its card and reload Overleaf. |
| "It runs in a window already." | Somebody has started it with `npm start`. Stop that one, then try again. |
| "systemd does not run for this user here" | Use `npm start`. |
| The commands in `bridge/` do not reach the server, though step 3 says 200 | Your tools run in a sandbox. Let these commands reach 127.0.0.1 and write in this folder. |
| Something ran before a newer Node was installed, and does not start now | `npm install`, then `npm run autostart` once more. |

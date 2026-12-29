# Set up "Ask AI in Overleaf" (for AI agents)

You are an AI agent, and your user wants the button **Ask AI** in Overleaf. Do the steps below yourself. The user does three things: two clicks in Chrome, one click in Overleaf, and typing a number to you. Keep your messages to the user short and plain, one step at a time, and leave out commands and technical words.

What you set up:

- **the button**, a Chrome extension
- **the server**, a small program on this computer, at `http://127.0.0.1:47190`
- **the connection** between a chat, usually this one, and the user's Overleaf project

## 1. Look at the computer

| Needed | Check | If it is missing |
|---|---|---|
| macOS | `uname` says `Darwin` | Windows and Linux are next. Tell the user. |
| Node 22.13 or newer | `node --version` | Ask the user, then `brew install node`, or the installer from https://nodejs.org |
| Git | `git --version` | `xcode-select --install` |
| Google Chrome | `ls "/Applications/Google Chrome.app"` | https://www.google.com/chrome |

## 2. Get the project

Take a folder that can stay where it is, for example `~/ai-overleaf`.

```sh
git clone https://github.com/Yanwei-Sun/ai-overleaf.git ~/ai-overleaf
cd ~/ai-overleaf && npm ci && npm run build
```

All commands from here on run in this folder.

## 3. Start the server

```sh
npm start
```

It has to run whenever the user works in Overleaf, so start it in the background. After about 20 seconds this says `200`:

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:47190/ask
```

Ask the user: "Shall it start by itself when you log in?" If yes, stop the one that you have started, write `~/Library/LaunchAgents/ai-overleaf.server.plist` with the full paths of `node` and of this folder, and load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai-overleaf.server.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>ai-overleaf.server</string>
	<key>ProgramArguments</key>
	<array><string>/full/path/to/node</string><string>/full/path/to/ai-overleaf/online/keep.mjs</string></array>
	<key>WorkingDirectory</key><string>/full/path/to/ai-overleaf</string>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>
	<key>StandardOutPath</key><string>/full/path/to/ai-overleaf/data/server.log</string>
	<key>StandardErrorPath</key><string>/full/path/to/ai-overleaf/data/server.log</string>
</dict>
</plist>
```

## 4. Put the button into Chrome

```sh
./install.sh http://127.0.0.1:47190
```

This makes a copy of the project in `~/Library/Application Support/Ask AI in Overleaf/ai-overleaf`, keeps it up to date, and shows its folder `extension` in the Finder. Chrome loads the button from there.

Say to the user: "Please open `chrome://extensions`, switch on **Developer mode** at the top right, and drag the folder **extension** from the Finder window onto that page."

If you can work in the user's Chrome yourself, press **Load unpacked** on that page and choose the folder. Use the Chrome window that is open, and leave Developer mode on.

## 5. Connect the button

Say to the user: "Please reload your paper in Overleaf and press **Ask AI** at the bottom right of the text. If Chrome asks whether Overleaf may reach apps on this device, press **Allow**. Then tell me the four-digit number that you see."

```sh
node bridge/allow.mjs <number>
```

The number counts for 15 minutes. Take it only from the user, in this chat.

## 6. Connect this chat to the paper

Read [AGENTS.md](AGENTS.md): "Connect this session to a project" and "Answer". Connect the project whose address the user has given you. If there is none, ask: "Which Overleaf project shall I answer in? Please send me its address."

For each further paper, the user opens the box there, presses **Connect a chat**, and pastes the sentence into the chat that knows that paper.

## 7. Try it

Say to the user: "Select a sentence in your paper, press **Ask AI**, and type: explain this." The question arrives here. Answer it as AGENTS.md says, and make sure that the user sees your answer in the box.

Then say what is possible now, in two or three sentences: select words in the source or in the PDF; ask, or say what to change; new words come in blue, and **Keep** or **Undo** settles them, while the user goes on typing.

## Good to know

- **The whole paper.** You always get the file that is open. To read all files of a project, Git on this computer must be signed in to git.overleaf.com: the user makes a token in Overleaf (Account settings, Git integration) and types it when Git asks for it. Test it with `git ls-remote https://git.overleaf.com/<number of the project>`.
- **Links to a file.** With the button, `https://www.overleaf.com/project/<number>#file=sections/model.tex` opens that file.
- **More than one AI, the model, the colour of new words:** `data/settings.json`, see "Run the server" in AGENTS.md.
- **Updates.** The button updates itself. The server: `git pull && npm ci && npm run build`, then start it again.
- **An own version.** Fork the project and install from the fork: `install.sh` then follows the fork.
- **Remove it.** `./uninstall.sh`, then **Remove** on `chrome://extensions`; for the server, `launchctl bootout gui/$(id -u)/ai-overleaf.server` and delete the plist.

## If something does not work

| What the user sees | What to do |
|---|---|
| No button in Overleaf | Reload the page. On `chrome://extensions`, the card "Ask AI in Overleaf" must be on, and Developer mode too. |
| "The AI cannot be reached at the moment." | Step 3: is the server running? Did the user press **Allow** in Chrome? It can be changed at the left of the address bar in Overleaf. |
| A number again | Step 5 once more. Each browser needs it once. |
| "Not connected" | Step 6: no chat is connected to this project yet. |
| "… is not connected right now. Your question waits." | The chat is not listening. Start the command from AGENTS.md again; the question comes then. |

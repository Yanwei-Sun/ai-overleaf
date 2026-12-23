# From version 1.3 to this project

For a Mac on which "Ask AI in Overleaf" 1.3 was installed by hand. Paste this into the AI agent there:

```text
Please move my Chrome extension "Ask AI in Overleaf" on this Mac to the version that keeps itself up to date. You have my OK for every step below. Do not quit Chrome, do not start a second one, and leave my other extensions alone.

1. Version 1.3 is in the folder ~/Library/Application Support/Ask AI in Overleaf (manifest.json, config.js, box.js, paper.js and four icons). Leave it as it is for now, also in Chrome: it keeps the connection to my AI. Do not press "Remove" there.

2. Run: gh repo clone Yanwei-Sun/ai-overleaf ~/ai-overleaf && ~/ai-overleaf/install.sh
   If gh is missing or not signed in, tell me. It must say "Ask AI in Overleaf" with a version of 1.4 or higher, "and is kept up to date from now on". The script keeps a copy in ~/Library/Application Support/Ask AI in Overleaf/ai-overleaf and adds a job of macOS that brings it up to date every 15 minutes. After that, delete ~/ai-overleaf.

3. In the Google Chrome that I already use, on the page chrome://extensions, with Developer mode on, which must stay on: press "Load unpacked" and choose this folder:
   ~/Library/Application Support/Ask AI in Overleaf/ai-overleaf/extension
   It takes the place of version 1.3. If you cannot click in Chrome yourself: tell me to open that page and to drag the folder "extension", which the Finder shows, onto it.

4. Check it: there is one card "Ask AI in Overleaf", with version 1.4 or higher, and its "Details" say "Loaded from" and the folder of step 3.

5. Reload every Overleaf tab that is open. Press "Ask AI" at the bottom right of the text. The box must open without a number. If it shows a four-digit number all the same, tell me the number: I type it into the chat with my AI on the computer with the server.

6. Only when all of this is right: delete the files of version 1.3 from step 1. The folder ai-overleaf beside them must stay.

At the end, tell me in two lines which version runs now, and what did not work.
```

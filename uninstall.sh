#!/bin/zsh
# Takes away what install.sh has made: the job of macOS and the copy of this project (it goes to the Trash). In Chrome the
# button is removed on the page chrome://extensions.

set -eu
copy="$HOME/Library/Application Support/Ask AI in Overleaf/ai-overleaf"
label=local.ask-ai-in-overleaf

launchctl bootout gui/$(id -u)/$label 2> /dev/null || true
rm -f "$HOME/Library/LaunchAgents/$label.plist" "$HOME/Library/Logs/ask-ai-in-overleaf.log"
if [[ -d $copy ]]; then
  mkdir -p "$HOME/.Trash"
  mv "$copy" "$HOME/.Trash/ai-overleaf $(date '+%Y-%m-%d %H.%M.%S')"
fi
rmdir "${copy:h}" 2> /dev/null || true
print 'Removed. In Chrome, press "Remove" on the page chrome://extensions.'

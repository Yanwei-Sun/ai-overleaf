#!/bin/zsh
# For somebody with a server of his own on the internet (AGENTS.md, "Run the server"): puts the button on this Mac and keeps it
# up to date. For a server on this computer alone, SETUP.md is the way.
#
#   ./install.sh https://<address>
#   ./install.sh                       once more, with the address that it has
#
# - a copy of this project in ~/Library/Application Support/Ask AI in Overleaf/ai-overleaf; Chrome loads its folder "extension"
# - a job of macOS that runs "git pull --ff-only" there every 15 minutes, with the sign-in that gh or git has on this Mac;
#   its log is ~/Library/Logs/ask-ai-in-overleaf.log
# uninstall.sh takes both away.

set -eu
copy="$HOME/Library/Application Support/Ask AI in Overleaf/ai-overleaf"
label=local.ask-ai-in-overleaf
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/ask-ai-in-overleaf.log"
here=${0:A:h}
fail () { print -ru2 -- "$1"; exit 1 }

server=${1:-}
server=${server%/}
[[ -n $server || -d $copy/.git ]] || fail 'Which server shall the button ask? ./install.sh https://<address>. For a server on this computer alone, see SETUP.md.'
[[ -z $server || $server =~ '^(http://127\.0\.0\.1:[0-9]+|https://[A-Za-z0-9.-]+)$' ]] || fail "This is no address of a server: $server"

git=$(command -v git) && git --version > /dev/null 2>&1 || fail 'Git is missing. Run "xcode-select --install", then this again.'

# The project comes from where this copy of it has come from. The job has no terminal in which it could ask for a password, so
# it takes the way of gh, if gh is signed in here. That stands only in the settings of the copy, not in those of your Git.
from=
[[ $(git -C "$here" rev-parse --show-toplevel 2> /dev/null) == $here ]] && from=$(git -C "$here" config remote.origin.url) || true
[[ -n $from ]] || from=https://github.com/Yanwei-Sun/ai-overleaf.git
helper=credential.https://github.com.helper
sign=()
if [[ $from == *github.com[:/]* ]] && gh=$(command -v gh) && gh auth token --hostname github.com > /dev/null 2>&1; then
  from=https://github.com/${${from##*github.com[:/]}%.git}.git
  sign=("!${(q)gh} auth git-credential")
fi

if [[ -d $copy/.git ]]; then
  new=
  git -C "$copy" remote set-url origin "$from"
  if (( $#sign )); then git -C "$copy" config --replace-all $helper ''; git -C "$copy" config --add $helper "$sign"; fi
else
  new=1
  [[ ! -e $copy ]] || fail "There is something else in $copy"
  mkdir -p "${copy:h}"
  rm -rf "$copy.new"
  GIT_TERMINAL_PROMPT=0 git clone --quiet ${sign:+-c} ${sign:+$helper=} ${sign:+-c} ${sign:+$helper=$sign} "$from" "$copy.new" || fail "$from cannot be read with the sign-in of this Mac. Sign in with \"gh auth login\", then run this again."
  mv "$copy.new" "$copy"
fi

# Once as the job will do it: without this terminal and without anything that only this terminal knows.
agent=$(launchctl getenv SSH_AUTH_SOCK 2> /dev/null) || agent=
env -i HOME="$HOME" USER="${USER:-$(id -un)}" PATH=/usr/bin:/bin:/usr/sbin:/sbin GIT_TERMINAL_PROMPT=0 ${agent:+SSH_AUTH_SOCK=$agent} "$git" -C "$copy" pull --ff-only --quiet || fail "The copy cannot be updated: $copy"

[[ -z $server ]] || print -r -- "globalThis.ASK = {\"server\":\"$server\",\"updates\":true}" > "$copy/extension/config.js"

x () { print -rn -- "${${${1//&/&amp;}//</&lt;}//>/&gt;}" }
mkdir -p "${plist:h}" "${log:h}"
cat > "$plist" << END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$label</string>
	<key>ProgramArguments</key>
	<array>
		<string>$(x "$git")</string>
		<string>-C</string><string>$(x "$copy")</string>
		<string>pull</string><string>--ff-only</string><string>--quiet</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict><key>GIT_TERMINAL_PROMPT</key><string>0</string></dict>
	<key>StartInterval</key><integer>900</integer>
	<key>RunAtLoad</key><true/>
	<key>ProcessType</key><string>Background</string>
	<key>StandardOutPath</key><string>$(x "$log")</string>
	<key>StandardErrorPath</key><string>$(x "$log")</string>
</dict>
</plist>
END
me=gui/$(id -u)
launchctl bootout $me/$label 2> /dev/null || true
for i in {1..10}; do launchctl bootstrap $me "$plist" 2> /dev/null && break; sleep 0.5; done # the old one needs a moment to go
launchctl print $me/$label > /dev/null 2>&1 || fail "macOS has not taken the job: $plist"

version=$(sed -n 's/^ *"version": "\(.*\)",*$/\1/p' "$copy/extension/manifest.json")
print -r -- "Ask AI in Overleaf $version is in $copy and is kept up to date from now on."
[[ -z $new ]] && exit
print -r -- '
In Chrome: open chrome://extensions, switch on "Developer mode" and leave it on, and drag the folder "extension", which the
Finder shows now, onto that page. Then reload your Overleaf tab.'
open -R "$copy/extension"

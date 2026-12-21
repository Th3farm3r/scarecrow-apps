#!/bin/sh
# Builds the bot and packs it into one file for its server, in the release
# container (Q93):
#
#   bot/deploy/pack.sh             makes target/bot-<commit>.tar.gz
#
# deploy/pack.sh does the work, and deploy/check-pack.sh checks the pack.
exec sh "$(dirname "$0")/../../deploy/pack.sh" bot

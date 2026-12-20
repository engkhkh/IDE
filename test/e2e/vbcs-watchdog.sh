#!/bin/bash
# a finished suite (it printed FAILS:) that doesn't exit because the dotnet build server keeps it alive: stop the server
W=/home/claude/work
while pgrep -f "regress.sh|ab.sh" >/dev/null; do
  f=$(ls -t $W/pk-e2e*.out $W/r*/pk-e2e*.out 2>/dev/null | head -1)
  if [ -n "$f" ] && grep -qE '^FAILS:|^ALL PASSED|^[0-9]+ FAILED' "$f"; then
    sleep 25
    if [ "$f" = "$(ls -t $W/pk-e2e*.out $W/r*/pk-e2e*.out 2>/dev/null | head -1)" ] && pgrep -f "node e2e" >/dev/null; then pkill -f VBCSCompiler; pkill -f 'MSBuild.dll.*nodeReuse'; fi
  fi
  # no output for 4 minutes while a suite runs: its last step may be waiting on the build server at exit
  if [ -n "$f" ] && [ $(( $(date +%s) - $(stat -c %Y "$f") )) -gt 240 ] && pgrep -f VBCSCompiler >/dev/null && pgrep -f "node e2e" >/dev/null; then
    pkill -f VBCSCompiler; pkill -f 'MSBuild.dll.*nodeReuse'
  fi
  sleep 10
done

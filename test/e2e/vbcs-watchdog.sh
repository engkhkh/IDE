#!/bin/bash
# a finished suite (it printed FAILS:) that doesn't exit because the dotnet build server keeps it alive: stop the server
W=/home/claude/work
while pgrep -f "regress.sh|ab.sh" >/dev/null; do
  f=$(ls -t $W/pk-e2e*.out $W/r*/pk-e2e*.out 2>/dev/null | head -1)
  if [ -n "$f" ] && grep -q '^FAILS:' "$f"; then
    sleep 25
    if [ "$f" = "$(ls -t $W/pk-e2e*.out $W/r*/pk-e2e*.out 2>/dev/null | head -1)" ] && pgrep -f "node e2e" >/dev/null; then pkill -f VBCSCompiler; pkill -f 'MSBuild.dll.*nodeReuse'; fi
  fi
  sleep 10
done

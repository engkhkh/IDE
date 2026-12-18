#!/bin/bash
# Full packaged regression of the suites that exist on this machine (e2e8–e2e31, e2e33–e2e39; e2e1–e2e7 and e2e32 were
# lost with the old machine)
export NOVA_TRUST_ALL=1
W=/home/claude/work; EXE=$W/nova/dist/linux-unpacked/NovaIDE; cd $W
export NODE_PATH=$(npm root -g)
LOG=${1:-$W/regress.log}
for i in $(seq 8 40); do
  f=e2e$i.js
  [ -f "$f" ] || { echo "$f: MISSING"; continue; }
  NOVA_EXE=$EXE timeout 1500 xvfb-run -a -s "-screen 0 1400x900x24" node $f $W > $W/pk-e2e$i.out 2>&1
  echo "$f: $(grep -cE '^✓' pk-e2e$i.out) passed, $(grep -cE '^✗' pk-e2e$i.out) failed; $(grep -E 'ERRORS|CRASH' pk-e2e$i.out | head -2 | tr '\n' ' ')"; grep -E '^✗' pk-e2e$i.out | cut -c1-220
done
echo ALLDONE

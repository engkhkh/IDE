#!/bin/bash
# run the given suites against the given packaged app; outputs to $OUT/pk-e2eN.out
export NOVA_TRUST_ALL=1
W=/home/claude/work; EXE=$1; OUT=$2; shift 2; cd $W; mkdir -p $OUT
export NODE_PATH=$(npm root -g)
for i in "$@"; do
  NOVA_EXE=$EXE timeout 1500 xvfb-run -a -s "-screen 0 1400x900x24" node e2e$i.js $W > $OUT/pk-e2e$i.out 2>&1
  echo "e2e$i.js: $(grep -cE '^✓' $OUT/pk-e2e$i.out) passed, $(grep -cE '^✗' $OUT/pk-e2e$i.out) failed; $(grep -E 'ERRORS|CRASH' $OUT/pk-e2e$i.out | head -2 | tr '\n' ' ' | cut -c1-160)"
done
echo ALLDONE

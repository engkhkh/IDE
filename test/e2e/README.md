# End-to-end suites (Playwright + Electron)

Each `e2eN.js` drives the real app (or the packaged one with `NOVA_EXE`) under xvfb:

    NOVA_TRUST_ALL=1 NODE_PATH=$(npm root -g) xvfb-run -a node e2eN.js <work dir>

The work dir must contain the app as `<work dir>/nova` (a copy of this repository with `npm install` done) and the
suites' fixtures. `regress.sh` runs every suite against the packaged app; `ab.sh <exe> <out dir> N...` runs some
against any build (used to compare two versions); `vbcs-watchdog.sh` stops the dotnet build server when it keeps a
finished suite alive.

Needs: .NET 8 SDK (a `/global.json` pinning 8.0 when SDK 10 is also installed; e2e39 pins 10.0 for its .slnx checks),
an offline `~/.nuget/NuGet/NuGet.Config` (no sources), `<work dir>/dbgtools/{netcoredbg,js-debug}` (GitHub releases:
Samsung/netcoredbg linux-amd64, microsoft/vscode-js-debug js-debug-dap v1.105.0) and a copy in /tmp/dbgtools,
openssh-server (e2e34–e2e37, via test/sshd-test.sh), dockerd (e2e30–e2e33), debugpy + a wheel in /tmp/nova-wheels
(e2e37).

History: these files were recovered on 2026-12-17 after the work machine was replaced. e2e1–e2e7 and e2e32, the
fixture builders (mkrepo*.sh, testfw/, dbgrepo/) and the fake update feed were lost; most suites before e2e36 are their
first drafts and need those fixtures — see PLAN.md "Test status".

# Nova IDE

A Visual Studio style IDE built with Electron + Monaco. See PLAN.md for the roadmap.

## Install (Windows)
Run **NovaIDE-Setup-<version>.exe**. It installs for your user (no admin needed), adds Start menu and desktop
shortcuts, and adds:
- **Open with > Nova IDE** for .sln, .slnx, .csproj, .fsproj and .vbproj files (Visual Studio stays the default app);
- **Open with Nova IDE** when you right-click a folder (or empty space inside one) in File Explorer.

The installer is not code-signed, so Windows SmartScreen may say "Windows protected your PC":
click **More info > Run anyway**. Uninstall from Settings > Apps; your settings and extensions are kept
in `%APPDATA%\Nova IDE`.

Command line: `NovaIDE.exe C:\src\Shop\Shop.sln` (or a folder, project or file). If Nova IDE is already
running, the path opens in the existing window.

## Run from source
Requires Node.js 18+ (and the .NET SDK for C#, Git for the Git Changes window).

```
cd E:\projects-claude\NovaIDE
npm install
npm start
```
Or double-click `start.bat`.

If `npm install` stops at `node_modules\electron` with **"self-signed certificate in certificate chain"**, your
network (a company proxy, firewall or antivirus HTTPS scanning) is replacing GitHub's certificate, and Electron's
own download refuses it. Run **`setup-windows.cmd`** instead of `npm install`: it makes Node use the Windows
certificate store (`--use-system-ca`, Node 23.8+), skips Electron's own download and unpacks Electron from
`.cache\electron-v<version>-win32-x64.zip` (downloaded with PowerShell, which trusts the Windows store, when it is not
there yet). Otherwise: Either point Node at your network's root certificate (`set NODE_EXTRA_CA_CERTS=C:\certs\root.pem`,
then `npm install` again), or download `electron-v<version>-win32-x64.zip` from github.com/electron/electron/releases
in the browser into `%LOCALAPPDATA%\electron\Cache`. To just use Nova, run the installer instead — it needs none of this.

## Build the installer yourself
Double-click `build-installer.bat` (or `npm run dist`). The result is in `dist\`:
`NovaIDE-Setup-<version>.exe`, plus `latest.yml` and a `.blockmap` used for updates.

## Updates
Help > Check for Updates. Updates are off until you publish them somewhere: upload the three files from
`dist\` for each new version (bump `version` in package.json first), then add to settings.json
(Tools > Options > Edit JSON) either `"updateUrl": "https://your-server/nova-ide/"` (a folder holding those
files) or `"updateGithub": "owner/repo"` (GitHub Releases). Nova IDE then checks shortly after starting,
shows "Update available" in the status bar, downloads in the background and installs on restart.

## Extensions
Tools > Extensions (Ctrl+Shift+X). The Samples tab installs **Word Count**, **C# Snippets** and
**Midnight Theme**. To write your own, see [EXTENSIONS.md](EXTENSIONS.md).

## Logs
Help > Open Logs Folder (`%APPDATA%\Nova IDE\logs\main.log`) has startup info, crashes and errors.

## Try it
1. File > Open Folder (Ctrl+Shift+O) and pick `samples\HelloNova`
2. Open `Program.cs`, press **F5** to run, **Ctrl+Shift+B** to build
3. Break the code (delete a `;`) and build: the error appears in the Error List; click it to jump to the line
4. Press **Ctrl+`** for a terminal, **Ctrl+P** to jump to any file, **Ctrl+Shift+P** for every command
5. Open **Git Changes** (Ctrl+Alt+G): click a changed file to see the diff, type a message and press Ctrl+Enter to commit

## Solutions and projects
- **File > New > Project** (Ctrl+Shift+N): Console, Class Library, WPF, WinForms, ASP.NET Core (Web API, Razor Pages, MVC, Empty),
  Blazor, Worker, gRPC, MAUI, xUnit/NUnit/MSTest, Razor Class Library (whatever your .NET SDK has). New projects go to
  `source\repos` by default; you can create a new solution or add to the open one.
- **File > Open Project/Solution**: .sln, .slnx (.NET 9+) or a .csproj.
- **Solution Explorer** shows Solution > solution folders > projects > Dependencies (Frameworks, Packages, Projects) > files,
  hides bin/obj, and has a button to switch between Solution view and Folder view.
- **Startup project**: shown in bold and in the dropdown next to Start; right-click a project > Set as Startup Project.
  F5, Ctrl+F5 and the Start button use it; Ctrl+Shift+B builds the whole solution.
- Right-click a project: Build / Rebuild / Clean, Add Class (Shift+Alt+C), Add New Item (Ctrl+Shift+A), Add New Folder,
  Add Project Reference (Reference Manager), Manage NuGet Packages, Edit Project File, Open in Terminal, Remove from Solution.
- **Manage NuGet Packages**: Browse / Installed / Updates tabs, prerelease toggle, pick a version, Install / Update /
  Uninstall, Update All. Uses nuget.org by default; set `"nugetSource"` in settings.json for another v3 feed.

## Test Explorer
Test > Test Explorer (Ctrl+E, T), or the Test Explorer tab next to Solution Explorer. Works with xUnit, NUnit and
MSTest projects (anything `dotnet test` runs):
- tests appear as soon as a solution opens (found in the source, no build needed): Project > Namespace > Class > Test,
  theory / test-case rows under their method after a run
- Run All (Ctrl+R, A), Run Failed (Ctrl+R, F), run the test at the cursor or the tests in the file (Ctrl+R, T),
  debug them (Ctrl+R, Ctrl+T), Repeat Last Run (Ctrl+R, L), Cancel; or right-click any node
- pass/fail icons, durations, a progress bar, filter (Failed / Passed / Skipped / Not Run) and search
- the details pane shows the failure message, the stack trace (click a file:line to jump there) and test output
- above every test method in the editor: "✔ Passed | Run | Debug" (CodeLens)
- Debug runs the test under the .NET debugger, so breakpoints in tests and in your code are hit

## Git history and blame
Git > Git Repository (Ctrl+0, Ctrl+R), the 🕘 button in Git Changes, or Git > View Branch History:
- every commit of all branches (or one branch) with a graph of branches and merges, branch / remote / tag labels,
  author, date and ID; scrolls through any number of commits
- branch list (local, remotes, tags): click to show a branch's history, double-click to check it out, right-click to
  merge, branch from it or delete it
- search by message, author or commit ID
- commit details: full message, author, parents (click to jump), changed files with +/− lines; click a file to see
  what that commit changed (side-by-side or inline diff)
- right-click a commit: New Branch, New Tag, Checkout, Cherry-Pick, Revert, Reset (keep or delete changes), Copy ID
- **View File History** (Git menu, editor or Solution Explorer right-click): the commits that changed a file,
  following renames; double-click one to see that change
- **Blame (Annotate)** (Git menu, editor or Solution Explorer right-click): date and author next to every line;
  click an annotation to open that commit. Unsaved lines show as "Uncommitted"
- **inline blame**: the line with the cursor shows who changed it last ("Alice, 3 days ago • Fix login").
  Turn it off in Git > Show Inline Blame or Settings

## Pull requests (GitHub, GitHub Enterprise, Azure DevOps)
Git > View Pull Requests, Git > New Pull Request..., Git > Accounts...
- **Accounts**: sign in with a personal access token (GitHub scope `repo`; Azure DevOps "Code: Read & write").
  Tokens are stored encrypted with Windows (DPAPI). A signed-in GitHub CLI (`gh`) or GITHUB_TOKEN also works
- **Pull Requests window**: Open / Merged / Closed / All, filter box; details with author, branches, checks,
  reviewers and labels. Overview (description in Markdown + conversation, including code comments; add a
  comment with Ctrl+Enter), Files (fetched with git, +/- per file, click for the diff), Commits
- actions: Checkout (the branch, or pr/<n> for forks), Open in Browser, Review (Approve / Request Changes /
  Comment; Azure DevOps votes), Merge (merge commit / squash / rebase), Close (Abandon) / Reopen (Reactivate)
- **New Pull Request**: target branch, title and description filled in from your commits, draft option; an
  unpushed branch is pushed first. After pushing a branch Git Changes offers "Create a Pull Request"
- the status bar shows the pull request of the current branch (⇄ #12); click to open it
- the repository's `origin` decides the service (github.com, a GitHub Enterprise host, dev.azure.com,
  *.visualstudio.com). Settings: githubApiUrl / azureDevOpsUrl for GitHub Enterprise or Azure DevOps Server

## Work items (GitHub Issues, Azure Boards)
Git > View Work Items, Git > New Work Item... (same sign-in as pull requests: Git > Accounts...)
- queries: Assigned to me, Created by me, Mentioning me (GitHub), All open, Recently changed (Azure), Recently
  closed; search by title or #id
- details: type, state, author, assignee, labels/tags, description, comments (add one with Ctrl+Enter) and
  Development: linked pull requests, commits and branches
- State ▾ (Azure: the states of that work item type; GitHub: Close / Close as not planned / Reopen),
  Assign to Me, Open in Browser
- **Create Branch...**: `feature/<id>-short-title` from origin/main (Azure Boards also links the branch)
- **Add to Commit Message**: `#12` or `Fixes #12`; or type `#` in the commit message box for suggestions
- `#12` in commit messages (Git Repository window) and pull request descriptions are links to the work item
- New Pull Request lists the work items mentioned in your commits or branch name (Azure DevOps links them)

## Multiple windows
- File > New Window (Ctrl+Alt+Shift+N), File > Open Folder in New Window..., File > Close Window; on the welcome
  page Ctrl+click (or right-click) a recent folder to open it in a new window
- the Window menu lists the open windows (by folder) and switches between them
- every window is independent: its own folder or solution, terminals, builds, tests, debugger, language servers
  and file watching; closing a window stops what it started. Settings changes apply to all windows
- opening a folder that is already open in another window brings that window to the front
- starting Nova IDE again ("Open with Nova IDE", NovaIDE.exe <path>) opens the path in a new window
  (or in the window that already has it open)
- quitting remembers the open windows; the next start opens them again with their files

## Merge conflicts and stashes
When a merge, rebase, cherry-pick or revert stops on conflicts (started in Nova IDE with Git > Merge Branch into
Current..., from the Git Repository window, or on the command line), Git Changes shows what is going on and a
**Merge Changes** list:
- **merge editor** (click a conflicted file): Incoming on the left, Current on the right, Result below, lined up at
  every conflict. Tick ☐ Take Incoming and/or ☐ Take Current per conflict (both = both, in the order you tick),
  or type in the Result. Take Incoming / Take Current for all, ▲▼ to move between conflicts, then **Accept Merge**
- files deleted on one side ask Keep or Delete; binary files ask which side to take
- right-click a conflict: Take Incoming, Take Current, Mark as Resolved (after fixing it by hand)
- files with conflict markers get Accept Current / Accept Incoming / Accept Both actions above each conflict
- the banner offers Commit Merge / Continue, Skip (rebase) and Abort; the status bar shows MERGING / REBASING

**Stashes**: Stash ▾ in Git Changes (or the Git menu) - Stash All, Stash All and Keep Staged, Stash All (Include
Untracked); the text in the commit box becomes the stash message. The Stashes list shows each stash: expand it to
see its files and click one for a diff; right-click to Apply, Pop, create a branch from it, or Drop it.

## Code coverage
Test > Analyze Code Coverage for All Tests (or the ▦ button / right-click in Test Explorer for selected tests):
- runs the tests with a coverage collector: coverlet (`coverlet.collector`, included in the standard dotnet xUnit/NUnit/MSTest templates)
  when the project has it, otherwise Microsoft Code Coverage. If nothing is collected, Nova IDE offers to add
  coverlet.collector and runs again
- **Code Coverage Results** window: Module > Namespace > Class > Method with covered / not covered lines, % and
  branches; double-click to jump to the code
- the editor colors lines like Visual Studio: blue = covered, tan = partly covered (some branches not taken),
  red = not covered; hover the gutter bar for details. Test > Show Code Coverage Coloring turns it on/off
- the status bar shows the total; results are marked "out of date" when you change a covered file
- Test > Import Coverage Results... reads Cobertura XML or LCOV from other tools too, e.g. Jest / c8 / nyc
  (`lcov.info`) or Python (`coverage xml`, `coverage lcov`)

## IntelliSense
Works through language servers (the same technology VS Code uses):

| Language | Server | Setup |
|---|---|---|
| TypeScript / JavaScript | typescript-language-server | built in |
| Python | Pyright | built in |
| C# | csharp-ls | run once: `dotnet tool install --global csharp-ls` (or Tools > IntelliSense: Install C# Language Server) |
| Dart / Flutter | Dart SDK | found automatically (PATH, C:\flutter, fvm) |
| C / C++ | clangd | install LLVM |
| Go / Rust | gopls / rust-analyzer | install with go / rustup |

Features: completion (Ctrl+Space), Quick Info on hover, Parameter Info, Go to Definition (F12), Peek Definition (Alt+F12),
Go to Implementation (Ctrl+F12), Find All References (Shift+F12), Rename (Ctrl+R, Ctrl+R or F2), Quick Actions (Ctrl+.),
Format Document (Ctrl+K, Ctrl+D), Go to All (Ctrl+T), Go to Member (Alt+\\), live errors in the editor and the Error List.

The status bar shows the language server for the current file; click it for details. For C#, open the folder that
contains your .sln or .csproj. Custom server paths go in settings.json:
`"lspServers": { "csharp": { "command": "C:\\tools\\csharp-ls.exe", "args": [] } }`

## Debugging
Press **F5** to debug, **F9** to set a breakpoint (or click left of the line numbers).

| Language | Debugger | Setup |
|---|---|---|
| C# / .NET | netcoredbg | downloaded automatically the first time (about 10 MB) |
| Node.js | js-debug (the one VS Code uses) | downloaded automatically the first time (about 3 MB) |
| Python | debugpy | installed with pip the first time (asks first) |

What F5 debugs: the startup .NET project (built first), otherwise the open Python or JavaScript file.
For anything else, add `.nova/launch.json` in VS Code format (`program`, `args`, `cwd`, `env`, `${workspaceFolder}`, `${file}`).

While stopped: Locals, Watch, Call Stack, Breakpoints and Immediate windows (bottom panel), hover a variable for its value,
double-click a value in Locals to change it, right-click the margin for conditional breakpoints or Run to Cursor.

## Launch profiles (launchSettings.json)
Like Visual Studio, Nova starts a .NET project with its launch profile from `Properties/launchSettings.json`:
the profile's `applicationUrl` (ASPNETCORE_URLS), `environmentVariables`, `commandLineArgs` and `workingDirectory`,
and opens the browser at `launchUrl` when `launchBrowser` is set (once the app says it is listening).
- F5 (debugger) and the Performance Profiler apply the profile themselves; Ctrl+F5 and Hot Reload pass
  `--launch-profile` to `dotnet run` / `dotnet watch`.
- The profile used is shown next to the startup project; click it (or Debug > Launch Profile...) to pick another.
  By default it's the profile named like the project, else the first one; IIS Express / Docker profiles are skipped.

While debugging .NET, an exception that only passes from an `await` into the async method's Task (and is handled
by the code awaiting it) is logged in the Output window and the program continues, as in Visual Studio.
Options > Debugging has a setting to break on those too.

## Multiple startup projects
Like Visual Studio, F5 can start several projects of a solution at once: pick a profile in the startup project box
(next to Start), or Project > Configure Startup Projects... to make one. For each project choose Start (with the
debugger), Start without debugging, or None, its launch profile (Debug Target), and the order.
- Profiles are Visual Studio's multi-project launch profiles: `<Solution>.slnLaunch` (shared with the team) or
  `<Solution>.slnLaunch.user` (yours), next to the solution. Profiles made in either IDE work in both.
- F5 builds the solution once, debugs the "Start" projects (each its own debugger; breakpoints in any of them)
  and runs the others; Ctrl+F5 runs them all without the debugger. Output lines start with `[Project]`.
- A program that ends leaves the others running; Shift+F5 stops them all.

## Editing and navigation (Phase 21)
Features Visual Studio, Rider and VS Code all have, added after comparing them (see [docs/COMPARISON.md](docs/COMPARISON.md)):
- **Bookmarks**: Ctrl+K, Ctrl+K toggles one on the current line; Ctrl+K, Ctrl+N / Ctrl+P go to the next / previous
  across all files; Ctrl+K, Ctrl+L clears them; Ctrl+K, Ctrl+W opens the Bookmark window (double-click a name to rename).
  A bookmark moves with its line as you edit, and they are kept per folder.
- **Task List** (View > Task List): the `TODO`, `HACK`, `UNDONE` and `FIXME` comments of the whole folder, in any
  language. Saved files update at once. Change the tokens in Options > Text Editor.
- **Find / Replace in Files** (Ctrl+Shift+F / Ctrl+Shift+H): match case, whole word, regular expressions (`$1` in the
  replacement), file types (`*.cs; *.json`). Replace All edits open files in the editor (one Undo step, you save
  them) and writes the other files.
- **EditorConfig**: `.editorconfig` files are followed — indent style and size, tab width, line endings, trailing
  whitespace and final newline on save. The status bar shows ⚙ EditorConfig when one applies (hover for the values).
- **Markdown preview** (Ctrl+Shift+V or 👁 Preview in the status bar): beside the editor, updated as you type, code
  blocks colored, relative links open the file. HTML in the Markdown is shown as text.
- **View Call Hierarchy** (Ctrl+K, Ctrl+T or the editor's context menu): Calls To / Calls From a method, expandable,
  click to go to the call (from the language server: TypeScript/JavaScript, C#, Python, ...).
- **Inline hints** (Alt+F1 or Options > IntelliSense): parameter names and inferred types from the language server.

## Document groups, split terminal, spell checker, Endpoints Explorer (Phase 22)
- **Split editor** (Window > New Vertical Document Group, Ctrl+Alt+\\ or the editor's context menu "Split Editor
  Right"): a second group beside the editor with its own tabs. Both groups edit the same documents. Ctrl+S and
  Close work on the group you are typing in; Ctrl+Alt+PageDown switches groups; ✕ closes the group.
- **Split terminal** (◫ in the Terminal window or Ctrl+Shift+5): terminals side by side in one group; click one to
  make it the active one. A new terminal (＋) gets the whole panel again.
- **Spell checker** (on by default; Edit > Advanced > Toggle Spell Checker, Options > Text Editor): comments and prose
  strings in code, every word of Markdown / text files (not code blocks). Identifiers are split (`GetOrderTotl`
  flags "Totl"); URLs, paths, e-mail addresses and short acronyms are skipped. Ctrl+. offers corrections, Ignore
  and Add to dictionary (your words: `exclusion.dic` in Nova's user data folder; `.editorconfig`'s
  `spelling_exclusion_path` adds a word list for the code base). English (Hunspell dictionary).
- **Endpoints Explorer** (View > Endpoints Explorer): the HTTP endpoints of the folder's ASP.NET Core projects, read
  from the source — minimal APIs (`app.MapGet`, nested `MapGroup` prefixes, `MapMethods`) and controllers (`[Route]`,
  `[HttpGet("...")]`, `[controller]` / `[action]`). Double-click goes to the code; ⚡ Generate Request adds it to
  `<Project>.http` with `@<Project>_HostAddress` from launchSettings.json, ready for ▷ Send request.

## AI Chat, Containers, Database Explorer, Settings Sync (Phase 23)
- **AI Chat** (the AI Chat tab beside Solution Explorer, View > AI Chat, Ctrl+Alt+Shift+I): ask about your code with
  the selection or the active file as context; answers stream in as Markdown, code blocks have ⤵ Insert (replaces
  the selection, one Undo) and Copy. The editor's context menu (and Tools > AI) has Explain, Fix, Write Tests and
  Document. ⚙ picks the provider: **Claude** (Anthropic API, default model `claude-sonnet-5-5`), **OpenAI or any
  OpenAI-compatible API** (Azure OpenAI's /v1, LM Studio, vLLM...), or **Ollama** on your PC (no key, nothing leaves
  the machine). Bring your own API key: it is kept encrypted by the OS (or read from ANTHROPIC_API_KEY /
  OPENAI_API_KEY), never in settings.json. ■ Stop ends an answer.
- **Containers** (View > Containers): containers (state, ports, Compose project) and images through the docker CLI —
  Start, Stop, Restart, Remove, Logs (double-click), Environment / Ports / Mounts, ⌨ Terminal inside the container
  (docker exec), 🌐 open the published port, 🔨 Build Image from the folder's Dockerfile (tagged `<folder>:dev`,
  built from the solution folder like Visual Studio's .NET templates), ⬆ Compose Up / ⬇ Down. Works with Docker
  Desktop, Podman (Options > docker command) or a remote DOCKER_HOST.
- **Database Explorer** (View > Database Explorer): the folder's SQLite databases (`*.db`, `*.sqlite`, `*.sqlite3`,
  `*.db3`) or any you add with ＋ (a new path creates one) — tables and views with row counts, columns (🔑 keys,
  🔗 foreign keys), indexes; double-click a table for its first 200 rows; a query box (Ctrl+Enter) and Ctrl+Shift+E
  in a `.sql` file run SQL on the chosen database. Changes are written to the file (not if it changed meanwhile).
  SQLite through sql.js (WebAssembly): nothing to install. SQL Server / PostgreSQL are not supported yet.
- **Settings Sync** (Tools > Settings Sync): Upload puts your Options, dictionary words and extension list in a secret
  GitHub Gist (the GitHub sign-in of Git > Accounts, GITHUB_TOKEN or the GitHub CLI; the token needs the `gist`
  scope); Download on another PC applies them and installs the extensions it can. Export / Import a file does the
  same without GitHub.

## Agents, Workspace Trust, debugger values, Local History (Phase 24, ideas from Passenger)
- **Agents (MCP server)** — Tools > Agents, or Options > Agents: Nova runs an MCP server on `127.0.0.1:7811/mcp`
  (Streamable HTTP; a web page can't call it). Coding agents — Claude Code, Codex, OpenCode, Cursor — then work
  through the IDE: `get_workspace`, `get_editor_text` (with unsaved changes), `open_file`, `get_diagnostics` (the
  Error List), `build`, `run_tests`, `find_symbol`, `set_breakpoint`, `debug` (start / step / continue / stop / state
  with locals) and `screenshot`. "Write .mcp.json" adds the server to the folder for the whole team; "Copy the
  claude mcp add command" for your own Claude Code. 🤖 MCP in the status bar while it runs.
- **Workspace Trust** — a folder you haven't trusted opens in Restricted Mode: you can read and edit, but building,
  running, debugging, tests, Hot Reload, the profiler, Docker builds, .http requests and agent builds first ask
  "Do you trust the authors of this folder?". Trusting a folder trusts its subfolders (Tools > Workspace Trust).
- **Debugger**: values where you read them — while paused, the lines of the current method show the locals they use
  at the line end, and a function's return value shows at the call after stepping out (Python; C# where netcoredbg
  reports it). **Breakpoint Settings** (right-click the breakpoint, or Debug > Breakpoint Settings): hit count
  (`5`, `>= 5`, `% 5`) and a **log message** (`i = {i}`: a tracepoint, ◆, logs and continues) — handed to the
  debugger when it supports them, otherwise Nova counts and logs itself (netcoredbg). **Set Next Statement**
  (Ctrl+Shift+F10) where the debugger supports it (Python).
- **Local History** (View > Local History): every save of every file is kept for 5 days (also files Git doesn't
  track); Compare shows a version beside the file, Restore puts it back (Ctrl+Z undoes it).
- **Live preview** of HTML (in a sandboxed frame: scripts run but can't reach Nova) and SVG, next to Markdown (👁 Preview,
  Ctrl+Shift+V).
- **Vim mode** (Options > Text Editor, Edit > Advanced > Toggle Vim Mode): normal / insert / visual / command line;
  `:w`, `:q`, `:wq`.
- **Project files**: in .csproj / .props / .targets, completion of MSBuild properties and items, their values
  (TargetFramework, OutputType, Nullable...), NuGet package ids and versions, project references; hovering a property
  or `$(Property)` shows the value MSBuild evaluates (`dotnet msbuild -getProperty`).

## Partial commits, .resx, Reqnroll, flame graph, themes, decompiler, EF Core (Phase 25)
- **Stage / Unstage Selected Lines**: in a Git diff, select lines on the right and click + Stage Selected Lines (or
  − Unstage Selected Lines in a staged diff): only the changed blocks the selection touches go into (or out of) the
  next commit.
- **Signed commits** (Options > Source Control): sign every commit with an SSH key (the .pub file), a GPG key or
  X.509 — `git commit -S` with the key you choose.
- **.resx resource editor**: a grid of Name / Value / Comment over the XML (same document: Ctrl+S, Ctrl+Z), with a
  column for each culture file next to it (Strings.de.resx...) showing what is missing; ＋ Add Resource, ✕ remove,
  filter, View Code / ▦ Resource Designer.
- **Reqnroll / SpecFlow**: `.feature` files get Gherkin colors; steps are matched to `[Given]` / `[When]` / `[Then]` /
  `[StepDefinition]` bindings (Cucumber expressions `{int}` `{string}` `{word}` `{float}`, optional text `(s)`,
  alternatives `a/b`, or regular expressions); unmatched steps are underlined; F12 goes to the binding; step texts
  are completed.
- **Flame Graph** in the Performance Profiler's CPU report: width = time, click to zoom, double-click to open the code.
- **Color themes** (Tools > Color Themes): High Contrast Dark / Light, and VS Code color themes from Open VSX —
  search, Install (the .vsix is read by Nova: its token colors color the editor, its workbench colors color Nova's
  windows), Apply, Remove.
- **Decompile Assembly** (Tools): pick a .dll, then a type: ILSpy's `ilspycmd` turns it into read-only C#. Nova offers
  to install the tool (`dotnet tool install -g ilspycmd`).
- **EF Core Migrations** window (View): the migrations of the project that uses Entity Framework Core — applied /
  pending, ＋ Add Migration, Remove Last, ⬆ Update Database, Update to here (roll back), SQL Script (idempotent) —
  through `dotnet ef` (Nova offers to install dotnet-ef).

## AI agent mode, inline completions, Publish (Phase 26)

- **Agent mode** (AI ▸ Agent, or tick 🤖 Agent in the AI Chat box): give a task ("Square returns the wrong value: fix
  it") and the model works through tools — `list_files`, `read_file`, `search`, `edit_file`, `build`, `run_tests`,
  `get_diagnostics` — step by step, each step shown as a collapsible entry. Edits go into the editor unsaved (one
  Undo takes each back); the result lists the changed files with **Save All**. ■ Stop ends it. Works with Claude and
  OpenAI-compatible servers (tool calling), up to 25 steps.
- **Inline completions** (✨ AI in the status bar, or `aiInlineCompletions`): the model's suggestion appears as grey
  text while you type; Tab accepts, Alt+\ asks now. `aiInlineModel` can name a smaller, faster model.
- **Publish** (Build ▸ Publish..., or the project's context menu): Visual Studio-style folder profiles saved as
  `Properties/PublishProfiles/<Name>.pubxml` — configuration, framework, target runtime, framework-dependent or
  self-contained, single file, ReadyToRun, trimming, delete existing files — then `dotnet publish -p:PublishProfile=…`.

## SQL Server Agent and the XEvent Profiler — like SSMS (Phase 59)

For a SQL Server connection, the Database Explorer's **🗄 menu** (and Tools ▸ Database Tools) has:

- **SQL Server Agent (Jobs)**: whether the Agent service runs, and every job — enabled, **Running / Idle**, last
  outcome, last run, duration, next run, category — with **▶ Start**, **■ Stop**, **Enable / Disable**,
  **Script** (Script Job As CREATE to a query window) and **Delete**. Pick a job for its **History** (the job outcome
  and each step, with the messages), **Steps** (start the job at a step, open a step's T-SQL) and **Schedules**.
  A started job is followed until it ends; **Job Activity Monitor** refreshes every 3 seconds.
- **New Job**: T-SQL steps (database, on failure: quit or go on) and a schedule — once, daily, weekly on chosen days,
  every n hours / minutes, or when the Agent starts — created in one transaction, or **Script** to edit it first.
- **XEvent Profiler**: a live Extended Events session (ring_buffer target) — **Standard** (batches, RPCs, logins),
  **T-SQL** (statements), **Errors**, **Deadlocks** or **Long queries** — filtered by database, login, application
  and minimum duration. Rows show the event, time, duration, CPU, reads, writes, rows, database, login, application,
  SPID and the text; **find** in them, pick one for its full text (or the deadlock graph), **Open in Query Window**,
  **Pause / Resume**, **Clear**, **Export CSV**. The profiler leaves its own polling out; **Stop** or closing the
  window drops its session from the server.
- **Extended Events Sessions**: the server's sessions (running or not, events, targets) — **Start / Stop**, **Drop**,
  and **Watch Live Data** for sessions with a ring_buffer target (system_health…).

The jobs need rights in msdb (SQLAgentReaderRole / SQLAgentOperatorRole, or sysadmin); the profiler needs
ALTER ANY EVENT SESSION. SQL Server Express has no Agent. *These tools are tested against a stand-in of msdb and
Extended Events (`test/mssql-standin.js`) — no SQL Server can run on the test machines — so they have not yet been
run against a real SQL Server.*

## The agents' browser — test web pages like Antigravity's browser agent (Phase 58)

Every agent of the **Agent Manager** has its **own browser** (a hidden window with its own session, no downloads, no
pop-ups). The new **Browser** option sets what it may open: **localhost only** (the default — the app it is building,
and the project's HTML files), **any site**, or **no browser**.

- The agent can **open** a page, **read** it (its text and a numbered list of the links, buttons and fields — with
  values, ticked boxes, `<select>` options, console errors and HTTP errors), **click**, **type** (real keystrokes;
  a `<select>` by option text; Enter to submit), **scroll** and take **screenshots**.
- **`run_command` with `background: true`** starts a dev server (`npm run dev`, `python -m http.server`…) and comes
  back once it says it is listening; servers and the browser are stopped when the agent is done, stopped or discarded.
  So "add a sign-up form and check it works" is: change the code, start the server, open the page, fill the form,
  look at what comes back, screenshot it.
- Every browser step records a **frame**: 🌐 steps have thumbnails, the **Walkthrough** has the **browser recording**
  (screenshots marked) with a player (▶ Play, ← →), and **🌐 Watch its browser** shows the window live while it works.
- While **planning**, an agent may only open, read, scroll and screenshot pages — no clicks or typing.

## Query Builder — design a SELECT visually, like SSMS / Navicat (Phase 57)

In the Database Explorer's 🛠 menu (and Tools ▸ Database Tools) ▸ **Query Builder...**:

- **Add tables** from the list on the left (double-click, or drag them onto the diagram); the same table can be added
  twice (it gets an alias). **Joins** come from the foreign keys by themselves, or drag a column onto a column of
  another table. Click a join line to choose **inner**, **all rows from one side** (LEFT / RIGHT OUTER),
  **all rows from both** (FULL OUTER) or remove it; tables with no join are CROSS JOINed.
- **Tick columns** in the table boxes (or `*`). The **criteria grid** has, per column: alias, output on / off, sort
  type and order, **Group By / SUM / AVG / MIN / MAX / COUNT / COUNT DISTINCT**, a **filter** and an **or…** filter
  (`> 100`, `LIKE 'A%'`, `IN (1,2)`, `IS NULL`, or just a value). Filters on aggregates go to **HAVING**, the others to
  **WHERE**; the non-aggregated columns are grouped once anything is aggregated.
- **DISTINCT** and **Top n** — written as `TOP (n)` for SQL Server, `LIMIT n` for SQLite / PostgreSQL / MySQL and
  `FETCH FIRST n ROWS ONLY` for Oracle; names are quoted for each engine.
- The SQL is shown live; **Run** shows the first rows below, **Open in Query Window** sends it to the SQL editor.

## Table data editor, Data Transfer, Structure Synchronization — like Navicat / DBeaver (Phase 56)

In the Database Explorer, right-click a table ▸ **Open Table (edit data)**:

- **Pages** of 100 – 1000 rows with the total count, **click a column header to sort** (again for descending),
  a **WHERE filter** box, and **Filter by this value** / **Clear Filter** on a cell's menu.
- **Edit in place**: select a cell and type (or double-click / F2), **Tab / Enter / arrows** move; **Ctrl+N** or
  **Insert** adds a row, **Ctrl+D** duplicates one, **Delete** marks the selected rows; **Set to NULL / Default**.
  Every change is highlighted until **Save** (Ctrl+S, one transaction) or **Revert**; **SQL** shows the exact
  statements first.
- **Paste from Excel** (tab-separated cells overwrite from the selected cell and add rows at the end) and **copy**
  rows back for Excel; **Copy Row as INSERT**.
- A **value panel** for long text and JSON (format, set NULL), and a **form view** (one record at a time).
- **Foreign keys**: editing a key column lists the referenced values with their names; **Open Referenced Row** and
  **Rows in … referencing this** open the related rows, **←** goes back.
- **Export** the filtered rows (every page) as CSV, TSV, JSON, SQL INSERTs, Markdown, HTML or XML.

The 🛠 menu (and Tools ▸ Database Tools) adds:

- **Data Transfer**: copy chosen tables — structure and / or rows, parents first — from the open database to
  another one or a new SQLite file, with types translated between SQLite, PostgreSQL, MySQL / MariaDB, SQL Server and
  Oracle (identity columns kept, PostgreSQL sequences moved past the copied ids).
- **Structure Synchronization**: compare the open database with another and get the script that makes the other one
  like it (create tables, add / change / drop columns, drop tables — each one ticked or not), then run it.

## Dev Containers (Phase 55)

A folder with **`.devcontainer/devcontainer.json`** (or `.devcontainer.json`, or `.devcontainer/<name>/devcontainer.json`)
shows a **Reopen in Container** bar; the status bar's **⧉** (and Tools ▸ Dev Containers) has the rest:

- **Reopen in Container** builds or pulls what the file names — an `image`, a `build.dockerfile` (with `args`, `target`)
  or a `dockerComposeFile` service — and starts it with your folder at `/workspaces/<name>`, `containerEnv`, `mounts`,
  `runArgs` and the **`forwardPorts`** published on localhost. `initializeCommand` runs on your machine;
  `onCreateCommand`, `updateContentCommand`, `postCreateCommand` (first time), `postStartCommand` and
  `postAttachCommand` run in the container.
- While connected (**⧉ Dev Container: name**), **Build / Rebuild / Clean / Run / Deploy run inside the container**
  (as `remoteUser`, with `remoteEnv`); the Output shows your folder's paths, so errors land in the **Error List**;
  **new terminals open in the container**; **F5 debugs .NET in the container** (Nova copies a Linux netcoredbg in; your
  breakpoints and the stack use your files).
- **Rebuild Container** (and **Without Cache**), **Reopen Folder Locally** (stops it, unless `shutdownAction` is
  `none`), **New Terminal in Container**. Reopening the folder later reconnects to its running container.
- Containers carry the same labels as VS Code's (`devcontainer.local_folder`, `devcontainer.config_file`), so Nova and
  VS Code / Visual Studio share them. **Features** are installed when the Dev Containers CLI is installed
  (`npm install -g @devcontainers/cli`); without it Nova says so and starts the container without them.
- **Add Dev Container Configuration Files...**: .NET, Node.js, Python, C++, Java, Go, Rust or PHP (Microsoft's
  devcontainers images).

Needs Docker Desktop (or Docker Engine). Test Explorer and language servers still run on your machine.

## Class View, Deploy, WSL launch profiles, Connected Services (Phase 54)

Gaps closed with Visual Studio:

- **Class View** (View ▸ Class View, Ctrl+Shift+C): every C# project's namespaces and types — classes, structs,
  interfaces, enums, records, delegates, nested types, partial classes as one type — with **Base Types**; select a type
  for its members below (constructors, methods, properties, indexers, events, fields, constants, operators), grouped
  by kind, alphabetical or by access. **Search** finds types and members; double-click goes to the declaration. It
  follows your edits when you save.
- **Deploy** column in Build ▸ Configuration Manager (saved in the .sln as `Deploy.0`, like Visual Studio): **Build
  Solution** then publishes the ticked projects (`dotnet publish`, with the project's publish profile when it has one).
  **Build ▸ Deploy Solution**, and **Deploy** on a project's context menu.
- **WSL launch profiles** (`"commandName": "WSL2"` in launchSettings.json, as Visual Studio writes them; Debug ▸ **Add
  WSL Launch Profile**; the profile editor lists your distributions): **F5** builds on Windows and **debugs inside WSL**
  (a Linux netcoredbg, downloaded once, started through `wsl -d <distro>`; breakpoints, stepping, variables as usual);
  **Ctrl+F5** runs `dotnet <your dll>` in the distribution, with the profile's environment variables, arguments and
  browser. Nova tells you how to install .NET in the distribution when it is missing.
- **Connected Services** (a project's context menu, or Project ▸ Connected Services...): SQL Server, PostgreSQL,
  MySQL / MariaDB, SQLite, MongoDB, Redis, Azure Storage (Azurite), RabbitMQ — adds the NuGet package, keeps the
  connection string in **user secrets** (secrets.json, out of source control) or appsettings.json, records it in
  `Properties/serviceDependencies.json` like Visual Studio, **Test Connection**, and can start a **local Docker
  container** for it. The list shows each dependency (passwords hidden) with Test and Remove.

## Android Studio tool windows: Gradle, Lint, Translations Editor, layout preview, Device Explorer, Database Inspector (Phase 53)

Tools ▸ Android, for a Gradle Android project:

- **Gradle** (a tab beside Solution Explorer): every task of every module, by group (android, build, help,
  verification...), from `gradlew tasks --all` (cached; ⟳ reloads). Double-click runs a task in the Output window;
  **Recent Tasks**, **Search tasks**, and **Execute Gradle Task** (type `:app:dependencies`, Enter).
- **Inspect Code** (quick Lint checks, no build): HardcodedText, ContentDescription, MissingTranslation,
  ExtraTranslation, UnusedResources, SetTextI18n — into the Error List. **Run Lint** runs `gradlew :app:lint<Variant>`
  and reads its XML report into the Error List (the HTML report's path is in the Output window).
- **Translations Editor**: every `strings.xml` (values, values-fr, values-pt-rBR, values-b+sr+Latn) side by side —
  missing translations marked, type a translation and it is written (with Android's escaping: `\'`, `\n`, `&amp;`),
  **Add Key**, **Add Locale**, **Untranslatable** (`translatable="false"`), **Show only keys needing translations**,
  **Remove Key** (from every locale). An open strings.xml tab follows.
- **Layout preview**: opening `res/layout/*.xml` shows a **Design** pane beside the editor, redrawn as you type —
  LinearLayout, FrameLayout, ConstraintLayout / RelativeLayout (parent constraints, a column for sibling ones),
  ScrollView, CardView, TextInputLayout and the common views and Material components; `@string`, `@color` (values-night
  in dark), `@dimen`, `?attr/colorPrimary`, `tools:text`, `tools:visibility`, `<include>`, `tools:listitem` /
  `tools:itemCount`. **Click a view to select its tag**; the cursor in a tag highlights its view. A broken tag shows
  the problem and keeps the last render. Light / dark, Pixel 8 / small phone / foldable / tablet, zoom. (Nova draws
  the preview itself; it is close, not Android's own renderer.)
- **Device Explorer**: the device's files — open (a copy in the editor), **Save As** (adb pull), **Upload** (adb push),
  **New Folder**, **Delete**; **App data** opens `/data/data/<your app>` through `run-as` (debuggable builds).
- **App Inspection ▸ Database Inspector**: your app's SQLite databases on the device — **Open** copies one (its
  write-ahead log merged in) into the Database Explorer, where you query and edit it; **Push to device** writes it
  back (stop the app first).

## Agent Manager: parallel AI agents in git worktrees, like Antigravity (Phase 52)

Tools ▸ AI ▸ **Agent Manager** (Ctrl+Alt+M) — hand tasks to AI agents (any AI provider, local models included) and
review their work:

- **Each agent works in its own git worktree on its own branch** (`nova/agent-<n>-<task>`), so several agents work
  **at the same time** without touching your files or each other. Your uncommitted changes go along as their
  starting point (or not — "my changes").
- **Plan first** (default): the agent explores the code with read-only tools and writes an **implementation plan**;
  you **Approve** (with comments) or ask it to **Revise**. Or **Start right away**.
- It reads, searches and edits files and runs commands (build, tests) — **Ask before commands** (✋ Allow / Deny),
  **Allow commands**, or **No commands**.
- When it is done: a **walkthrough** (what changed, how it was verified), its **Steps**, and the **Changes** (click a
  file for a diff against where it started). Its work is committed on its branch.
- **Follow-ups** continue on the same branch. Then **Apply to my working tree** (the changes arrive uncommitted for
  you to review in Git Changes), **Merge branch**, **Open its folder** in a new window, or **Discard** (worktree and
  branch deleted). The status bar shows "🤖 2 working · 1 to review".

## Notebooks, Jest / Vitest / pytest in Test Explorer, Timeline, Emmet (Phase 51)

Gaps closed with VS Code:

- **Jupyter notebooks (.ipynb)** — File ▸ New ▸ Jupyter Notebook, or open any .ipynb: code and Markdown cells, **▶** run
  a cell, **Shift+Enter** run and go to the next (a new cell at the end), **Ctrl+Enter** run, **Alt+Enter** run and
  insert; **Run All**, **Interrupt**, **Restart**, **Clear Outputs**, move / delete / change cell type. Outputs: printed
  text, the value of the last line, errors with their traceback, HTML results (pandas tables), images and matplotlib
  figures. Nova runs its own small Python kernel (the folder's `.venv` when there is one) — no Jupyter install
  needed; `!command` lines run in the shell. Ctrl+S saves a standard nbformat 4.5 file with the outputs, so it opens
  the same in Jupyter, VS Code or GitHub; **View JSON** shows the file.
- **Test Explorer for JavaScript / TypeScript and Python** — **Jest** and **Vitest** (found in package.json; tests read
  from `*.test.*` / `*.spec.*` files with their `describe` nesting) and **pytest** (`pytest --collect-only`; with
  classes and parameters) appear next to .NET test projects: run all, a file, a group or one test; pass / fail /
  skip, duration, the failure message and stack, the source line. Saving a test file finds new tests.
- **Timeline** (bottom panel, View ▸ Timeline) — the active file's Git commits (following renames) and its Local
  History saves on one list; click to compare that version with the file, **Restore** it.
- **Emmet** in HTML, PHP, Razor, XML, CSS, SCSS and Less: type `ul>li.item*3` and press Tab (setting `emmet`).

## SQL Server Management Studio tools for every SQL database (Phase 50)

In the Database Explorer (🛠 ▾ menu, a table's context menu, or Tools ▸ Database Tools), for PostgreSQL, SQL Server,
MySQL / MariaDB, Oracle and SQLite:

- **Table Designer** — New Table, or **Design** on a table: a grid of column name, data type (the dialect's types
  offered), allow nulls, primary key, identity and default, with the **change script** shown live. Save runs it: a
  `CREATE TABLE`, or the `ALTER TABLE` statements for renamed / added / deleted columns, type / null / default changes
  and a moved primary key (PostgreSQL in one transaction; SQLite rebuilds the table, keeping the rows, when it can't
  `ALTER` — as SSMS does). "Open Script in Query Window" instead of saving.
- **Database Diagram** — every table with its columns (🔑 / 🔗) and a line per foreign key; drag tables (the layout
  is remembered per connection), double-click to design one, **Export SVG**.
- **Import Flat File** — CSV / TSV (delimiter found, quotes and line breaks inside quotes handled): into a **new
  table** with the column types guessed from the data (integer, bigint, decimal, boolean, date, timestamp, text), or
  an **existing table** with the columns matched by name; preview; empty values as NULL or not; one transaction.
- **Generate Scripts** — the chosen tables' `CREATE` (with optional `DROP`) and / or their data as `INSERT`s, in
  foreign-key order, PostgreSQL sequences created and moved past the ids — a script that rebuilds the database
  elsewhere.
- **Results to Text** — the result as a fixed-width table with "(n rows affected)".
- **Template Browser** — create table / index / view / foreign key, upsert, paging, recursive CTE, window functions,
  duplicates, table sizes, stored procedure — written for the connection's dialect.

## More IntelliSense, SQL IntelliSense, AI for Git (Phase 49)

**IntelliSense for more languages** — completion, hovers, Go to Definition, references, rename and diagnostics through
their language servers, found on PATH and in npm / gem folders. When one is missing, the status bar says so; click it
to install (npm / gem) or to see how:

| Language | Server | Install |
| --- | --- | --- |
| PHP | Intelephense | `npm install -g intelephense` (one click) |
| Shell scripts (.sh, .bash, .zsh) | bash-language-server | `npm install -g bash-language-server` (one click) |
| YAML | yaml-language-server (schemas from schemastore.org: Compose, GitHub Actions, Kubernetes…) | `npm install -g yaml-language-server` (one click) |
| Dockerfile | dockerfile-language-server | `npm install -g dockerfile-language-server-nodejs` (one click) |
| Ruby | ruby-lsp | `gem install ruby-lsp` (one click) |
| Java | Eclipse JDT LS (`jdtls`) | winget / scoop / brew, or the zip from download.eclipse.org/jdtls |
| Kotlin | kotlin-language-server | brew, or the zip from its GitHub releases |
| Lua | lua-language-server | winget / scoop / brew |

(C#, TypeScript / JavaScript, Python, C / C++, Go, Rust and Dart were already supported.)

**SQL IntelliSense** in .sql files and 📝 New Query windows, from the connected database: tables and views after
`FROM` / `JOIN` / `INTO` / `UPDATE`, the columns of a table after `alias.` (aliases resolved), the columns of the
statement's tables first, the dialect's functions and keywords; hover a table for its columns (types, 🔑 primary key,
foreign keys) or a column for its type; a table the database doesn't have is underlined (CTE names are fine).

**AI for Git** (with any AI provider, local models included): **✨** next to Commit writes the commit message from the
staged changes (else all changes) in the style of the repository's recent subjects; **🔍 Review** asks the AI to review
the changes — its findings go to the Error List (code "AI review") with file and line.

## Local AI, coding agents (Claude Code, Codex, Gemini CLI, Antigravity...) and PostgreSQL tools (Phase 48)

**AI Chat with local or cloud models** (AI Chat ▸ ⚙): **Ollama, LM Studio, llama.cpp, Jan, vLLM** or any
OpenAI-compatible server on your computer or network — no key, the code never leaves the machine — and **Anthropic,
OpenAI, Google Gemini, OpenRouter, Mistral (Codestral), DeepSeek, Groq, xAI** with your key (kept encrypted by the OS).
🔍 **Detect local AI** finds the servers that are running; the Model box lists the server's models (with sizes);
**⤓ ollama pull** downloads a model with progress. Chat, the agent, Explain / Fix / Tests and inline completions all use it.

**AI Coding Agents** (Tools ▸ AI ▸ Coding Agents):

| Agent | | Local model | Connect to Nova (MCP) writes |
| --- | --- | --- | --- |
| **Claude Code** | Anthropic | | `.mcp.json` |
| **Codex CLI** | OpenAI | `codex --oss` (Ollama) | `~/.codex/config.toml` |
| **Gemini CLI** | Google | | `.gemini/settings.json` |
| Qwen Code | Alibaba | any OpenAI-compatible local server | `.qwen/settings.json` |
| GitHub Copilot CLI | GitHub | | `~/.copilot/mcp-config.json` |
| OpenCode | SST | | `opencode.json` |
| Aider | | an Ollama model | |
| Cursor CLI, Amp, Goose | | | `.cursor/mcp.json` (Cursor) |

- **▶ Start** runs the agent in a terminal tab in the project folder (commands installed by npm, pip or bun are found
  even when the desktop's PATH misses them); **⤓ Install** runs the install command when it is missing.
- **🔌 Connect to Nova** turns on Nova's MCP server and adds it to the agent's configuration: the agent can then build,
  run tests, read the Error List and unsaved editors, set breakpoints and debug through the IDE.
- **Send File / Selection to AI Agent** types `@src/app.js (lines 10-20)` into the agent's terminal.
- **Open this folder in** **Google Antigravity**, Cursor, VS Code, Windsurf, Kiro or Zed.

**PostgreSQL** (Database Explorer, on a PostgreSQL connection):

- **📊 Explain** (Ctrl+L) and **⏱ Analyze** (Ctrl+M, `EXPLAIN ANALYZE` inside a transaction that is rolled back, so an
  UPDATE / DELETE changes nothing): the plan as a tree with cost, planned → actual rows, time and each step's share,
  the costliest step and big sequential scans marked, hints (missing index, stale statistics) and the text plan.
- **🐘 ▸ Activity Monitor**: sessions (user, application, state, waits, duration, who blocks whom), lock waits;
  **Cancel** the query or **Kill** the session.
- **🐘 ▸ Dashboard**: server, size, connections, cache hit ratio; databases (open, New Database), schemas, tables by size
  (live / dead rows, scans, last analyze) with **VACUUM / ANALYZE**, extensions (**Install / Remove**), roles,
  sequences, key settings; ANALYZE / VACUUM / REINDEX the database.
- **🐘 ▸ Back Up / Restore** with `pg_dump` / `pg_restore` / `psql` (custom, plain SQL, tar or directory; schema or data
  only; selected tables; no owner; restore into a new database). The password goes through the environment.

## Android, like Android Studio (Phase 47)

Nova opens **Gradle Android projects** (Kotlin, Java, Jetpack Compose) — `settings.gradle(.kts)` with a module that applies
`com.android.application` — and works the way Android Studio does:

- **Toolbar**: the run configuration (the app module), the **Build Variant** (debug, release, your build types and
  flavors) and the **target device** — running emulators and USB / Wi-Fi phones from `adb`, and your virtual devices
  (pick one to start it).
- **Build** (Ctrl+Shift+B) runs `gradlew :app:assemble<Variant>`, Rebuild `clean` + assemble; Kotlin, javac and AAPT
  errors go to the Error List. The JDK comes from `JAVA_HOME` or Android Studio's own (`jbr`).
- **Run** (Ctrl+F5) builds, `adb install`s the APK on the device and starts the launcher activity, then opens **Logcat**.
- **Debug** (F5) starts the app waiting for a debugger (`am start -D`), forwards its JDWP port (`adb forward tcp:N
  jdwp:PID`) and attaches Nova's jdb adapter: breakpoints in Java and Kotlin sources, call stack, locals, evaluate.
  Stop detaches and stops the app.
- **Logcat** (Tools ▸ Android ▸ Logcat): live `adb logcat`, **package:mine** (only your app's process), level filter,
  search (`tag:Name`, `-exclude`, `/regex/`), colours per level; double-click a stack-trace line to open the source.
- **Device Manager**: running devices, virtual devices (Start, Cold Boot, Wipe Data, stop), **Create Device**
  (`avdmanager` with an installed system image), **Wi-Fi** pairing / connect (Wireless debugging).
- **SDK Manager**: where the SDK is (settings `androidSdk`, `ANDROID_HOME`, `local.properties`, Android Studio's default
  folder), what is installed (platforms, build-tools, emulator, system images), and `sdkmanager --install`.
- **APK Analyzer**: package, version, SDK levels, permissions, DEX classes / method references, native ABIs, and the
  raw / download size of every part.
- **Generate Signed Bundle / APK**: a new keystore (keytool) or an existing one; `bundle<Variant>` / `assemble<Variant>`
  with `-Pandroid.injected.signing.*` (the passwords are not shown in the Output window).
- **File ▸ New ▸ Android Project**: Empty Activity (Jetpack Compose), Empty Views Activity (Kotlin or Java), with the
  package name and minimum SDK; the Gradle wrapper is added when Gradle is installed.

Needed on the computer: the Android SDK (install **Android Studio** once, or the command-line tools) and a JDK 17+.
Not in Nova: the drag-and-drop layout editor and Compose preview (Nova has an XML layout preview, Phase 53), the profilers and the emulator itself (Nova starts Google's).

## Database Explorer like SQL Server Management Studio: SQL and NoSQL, Oracle (Phase 46)

View ▸ Database Explorer (＋) connects to **SQL Server, PostgreSQL, MySQL / MariaDB, Oracle, SQLite, MongoDB and Redis**
(passwords encrypted with the OS key store; connection strings from appsettings.json or pasted — ADO.NET, Npgsql,
ODP.NET, MySQL Connector, `mongodb://`, `redis://` — fill the dialog):

- **Object Explorer**: the server's **Databases** (click one to switch, the password goes along), **Tables** and **Views**
  (columns, keys, foreign keys, indexes, row counts), **Programmability** — Stored Procedures, Functions, Triggers,
  and for Oracle Packages and Sequences — with Script as CREATE / ALTER and Execute; MongoDB **Collections** with
  their fields (sampled) and indexes; Redis **Keys** with type, size and time to live.
- **Script as** CREATE, SELECT, INSERT, UPDATE, DELETE; Select Top 200 Rows (`TOP`, `LIMIT`, `FETCH FIRST`,
  `find().limit(200)`, `HGETALL`…) with **editable rows** for every SQL engine and MongoDB (by primary key / `_id`).
- **Queries**: several statements give **Results 1…n and Messages** tabs (rows affected, timings, Oracle
  `DBMS_OUTPUT` and compile errors); results **⤓ CSV / JSON** or ⧉ Copy with headers (pastes into Excel).
  Oracle runs SQL\*Plus-style scripts (`;` ends a statement, `/` a PL/SQL block); MongoDB takes **mongosh syntax**
  (`db.orders.find({ total: { $gt: 10 } }).sort({ total: -1 })`, `aggregate`, `insertOne`, `updateMany`,
  `createIndex`, `show collections`, `use db`…); Redis takes **redis-cli commands**, one per line.
- **📝 New Query**: a query window (`.nova/queries/SQLQuery1.sql`, `.mongodb.js`, `.redis`) tied to its connection —
  Ctrl+Shift+E runs it (or the selection) there, whichever connection the explorer shows.
- Drivers: tedious, node-postgres, mysql2, **node-oracledb in Thin mode (no Oracle Client to install)**, the MongoDB
  driver (also Cosmos DB for MongoDB, DocumentDB, FerretDB), ioredis (also Valkey, Azure Cache for Redis).

## Debugging in every language; Go, Rust and Ruby projects (Phase 45)

F5 now debugs every language Nova builds — breakpoints (also conditional), call stack, locals, watch / evaluate,
step in / over / out, continue:

| Language | Debugger | Notes |
| --- | --- | --- |
| C, C++, assembly, **Rust**, **Go** | GDB 14+ (`gdb -i dap`) | Rust: Rust's GDB pretty printers (String, Vec…) load from the toolchain; Go: Delve (`dlv dap`) when installed, else GDB (built with `-gcflags all=-N -l`) |
| **Java** (plain, Maven, Gradle) | Nova's adapter on **jdb** (in every JDK) | the program runs in its own JVM with JDWP; objects and arrays expand; Maven dependencies on the class path |
| **PHP** (scripts and web sites) | Nova's adapter for **Xdebug** (DBGp) | a site runs in `php -S` with Xdebug on for every request; `$_GET`, superglobals, nested arrays / objects |
| **Ruby** | **rdbg** (the debug gem, Ruby 3.1+) | |
| Python, C#/.NET, Node.js | debugpy, netcoredbg, js-debug | as before |

New project types: **Go** (`go.mod` or `.go` files: `go build` into `build/<cfg>`), **Rust** (`Cargo.toml`: `cargo build` /
`cargo run` / `--release`; single `.rs` files: `rustc`), **Ruby** (`ruby` to run, `ruby -wc` to check); their compiler
errors go to the Error List, and New Project in Another Language has Go, Rust and Ruby templates. Check Language Tools
also lists jdb, Xdebug, Delve, cargo, ruby and rdbg, with install commands for the missing ones.

## C, C++, Java, PHP, Python and assembly projects (Phase 44)

Open a folder (or make one with **File ▸ New ▸ Project in Another Language...**) and Build (Ctrl+Shift+B),
Rebuild, Clean, Run (Ctrl+F5) and Debug (F5) work with the language's own tools:

| Project | Detected by | Build | Run (Ctrl+F5) | Debug (F5) |
| --- | --- | --- | --- | --- |
| C / C++ (no build system) | `.c` / `.cpp` files | `gcc` / `g++ -std=c++20`, all sources → `build/<Debug\|Release>/<name>` | builds, then runs it | GDB 14+ (`gdb -i dap`) |
| C / C++ (CMake) | `CMakeLists.txt` | `cmake -S . -B build/<cfg>` + `cmake --build` (Ninja on Windows when installed) | the `add_executable` target | GDB |
| C / C++ (Make) | `Makefile` | `make` (`make clean`) | `make run` | `.nova/launch.json` |
| Java | `.java` files | `javac -d build/classes @sources` | `java -cp build/classes <main class>` | runs without debugging |
| Java (Maven / Gradle) | `pom.xml`, `build.gradle` | `mvn compile`, `gradle classes` | `java -cp target/classes …` / `exec:java` / `gradle run` | runs without debugging |
| PHP | `.php`, `composer.json` | `php -l` on every file | `php file.php`; a site (`index.php`, `public/`) runs in `php -S localhost:8000` and opens the browser | runs without debugging |
| Python | `.py` | `python -m compileall` | `python main.py` / the open file | debugpy |
| Assembly | `.asm` / `.nasm` (NASM), `.s` (GAS), MASM (`ml64`) | `nasm -f elf64`/`win64` + `gcc` (with `main`) or `ld` (with `_start`) | builds, then runs it | GDB (registers: `$rsp`, …) |

Errors from GCC, javac, NASM, PHP and Python go to the Error List. **Tools ▸ Check Language Tools** lists the
compilers found and how to install the missing ones (for example `winget install BrechtSanders.WinLibs.POSIX.UCRT`
for GCC + GDB on Windows). Settings: `cCompiler`, `cppCompiler`, `cppStandard`, `cFlags`, `cppFlags`,
`cmakeGenerator`, `phpPort`, `pythonPath`, `debuggers.gdb`. Assembly and CMake files get syntax colouring.

## Shared projects, Code Cleanup (Phase 43)

- **Shared projects** (`.shproj` + `.projitems`, Visual Studio's "Shared Project"): Solution ▸ *Add New Shared
  Project...* creates one next to the solution and adds it to the `.sln` with Visual Studio's project type. Solution
  Explorer lists only the items of its `.projitems` (Show All Files shows the others greyed; Include / Exclude From
  Project edit the `.projitems`); Add Class, New File, Rename and Delete keep the `.projitems` in step. Projects use it
  with *Add Shared Project Reference...* (an `<Import ... Label="Shared" />`), listed under Dependencies ▸ Shared
  Projects. A shared project is not built itself (no Build / NuGet / Configuration Manager rows) — its files compile
  into each project that references it.
- **Code Cleanup**: *Run Code Cleanup* on the document (**Ctrl+K, Ctrl+E**, editor menu), a project (Analyze and Code
  Cleanup ▸ Run Code Cleanup (Profile 1 / 2)) or the solution (Build menu). *Configure Code Cleanup* chooses the fixers
  of two profiles: remove unnecessary usings, sort usings, file header, namespace style, `var` preferences,
  accessibility modifiers, braces, expression bodies, readonly fields, unnecessary casts, "fix all warnings and errors
  set in EditorConfig", format document. Fixes come from `dotnet format` with the preferences in `.editorconfig`;
  the chosen rules apply whatever their severity; the editor shows the result as one undoable edit.

## New Solution Explorer View, Code Analysis (Phase 42)

- **New Solution Explorer View** (project or folder right-click menu, View menu): another Solution Explorer window
  rooted at that project or folder, as in Visual Studio. Views float over the editor, move by their title bar, resize
  from the corner and close with ✕; their rows work like the main tree's (open files, context menus) and follow
  changes to the solution. Several can be open; the main tree is not affected (unlike Scope to This).
- **Properties ▸ Code Analysis**: run on build / on live analysis, enable .NET analyzers, analysis level, analysis
  mode (Default, None, Minimum, Recommended, All), enforce code style on build, treat code analysis warnings as errors;
  *Configure rules* opens the nearest `.editorconfig` (or creates one next to the solution with `root = true`) for
  rule severities such as `dotnet_diagnostic.CA1822.severity = warning`.
- **Run Code Analysis**: Build ▸ Run Code Analysis on Solution (Alt+F11), and per project (Analyze and Code Cleanup ▸
  Run Code Analysis, or the button on the Code Analysis page): a rebuild with the analyzers on — also when the project
  turns them off during build — whose CA / IDE warnings go to the Error List, with a summary of the rules found.

## Properties per configuration, Signing, Resources, Executable launch profiles (Phase 41)

- **Build page per configuration**: project Properties ▸ Build has a *Configuration* box (All configurations,
  Debug | Any CPU, Release | Any CPU and the project's other configurations). A value set for one configuration goes
  into a `PropertyGroup` with Visual Studio's condition (`'$(Configuration)|$(Platform)'=='Debug|AnyCPU'`); empty
  fields fall back to "All configurations", which lists the configurations that set their own value. New fields: platform
  target, debug symbols, arithmetic overflow check, deterministic, output path.
- **Signing**: sign the assembly with a strong name key — *New...* creates a key file (`.snk`, RSA 1024-bit) in the
  project folder, *Browse...* picks one; delay sign, public sign.
- **Resources**: *Create assembly resources* adds `Properties/Resources.resx` (opened in the .resx editor) with a
  strongly typed `Properties.Resources` class generated by MSBuild at build time (no Designer file to keep in sync);
  assembly neutral language, satellite resource languages.
- **Executable launch profiles** (Launch: Executable in the launch profiles UI): F5 and Ctrl+F5 build the project, then
  start that program — e.g. `dotnet` with `$(TargetPath)`, or a host that loads your library — with the profile's
  arguments, working directory and environment (`$(ProjectDir)`, `$(TargetDir)`, `$(TargetPath)`, `$(TargetFileName)`
  and `%VAR%` are expanded). F5 debugs it with the .NET debugger, so breakpoints in the project's code are hit when the
  program is a .NET host. Also in multiple startup projects.

## Launch profiles UI, multi-select, Scope to This (Phase 40)

- **Launch profiles UI** (Debug ▸ Launch Profiles (Debug Properties)..., project Properties ▸ Debug, or *Manage Launch
  Profiles...* in the launch profile box): the profiles of `Properties/launchSettings.json` — new, duplicate, rename
  (double-click), delete — with command line arguments, working directory, environment variables, app URL, launch
  browser + URL and Hot Reload; *Use for F5 / Ctrl+F5* picks the profile. Other keys of the file are kept (its comments
  are not, as in Visual Studio).
- **Multi-select** in Solution Explorer: Ctrl+click and Shift+click projects or files, then right-click: Build / Rebuild
  / Clean Selection (one build of the selected projects), Unload / Reload Projects, Remove from Solution, Exclude From /
  Include In Project, Delete, Open, Copy Full Paths. Escape clears the selection.
- **Scope to This** on a project or folder: the tree shows only it, with ◀ Back, ▶ Forward and ⌂ Home.

## Configuration Manager and Project Dependencies (Phase 39)

- **Configuration Manager** (Build ▸ Configuration Manager..., or the last entry of the Debug / Release box): for the
  active solution configuration and platform, choose per project the configuration and platform it builds with and
  whether it builds at all; add solution configurations (copying another one's settings, optionally creating project
  configurations) and platforms (x64, ARM64, ...), rename and remove them. Saved in the .sln or .slnx the way Visual
  Studio writes it.
- **The platform box** next to Debug / Release: Build Solution builds the chosen configuration *and* platform; F5
  builds the startup project with the configuration / platform it maps to. Both are remembered per solution.
- **Project Dependencies** (Project ▸ Project Dependencies..., or right-click): build-order dependencies between projects
  that don't reference each other (project references are shown, fixed); circular dependencies are refused, and
  Project Build Order follows them.

## Solution Explorer like Visual Studio's (Phase 38)

- **Unload / Reload Project** (right-click a project): an unloaded project shows as *Name (unloaded)*, is not built,
  started or tested, and stays unloaded next time. Also *Unload All Projects Except This*, *Load All Projects*,
  *Load Direct Dependencies* / *Load Entire Dependency Tree*, *Reload Project with Dependencies*.
- **Solution filters (.slnf)**: open a `.slnf` (File ▸ Open Project/Solution, or Open with Nova IDE) to load only its
  projects; *Save As Solution Filter...* writes the loaded projects to one. Build Solution with unloaded projects builds a
  filter of the loaded ones.
- **Exclude From Project / Include In Project** on files and folders (writes `<Compile Remove="..." />` like Visual
  Studio), and **Show All Files** (▤) to see bin, obj and excluded items.
- **Properties** (Alt+Enter): Application, Build and Package pages for the common project properties.
- **Rename** a project (its file, the solution entry and the references in other projects), **Manage User Secrets**,
  **Project Build Order**, and **Sync with Active Document** (⇆, Ctrl+[, S).

## Debugging Node.js and Python on the remote machine (Phase 37)

- **F5 on a `.js` or `.py` file in a remote folder** debugs it there: breakpoints, stepping (into other remote files —
  they open in the editor), locals, Watch and the Immediate window, the call stack and the program's output, as for
  local programs. The program runs as your user on that machine.
- **Node.js:** needs Node.js 18 or later there. The first time, Nova copies its Node.js debugger (js-debug, about
  1 MB compressed) to `~/.nova-ide/js-debug-<version>` on that machine; DAP goes through the SSH connection.
- **Python:** uses the folder's `.venv` / `venv` (else `python3` on the PATH, or `"python"` in `.nova/launch.json`).
  If debugpy isn't installed for that Python, Nova offers to install it there with pip (into the venv, or `--user`).
- **Stop (Shift+F5)** ends the program and the debugger there. Diagnostic Tools shows the remote program's memory.
- `.nova/launch.json` configurations of type `node` / `python` with remote paths work the same way.

## IntelliSense in remote folders (Phase 36)

- **The language servers run on the remote machine**, next to the code, so completion, hover, signature help,
  diagnostics (squiggles and the Error List), Go to Definition, Find All References and Rename work in SSH folders as
  they do locally — across files, with the remote project's `tsconfig.json` / Python environment.
- **TypeScript/JavaScript and Python** need nothing installed there except Node.js 18 or later: the first time, Nova
  copies its bundled servers (typescript-language-server + TypeScript, Pyright) to `~/.nova-ide/lsp/<versions>` on
  that machine (a few MB compressed; Output says *Copying the language servers...* and how long it took). Later
  sessions reuse the copy, and a new Nova version copies the new servers next to it.
- **C#, C/C++, Go, Rust, Dart** use the server installed on that machine (`csharp-ls` — also looked for in
  `~/.dotnet/tools` —, `clangd`, `gopls`, `rust-analyzer`, `dart`). If it is missing, Nova says so and *Install* runs
  the install command there (e.g. `dotnet tool install -g csharp-ls`).
- The servers stop when you close the folder or Nova.

## Debugging on the remote machine (Phase 35)

- **F5 in a remote folder** builds the .NET project there and debugs it there: breakpoints, stepping, locals, the
  Immediate window and the call stack work as for local programs. Nova uses `netcoredbg` from the remote machine's
  PATH, or copies its own Linux build to `~/.nova-ide/netcoredbg` the first time (on Windows it downloads that
  build from GitHub once, as for containers).
- **Web apps open in your browser here:** when the app says "Now listening on", Nova forwards its port over SSH
  (the same number when it is free on your PC) and opens the launch profile's URL on it. Works for F5 and Ctrl+F5.
- **Forward any port by hand** from the SSH status bar item (*Forward a port...*), e.g. a database on the server;
  the menu lists the forwards with *Stop forwarding*.
- **Diagnostic Tools** shows the remote program's CPU and memory (`ps` over the connection).
- **Files changed on the server** (a `git pull` in the terminal, a generator) show up: the folder is polled every
  3 seconds, unedited open files reload, Git and Solution Explorer refresh.
- **Stage Selected Lines** works in remote repositories too.

## Remote development over SSH (Phase 34)

**File ▸ Open Remote Folder (SSH)...** (or the palette: *Remote: Open Folder over SSH...*) opens a folder on a Linux
or macOS machine you can reach with SSH — a build server, a VM, a cloud box:

- **Sign in** with your SSH agent, a key (`~/.ssh/id_ed25519`, `id_ecdsa`, `id_rsa` or one you choose; passphrases
  work) or a password (kept encrypted if you tick *Save the password*). Hosts from `~/.ssh/config` are offered.
- **Host keys are checked.** The first time, Nova shows the server's SHA256 fingerprint for you to confirm; if the
  key ever changes, Nova refuses to connect and says so.
- **Browse...** lists folders on the remote machine; `~` means your home folder there.
- **What runs on the remote machine:** the files (SFTP), Build / Rebuild / Run / Stop (`dotnet build` etc. run there,
  and Stop ends the whole program), the terminal (a login shell there), Git (the remote repository), Find in Files,
  the Task List and Quick Open (`grep` / `find` there). Build errors point at the remote files and open them.
- **Solution Explorer** reads the remote `.sln` and projects; adding projects and NuGet packages runs `dotnet` there.
- The status bar shows **🖧 SSH: user@host**; if the connection drops it says so, and a click reconnects. Remote
  folders appear in *Open Recent* and reconnect silently with what worked last time.
- .NET debugging, line staging and file watching work there since 0.35, IntelliSense since 0.36, Node.js and
  Python debugging since 0.37.

## Publish to a container registry (Phase 33)

- **Publish ▸ Target: Container registry / Docker** — Visual Studio's *Docker Container Registry* publish. The
  image is built either with the **.NET SDK** (`dotnet publish -t:PublishContainer`, no Dockerfile needed; optional
  base image) or with the project's **Dockerfile** (`docker build`, `<DockerfileFile>` / `<DockerfileContext>`
  honoured). It is pushed to the registry you give (Docker Hub `docker.io`, Azure Container Registry
  `<name>.azurecr.io`, GitHub `ghcr.io`, or any other), with one or more tags (`1.0; latest`). Leave the registry
  empty to keep the image in the local Docker only; Nova then prints the `docker run` line.
- Sign-in: the user name is in the profile, the password or access token is saved encrypted by Nova (never in the
  `.pubxml`). Dockerfile builds use `docker login --password-stdin`; SDK builds pass it through the SDK's
  `SDK_CONTAINER_REGISTRY_UNAME` / `_PWORD` variables. A wrong password, an invalid image name or tag, or a Docker
  Hub name without `<user>/` is reported with the fix.
- Profiles are Visual Studio's (`PublishProvider` ContainerRegistry, `RegistryUrl`, `PublishImageTag`,
  `ContainerPublishMethod` NetSdk / DockerDesktop), so Visual Studio opens them too.

## Several Compose services under the debugger, container diagnostics (Phase 32)

- **Docker Compose Launch Settings** (startup box ▸ *Docker Compose Launch Settings...*, or the palette): Visual
  Studio's dialog for compose launch profiles. Each service gets *Start debugging*, *Start without debugging* or
  *Do not start* (non-.NET services: start or not), plus the service whose URL opens in the browser. Profiles are
  saved to `Properties/launchSettings.json` (`"commandName": "DockerCompose"`), so Visual Studio reads them too.
- **Every service marked Start debugging gets its own debugger** (one `netcoredbg` per container, through
  `docker exec`). They run side by side like multiple startup projects: breakpoints stop in whichever service the
  request reaches, the Immediate window and Locals follow the service that stopped, and output is prefixed
  `[service]`. When one service's program ends, the others keep debugging; Shift+F5 stops them all and runs
  `docker compose down`. Services set to *Do not start* are left out of `docker compose up` (their `depends_on`
  still come).
- **Diagnostic Tools for programs in containers.** The CPU and memory charts come from `docker stats` for the
  debugged container, or for every container of the Compose app. A **Containers** table on the summary shows each
  container's CPU, memory and process count. The host can't see into containers on Windows or macOS, so process
  sampling isn't used here.

## Docker Compose (Phase 31)

- When the solution folder has a `docker-compose.yml` (Visual Studio's *Container Orchestrator Support* makes one),
  the startup box offers **🐳 Docker Compose**. **F5** builds every .NET service's project here, generates
  `obj/Docker/docker-compose.nova.json` (those services on their Dockerfile's `base` stage, idling, with the build
  output and the Linux debugger mounted — the other services stay as written) and runs
  `docker compose up -d --build` with `docker-compose.override.yml` and your `.env` / variables. The startup
  project's service is debugged; the other .NET services run without the debugger (their output prefixed
  `[service]`), and the non-.NET services' logs come to the Output window. Services reach each other by name.
- Visual Studio's compose launch profile (`Properties/launchSettings.json` next to the compose file,
  `"commandName": "DockerCompose"`) is honoured: `serviceActions` (StartDebugging / StartWithoutDebugging /
  DoNotStart), `serviceName` + `launchBrowser` + `launchUrl` (`{ServicePort}` = the mapped port).
- **Ctrl+F5** runs it all without the debugger; Stop / Shift+F5 runs `docker compose down`.

## Debugging in a container (Phase 30)

- A launch profile with `"commandName": "Docker"` in `Properties/launchSettings.json` — the **Container (Dockerfile)**
  profile Visual Studio's *Add ▸ Docker Support* writes — appears in the profile button with 🐳. With it, **F5**
  works like Visual Studio's fast mode: the project is built on your machine, the Dockerfile's `base` stage (the
  runtime image) is built, and a development container starts with your build output mounted at `/app`, the Linux
  .NET debugger mounted at `/remote_debugger` and the ports published (`publishAllPorts`, `httpPort`). The debugger
  runs inside the container (`docker exec`), so breakpoints, stepping, variables and the Immediate window work as
  usual, with no path mapping. The browser opens the profile's `launchUrl` (`{Scheme}://{ServiceHost}:{ServicePort}`)
  on the mapped port, and the profile's `environmentVariables` reach the program.
- **Ctrl+F5** runs the program in the container without the debugger; Stop removes the container
  (`containerKeepRunning` keeps it). `<DockerfileFile>`, `<DockerfileContext>` and `<DockerfileTag>` in the project
  are honoured. Needs Docker Desktop with Linux containers; on Windows / macOS Nova downloads the Linux build of
  netcoredbg once. For several containers, see Docker Compose below.

## Publish to Azure, next edits across files, XLIFF editor (Phase 29)

- **Publish to Azure App Service** (Build ▸ Publish..., Target: Azure App Service): **Import publish settings...**
  reads the file from the Azure portal (your app ▸ Download publish profile) — site, deployment address, user and
  password. Publish runs `dotnet publish -o obj/nova-publish/<profile>`, zips the output and deploys it with Zip
  Deploy, showing Azure's progress in the Output window, then opens the site. The profile is a Visual Studio
  `.pubxml` (ZipDeploy); the password is kept by Nova, encrypted, never in the project. A refused password explains
  the usual cause (SCM basic auth turned off in the portal).
- **Next-edit suggestions across files**: after you change a function, Nova searches the folder for its other uses
  and shows the model those lines too, so it can suggest the matching edit in another file — the hint names it
  (`⇥ Tab: next edit in report.js:3`), Tab opens the file there, Tab again applies it. Setting `aiNextEditFiles`.
- **XLIFF editor** (`.xlf` / `.xliff`: Angular i18n, Multilingual App Toolkit; XLIFF 1.2 and 2.0): a grid of ID,
  source, target, state and notes, with progress and an Untranslated only filter. Placeholders (`<x/>`, `<ph/>`...)
  stay as tags and a target must keep the source's ones. ⇥ copies the source; **✨ Translate with AI** fills the
  untranslated targets (marked for review). Edits are made in the XML text, so Ctrl+Z works and the rest of the file
  stays as it was; View Code shows the XML.

## Editing rows, next-edit suggestions, MCP sign-in (Phase 28)

- **Edit table rows** in the Database Explorer (SQLite, PostgreSQL, SQL Server): after Select Top 200 Rows of a table
  with a primary key, double-click a cell to change it (Enter / Tab / Esc), right-click for Set to NULL, Delete Row
  or Undo Changes in Row, ＋ Row to add one (generated keys and unset cells keep their defaults). Changes stay
  coloured until **💾 Save**, which runs them as one transaction — if a row was changed or deleted meanwhile, or a
  constraint fails, nothing is saved and your edits stay; Discard drops them. Tables without a primary key and other
  queries are read-only.
- **AI next-edit suggestions** (AI ▸ Next-Edit Suggestions, setting `aiNextEdit`): after you change code, the model
  proposes the edit that naturally follows — the other calls of a function you just changed, the next line of the
  same pattern. The target lines are marked with the old → new text; Tab jumps there, Tab again applies it (one Undo
  step), Esc dismisses. Uses `aiInlineModel` when set.
- **Sign in to MCP servers** that need it (OAuth): AI ▸ MCP Servers shows 🔑 Sign in for a server that answers 401;
  your browser opens the server's sign-in page and comes back to Nova (discovery, automatic client registration,
  PKCE). Tokens are stored per server, encrypted, and refreshed; Sign out forgets them. A server entry can name a
  fixed client: `"oauth": { "clientId": "...", "callbackPort": 33418 }`.

## PostgreSQL and SQL Server, MCP servers for the agent, Node.js heap snapshots (Phase 27)

- **Database Explorer** (View ▸ Database Explorer, ＋): besides SQLite files, connect to **PostgreSQL** and
  **SQL Server**. Paste a connection string (Npgsql `Host=...;Database=...` or ADO.NET `Server=...;Initial Catalog=...`)
  or pick one from the folder's `appsettings*.json` `ConnectionStrings`; Test Connection; the password is kept
  apart from the connection, encrypted with your OS account (or only for the session). The tree shows tables
  (schema-qualified outside `public` / `dbo`), views, columns with keys, identity, defaults, foreign keys and indexes,
  with row counts. Select Top 200 Rows, Script as CREATE / SELECT, several statements at once (SQL Server: `GO`
  batches), errors with their position, Ctrl+Shift+E in a .sql file. SQL Server needs a SQL login: Windows
  authentication and LocalDB aren't supported.
- **MCP servers in agent mode**: the agent also gets the tools of the MCP servers in the folder's `.mcp.json` (the
  file Claude Code, VS Code and Visual Studio share) and your own (`aiMcpServers` in settings.json), over stdio or
  Streamable HTTP, with `${VAR}` expansion. A tool not marked read-only asks first — Allow, Allow all (this task),
  Deny (setting `aiMcpConfirm`). AI ▸ MCP Servers lists them and their tools. Servers from `.mcp.json` start only in
  a trusted folder; Nova's own MCP server entry is skipped.
- **Node.js heap snapshots**: Node programs that Nova debugs (F5) or profiles get a small agent (NODE_OPTIONS
  `--require`), so Diagnostic Tools ▸ Take Snapshot also works for them: the same heap view as for .NET — objects by
  constructor with counts, sizes, inclusive sizes and diffs, Paths to Root, Referenced Types, Hide framework types,
  and Go to Definition into the JavaScript source.

## HTTP files (.http / .rest)
Test web APIs without leaving the IDE, with the same file format as Visual Studio (also read by Rider and the VS Code
REST Client):
```http
@base = {{HostAddress}}/api

# @name login
POST {{base}}/token
Content-Type: application/json

{ "user": "{{User}}" }

###
GET {{base}}/orders
Authorization: Bearer {{login.response.body.$.token}}
```
- **▷ Send request** above each request (or Ctrl+Alt+S at the cursor); the response opens beside the editor:
  status, time, size, pretty-printed body, headers, the request that was sent, raw. gzip/deflate/br are unpacked.
- Environments: the nearest `http-client.env.json` (in the file's folder or a parent), with `$shared` defaults and
  your own values in `http-client.env.json.user`; pick one in the box at the top right of the editor.
  Variables in the .http file win over the environment.
- Request variables: `{{name.response.body.$.json.path}}`, `{{name.response.headers.Location}}`,
  `{{name.request.body.*}}` — send the named request first.
- Dynamic variables: `{{$guid}}`, `{{$randomInt 1 100}}`, `{{$timestamp}}`, `{{$datetime iso8601 1 d}}`,
  `{{$localDatetime "dd-MM-yyyy"}}`, `{{$processEnv NAME}}`, `{{$dotenv NAME}}`. `{{` completes variable names.
- Requests go out from Nova itself (no browser CORS); the ASP.NET Core development certificate is accepted for
  localhost. Secrets stored in Azure Key Vault / DPAPI providers are not read: put them in the `.user` file.

## Hot Reload (.NET)
**Debug > Start With Hot Reload (Alt+Shift+F5)** or the 🔥 toolbar button runs the startup project under `dotnet watch`.
Edit code while the app runs and save: the change is applied to the running app, no restart.
**Apply Code Changes (Alt+F10)** (or 🔥 while running) saves all files and applies them.
- The status bar shows Ready / Applying / Changes applied / Build errors / Rude edit; click it for recent events.
- Compile errors go to the Error List; the app keeps running the last good code until you fix them.
- Edits that can't be applied to a running app (rude edits) restart it automatically.
- Hot Reload runs without the debugger (like Visual Studio's Ctrl+F5 + Hot Reload). Web apps open the browser
  (turn off "Hot Reload: open the browser for web apps" in Options > Debugging).

## Diagnostic Tools and Performance Profiler
When debugging starts, the **Diagnostic Tools** window opens (right side; Debug > Windows > Show Diagnostic Tools, Ctrl+Alt+F2):
- Events lane: breakpoints, steps and exceptions (red), program output, process start and exit, snapshots
- Process Memory (MB) and CPU (% of all processors) charts of your program (not of the debugger); time paused in the debugger is shaded
- Hover for the time, memory and CPU at that moment; click a diamond to find the event
- Tabs: Summary, Events (click to go to the file and line), Memory Usage (Take Snapshot, growth between snapshots), CPU Usage (average while running, busiest moments)

**Debug > Performance Profiler... (Alt+F2)** runs the startup project or the open file without the debugger. Pick the tools:
- **CPU Usage**: where the time goes, by function. The report has **Functions** (total and self time, sortable, searchable),
  **Call Tree** (with the 🔥 hot path expanded), and **Caller/Callee** (who calls a function and what it calls).
  **Just My Code** groups framework and library code as [External Code]. Double-click a function to go to its source.
  **⏱ Hot Lines** shows the time per line (Node.js) and per function in the editor.
- **Memory Allocations**: what allocates memory, .NET by object type (and the method that allocated it), Node.js by function.
- The Diagnostic Tools charts are always recorded; the summary lists the top functions.

| Program | CPU Usage | Allocations | How |
|---|---|---|---|
| .NET (startup project) | ✓ | ✓ by type | Built first, then started with the .NET diagnostics port (EventPipe); no extra tools needed |
| Node.js (file or npm start) | ✓ with lines | ✓ by function | V8 CPU profile + allocation sampling |
| Python (file) | ✓ with call counts | | cProfile |

For .NET the report knows the source line of every sample from the program's PDB (portable PDBs, the SDK default):
functions open at their first line, ⏱ Hot Lines work in C# files, and allocations name the allocating line.
Stop (⏹ or Shift+F5) ends a profiled run and still gives the report (.NET; Node.js and Python write theirs as they exit).

### .NET heap snapshots
For .NET programs, **Take Snapshot** in Diagnostic Tools (while debugging or profiling) also takes a heap snapshot:
a full GC that lists every live object. The Memory Usage tab shows Objects and Heap Size with the change since the
previous snapshot; click them to see the types (Count, Size, and their diff against another snapshot you pick;
search, hide framework types, double-click a type to go to its declaration). While paused in the debugger only the
process memory is recorded: continue, then take the snapshot.

Each snapshot keeps the object graph, so the view also shows:
- **Inclusive Size**: the objects plus everything only they keep alive (from the dominator tree), with its diff.
- **Paths to Root** (select a type): what keeps its objects alive, merged by type along the shortest path from a GC
  root: `[Static variable Recent]`, `[Stack]`, `[Strong handle]`, `[Finalizer queue]`... A growing count under a
  static variable is the classic leak.
- **Referenced Types**: what the objects of a type reference; expand to go deeper.
Debug > Open Last Performance Report reopens it.
Turn off "Show Diagnostic Tools when debugging starts" in Options > Debugging to keep the window closed (it still records).
Memory is private bytes on Windows and resident memory on Linux/macOS.

## Shortcuts
| Action | Key |
|---|---|
| Open folder / file | Ctrl+Shift+O / Ctrl+O |
| Save / Save All | Ctrl+S / Ctrl+Shift+S |
| Start Debugging / Continue | F5 |
| Start Without Debugging / Stop / Restart | Ctrl+F5 / Shift+F5 / Ctrl+Shift+F5 |
| Toggle Breakpoint / Delete All | F9 / Ctrl+Shift+F9 |
| Step Over / Into / Out / Run to Cursor | F10 / F11 / Shift+F11 / Ctrl+F10 |
| Locals / Watch / Call Stack / Breakpoints / Immediate | Ctrl+Alt+V / W / C / B / I |
| Diagnostic Tools / Performance Profiler | Ctrl+Alt+F2 / Alt+F2 |
| Start With Hot Reload / Apply Code Changes | Alt+Shift+F5 / Alt+F10 |
| Build | Ctrl+Shift+B |
| Find / Replace / Find in Files / Replace in Files | Ctrl+F / Ctrl+H / Ctrl+Shift+F / Ctrl+Shift+H |
| Bookmark: toggle / next / previous / clear / window | Ctrl+K, Ctrl+K / Ctrl+K, Ctrl+N / Ctrl+K, Ctrl+P / Ctrl+K, Ctrl+L / Ctrl+K, Ctrl+W |
| Call Hierarchy / Inline hints | Ctrl+K, Ctrl+T / Alt+F1 |
| Markdown Preview / Send HTTP request | Ctrl+Shift+V / Ctrl+Alt+S |
| Split editor / switch group / split terminal | Ctrl+Alt+\\ / Ctrl+Alt+PageDown / Ctrl+Shift+5 |
| AI Chat / Execute SQL | Ctrl+Alt+Shift+I / Ctrl+Shift+E |
| Go to line | Ctrl+G |
| Solution Explorer / Output | Ctrl+Alt+L / Ctrl+Alt+O |
| Command Palette / Go to File | Ctrl+Shift+P / Ctrl+P |
| Terminal / New Terminal | Ctrl+` / Ctrl+Shift+` |
| Git Changes | Ctrl+Alt+G |
| Search Solution Explorer | Ctrl+; |
| Options / Extensions | Ctrl+, / Ctrl+Shift+X |
| Go to Definition / Peek / Implementation | F12 / Alt+F12 / Ctrl+F12 |
| Find All References / Rename | Shift+F12 / Ctrl+R, Ctrl+R |
| Test Explorer / Run All / Run Failed | Ctrl+E, T / Ctrl+R, A / Ctrl+R, F |
| Git Repository (history) | Ctrl+0, Ctrl+R |
| Run / Debug tests at cursor / Repeat last | Ctrl+R, T / Ctrl+R, Ctrl+T / Ctrl+R, L |
| Quick Actions / List Members / Parameter Info | Ctrl+. / Ctrl+Space / Ctrl+Shift+Space |
| Format Document / Comment / Uncomment | Ctrl+K, Ctrl+D / Ctrl+K, Ctrl+C / Ctrl+K, Ctrl+U |
| Go to All / Go to Member | Ctrl+T / Alt+\\ |
| Dev tools | Ctrl+Shift+I |

## Project layout
```
main.js           app window, menus, file system, build/run
main/             settings, terminal (node-pty), git, workspace (file index + watcher)
main/dap.js       debugger transport + one-click debugger install
main/solution.js  .sln/.slnx/.csproj parsing, dotnet templates, NuGet v3 client
main/updater.js   updates (electron-updater); main/extensions.js extension store; main/log.js log file
main/tests.js     Test Explorer back end: test scanner, dotnet test runner, TRX parser
main/coverage.js  coverage: Cobertura + LCOV readers, merging, results tree
main/githistory.js Git history: log + graph lanes, commit details, file history, blame, history operations
main/gitmerge.js  merge conflicts (stages, diff3 blocks, resolve, continue/abort) and stashes
main/pullrequests.js pull requests: GitHub + Azure DevOps REST, accounts (safeStorage), fetch/checkout via git
main/workitems.js work items: GitHub Issues + Azure Boards (WIQL, JSON Patch), branches for work items
main/diagnostics.js process CPU/memory sampling (/proc, ps, PowerShell CIM) for Diagnostic Tools + profiler
main/eventpipe.js   .NET diagnostics IPC + nettrace reader (CPU samples, method names, allocation ticks, heap dumps)
main/pdb.js         portable PDB reader (documents, sequence points) for .NET source lines
main/heapgraph.js   heap graph: dominators / retained sizes, paths to root, referenced types
main/profiler.js    Performance Profiler sessions: .NET / Node.js / Python, report building
main/httpclient.js  sends the requests of .http files (no CORS; dev certificate on localhost)
main/spellcheck.js  spell checker (nspell + Hunspell English dictionary, user words)
main/endpoints.js   Endpoints Explorer: ASP.NET Core routes from minimal APIs and controllers
main/ai.js          AI Chat: Anthropic / OpenAI-compatible / Ollama streaming, keys in safeStorage
main/containers.js  Containers window (docker CLI)
main/database.js    Database Explorer: SQLite through sql.js
main/settingssync.js Settings Sync through a GitHub Gist
main/mcp.js         MCP server for coding agents (tools run in the renderer: renderer/agents.js)
main/trust.js       Workspace Trust; main/localhistory.js Local History; main/projectfiles.js MSBuild evaluation
main/themes.js      VS Code themes from Open VSX (.vsix reader); main/dotnettools.js ilspycmd + dotnet ef
main/lsp/         language server client: connection (JSON-RPC), servers (registry), index (manager)
preload.js        secure bridge -> window.ide
renderer/         renderer.js (core UI), settings.js, terminal.js, palette.js, git.js, workspace.js,
                  keymap.js (all shortcuts), lsp.js (IntelliSense), debug.js (debugger),
                  solution.js (Solution Explorer), newproject.js (New Project), nuget.js (NuGet),
                  extensions.js (extension API + manager), app.js (welcome, About, updates, open from Explorer),
                  tests.js (Test Explorer + CodeLens), coverage.js (coverage results + coloring),
                  githistory.js (Git Repository window, file history, blame),
                  gitmerge.js (merge editor, conflict actions, stashes),
                  pullrequests.js (Pull Requests window, create dialog, accounts),
                  workitems.js (Work Items window, # suggestions, #123 links),
                  diagnostics.js (Diagnostic Tools window), profiler.js (profiler options, performance report),
                  heapsnap.js (.NET heap snapshot view), hotreload.js (.NET Hot Reload),
                  launchprofiles.js (launchSettings.json), multistart.js (multiple startup projects),
                  editorconfig.js, bookmarks.js, tasklist.js, replaceinfiles.js (Find/Replace in Files),
                  markdown.js (Markdown preview + side pane), httpclient.js (.http files),
                  callhierarchy.js (call hierarchy + inline hints), splitview.js (second document group),
                  spellcheck.js, endpoints.js (Endpoints Explorer), ai.js (AI Chat), containers.js,
                  database.js (Database Explorer), settingssync.js, debuginline.js (values while paused),
                  localhistory.js, vim.js, projectfiles.js, agents.js (MCP tools), monacofix.js, gitlines.js
                  (line staging), themes.js, resx.js, gherkin.js (Reqnroll), decompile.js, efcore.js,
                  trust.js (Restricted Mode)
docs/             COMPARISON.md: Nova next to Visual Studio 2026, Rider and VS Code
build/            installer icon and installer.nsh (Open with / folder menu registry entries)
samples/          HelloNova sample project and sample extensions
test/             unit tests (npm test)
```

If the terminal shows "basic mode", run `npm install` again: the native terminal module didn't load.

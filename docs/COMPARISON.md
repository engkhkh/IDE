# Nova IDE next to Visual Studio 2026, JetBrains Rider and VS Code

Written for Nova 0.21.0 and updated for 0.22.0–0.25.0 (November 2026). The other IDEs are compared at their current releases: Visual Studio 2026
(18.x, generally available since 11 Nov 2025), Rider 2025.3 and later, and VS Code with its usual C# Dev Kit / REST
Client extensions. "Ext." means the feature comes from an extension rather than the box.

Legend: ✅ has it · ◐ partly · ❌ no · **new** = added to Nova in Phase 21 because of this comparison.

## Editing and navigation

| Feature | Nova 0.21 | Visual Studio 2026 | Rider | VS Code |
|---|---|---|---|---|
| IntelliSense: completion, hover, signature help, go to definition / implementation, references, rename | ✅ (language servers) | ✅ (Roslyn) | ✅ (ReSharper engine) | ✅ |
| Quick actions / refactorings, organize usings, format document | ✅ (from the server) | ✅ | ✅ (many more refactorings) | ✅ |
| Go to All / Go to Member / Go to File | ✅ | ✅ | ✅ (Search Everywhere) | ✅ |
| CodeLens (references, tests) | ✅ | ✅ | ✅ | ✅ |
| **Call hierarchy** (Calls To / Calls From) | ✅ **new** | ✅ | ✅ | ✅ |
| **Inline hints** (parameter names, inferred types) | ✅ **new** (Alt+F1) | ✅ (Alt+F1) | ✅ | ✅ |
| **Bookmarks** + Bookmark window | ✅ **new** | ✅ | ✅ | Ext. |
| **Task List** (TODO / HACK comments) | ✅ **new** | ✅ | ✅ (TODO window) | Ext. |
| **Find / Replace in Files** with regex, whole word, file types | ✅ **new** (Find had no options, no Replace) | ✅ | ✅ | ✅ |
| **EditorConfig** | ✅ **new** | ✅ | ✅ | Ext. |
| **Markdown preview** | ✅ **new** | ✅ | ✅ | ✅ |
| **Split editor** (two files side by side, document groups) | ✅ **new in 0.22** | ✅ | ✅ | ✅ |
| Sticky scroll, minimap, bracket colors, multi-cursor | ✅ (Monaco) | ✅ | ✅ | ✅ |
| Code cleanup on save / format on save | ◐ (format + EditorConfig) | ✅ | ✅ | ✅ |
| **Spell checker** | ✅ **new in 0.22** | ✅ | ✅ | Ext. |

## Build, run and debug

| Feature | Nova 0.21 | Visual Studio 2026 | Rider | VS Code |
|---|---|---|---|---|
| .sln / .slnx solutions, Solution Explorer, project references | ✅ | ✅ | ✅ | ✅ (C# Dev Kit) |
| NuGet package manager | ✅ | ✅ | ✅ | ◐ |
| Debugger: breakpoints (conditions), locals, watch, call stack, immediate | ✅ (netcoredbg, Node, Python) | ✅ | ✅ | ✅ |
| launchSettings.json profiles | ✅ | ✅ | ✅ | ◐ |
| Multiple startup projects (.slnLaunch) | ✅ | ✅ | ✅ (compound configs) | ✅ (compounds) |
| Hot Reload (.NET) | ✅ (dotnet watch) | ✅ (also while debugging) | ✅ | ◐ |
| Diagnostic Tools, CPU / memory profiler, heap snapshots | ✅ (.NET; Node.js heap snapshots **new in 0.27**) | ✅ | ✅ (dotTrace / dotMemory) | ❌ |
| Test Explorer, run / debug tests, code coverage | ✅ | ✅ (coverage in all editions since 17.x) | ✅ (dotCover) | ✅ |
| **HTTP files** (.http with environments, request variables) | ✅ **new** | ✅ | ✅ (HTTP Client) | Ext. (REST Client) |
| **Endpoints Explorer** (list the API's routes, generate .http requests) | ✅ **new in 0.22** | ✅ | ✅ | ❌ |
| **Docker / container tools, Compose** | ✅ Containers window (0.23), **debugging .NET in a container — "Container (Dockerfile)" profiles, fast mode (0.30)**, **Docker Compose debugging (0.31)**, **several services debugged at once, compose launch settings, container diagnostics (0.32)** | ✅ | ✅ | Ext. |
| **Database explorer / SQL editor** | ✅ SQLite (0.23), **PostgreSQL and SQL Server (0.27)**, **editing rows (0.28)** | ◐ (SQL Server Object Explorer) | ✅ (DataGrip engine) | Ext. |
| Remote development (SSH, WSL, containers) | ◐ **SSH folders (0.34)**: files, build/run, terminal, Git, Find in Files on the remote machine; **remote .NET debugging + port forwarding (0.35)**; **remote IntelliSense (0.36)**: language servers run on the remote machine; **remote Node.js / Python debugging (0.37)** | ◐ | ✅ (Gateway) | ✅ |
| Publish (folder, Azure, containers) | ✅ folder profiles (0.26), **Azure App Service zip deploy (0.29)**, **container registry / Docker — .NET SDK or Dockerfile (0.33)**, .pubxml | ✅ | ✅ | Ext. |

## Source control and collaboration

| Feature | Nova 0.21 | Visual Studio 2026 | Rider | VS Code |
|---|---|---|---|---|
| Git: changes, commit, branches, history graph, blame, stash | ✅ | ✅ | ✅ | ✅ (graph via ext.) |
| Merge editor for conflicts | ✅ | ✅ | ✅ | ✅ |
| Pull requests (GitHub, Azure DevOps) and work items | ✅ | ✅ | ◐ | Ext. |
| Live Share / Code With Me | ❌ | ✅ | ✅ | Ext. |

## AI and environment

| Feature | Nova 0.21 | Visual Studio 2026 | Rider | VS Code |
|---|---|---|---|---|
| **AI chat** / agent, next-edit suggestions | ✅ chat (0.23) + **agent mode and inline ghost-text completions (0.26)** + **next-edit suggestions (0.28; across files 0.29)**; Claude, OpenAI-compatible, Ollama | ✅ (GitHub Copilot built in) | ✅ (JetBrains AI, Junie, Claude Agent) | ✅ (Copilot) |
| MCP servers for the AI | ✅ **new in 0.27** (agent mode uses .mcp.json servers, stdio + HTTP; OAuth sign-in in 0.28) | ✅ | ✅ | ✅ |
| Themes | ◐ (dark / light) | ✅ (Fluent UI, tinted themes) | ✅ (Islands) | ✅ |
| Extensions | ✅ (own API + store) | ✅ | ✅ (plugins) | ✅ (largest marketplace) |
| **Settings sync** across machines | ✅ **new in 0.23** (GitHub Gist or a file) | ✅ | ✅ | ✅ |
| Runs on Windows / macOS / Linux | ✅ (Windows installer; runs on Linux) | Windows | ✅ | ✅ |

## What changed in Nova because of this

Phase 21 added everything marked **new** above. Each has unit tests and end-to-end checks in the packaged app.

Still missing after 0.40.0:

1. **Remote development**: since 0.34.0 a folder on another machine opens over SSH (files over SFTP; builds, runs, the
   terminal, Git and Find in Files run there). Since 0.35.0 .NET programs are debugged there too (netcoredbg over SSH,
   ports forwarded for the browser), and since 0.36.0 IntelliSense runs there (the language servers are copied to or
   found on the remote machine); since 0.37.0 Node.js and Python programs are debugged there too (js-debug copied
   there, debugpy run there). Still missing: WSL, dev containers. **Live Share / Code With Me** needs a relay
   service that Nova does not have.
2. ~~AI agent mode and inline completions~~ — added in 0.26.0.
3. ~~Debugging inside containers~~ — added in 0.30.0 (single projects) and 0.31.0 (Docker Compose), with several services
   under the debugger at once since 0.32.0. Publish covers folders, Azure App Service (zip deploy) and container registries (0.33), not Container Apps or Functions;
   SQL Server has no Windows authentication or LocalDB.

0.22.0 added the split editor (document groups), split terminal, spell checker and Endpoints Explorer; 0.23.0 the AI
Chat, Containers window, Database Explorer (SQLite) and Settings Sync.

## Solution Explorer and the project system next to Visual Studio (added for 0.38.0)

| Visual Studio feature | Nova |
|---|---|
| Unload Project / Reload Project, Unload All Except This, Load All | ✅ **0.38** (remembered per solution; builds, Start and Test Explorer skip unloaded projects) |
| Load Direct Dependencies / Load Entire Dependency Tree, Reload Project with Dependencies | ✅ **0.38** |
| Solution filters (.slnf): open, Save As Solution Filter | ✅ **0.38** (Visual Studio's JSON format; `dotnet build` builds them) |
| Exclude From Project / Include In Project | ✅ **0.38** (`<Compile Remove>` / `None` / `Content` / `EmbeddedResource`, folders as `Folder\**`) |
| Show All Files (bin, obj, excluded items greyed) | ✅ **0.38** |
| Project Properties (Application / Build / Package pages, Alt+Enter) | ✅ **0.38** (common properties; writes the project file, keeps its layout) |
| Rename project (file, solution entry, references) | ✅ **0.38** |
| Manage User Secrets | ✅ **0.38** (`<UserSecretsId>` + secrets.json where .NET reads it, local or remote) |
| Project Build Order | ✅ **0.38** (from the project references; circular references reported) |
| Sync with Active Document (Ctrl+[, S) | ✅ **0.38** |
| Add New / Existing Project, Add Class / New Item, Reference Manager, NuGet, Set as Startup Project, Edit Project File | ✅ (earlier phases) |
| Configuration Manager (per-project configuration / platform, "Build" checkbox, new / rename / remove solution configurations and platforms, active platform box) | ✅ **0.39** (.sln and .slnx; F5 builds the startup project with its mapped configuration) |
| Project Dependencies (solution-level build dependencies without references) | ✅ **0.39** (circular dependencies refused; Build Order follows them) |
| Deploy checkbox in Configuration Manager | ❌ read and kept, not editable |
| Scope to This (Back / Forward / Home) | ✅ **0.40** (projects and folders) |
| Multi-select in the tree (Ctrl / Shift+click) with bulk actions | ✅ **0.40** (build / rebuild / clean selection, unload / reload, remove, exclude / include, delete, open, copy paths) |
| Launch profiles UI (Debug properties: arguments, working directory, environment variables, app URL, browser, Hot Reload) | ✅ **0.40** (new / duplicate / rename / delete profiles; other keys of launchSettings.json kept) |
| New Solution Explorer View (a second tree window) | ✅ **0.42** (floating views of a project or folder; expanded state shared with the main tree) |
| Conditional (per-configuration) property values | ✅ **0.41** (Build page: All configurations / each configuration, Visual Studio's `Configuration|Platform` conditions) |
| Signing page (strong name key, New... key file) and Resources page (assembly resources) | ✅ **0.41** (`.snk` created by Nova; Resources.resx with a class generated by MSBuild) |
| Launch profiles of commandName Executable | ✅ **0.41** (F5 / Ctrl+F5 start the program with the profile's arguments, folder, environment) |
| Code Analysis page, Run Code Analysis (Alt+F11) | ✅ **0.42** (analysis mode / level, run on build, code style; .editorconfig severities) |
| Code Cleanup (profiles, Ctrl+K Ctrl+E, project / solution) | ✅ **0.43** (dotnet format + Nova's Sort usings) |
| C / C++ (gcc, CMake, Make), Java (javac, Maven, Gradle), PHP, Python, assembly (NASM, GAS) projects: build, run, Error List | ✅ **0.44** (Visual Studio: C++ only, MSVC) |
| Debugging C / C++ / assembly | ✅ **0.44** (GDB 14+ through its Debug Adapter Protocol) |
| Debugging Java / PHP / Ruby / Go / Rust | ✅ **0.45** (jdb, Xdebug and rdbg through Nova's own adapters; Delve or GDB; GDB with Rust's printers) |
| Go, Rust (Cargo), Ruby projects: build, run, Error List | ✅ **0.45** |
| SQL Server Management Studio–like Database Explorer: SQL Server, PostgreSQL, MySQL / MariaDB, Oracle, SQLite, MongoDB, Redis | ✅ **0.46** (Databases / Tables / Views / Programmability, Script as, result tabs + Messages, CSV / JSON, query windows, editable rows) |
| Android projects like Android Studio: Gradle build variants, devices / emulators, install and run, Logcat | ✅ **0.47** (Kotlin, Java, Compose; Device Manager, SDK Manager, APK Analyzer, signed bundle / APK, New Android Project) |
| Debugging Android apps on a device or emulator | ✅ **0.47** (JDWP through adb forward, Nova's jdb adapter; Java and Kotlin sources) |
| Android Studio: Gradle tool window, Lint, Translations Editor, Device Explorer, Database Inspector | ✅ **0.53** (tasks by module and group, recent, Execute Gradle Task; Inspect Code without a build + the Gradle lint report; WAL-aware database copies pushed back) |
| Android layout preview (XML layouts beside the editor, click to go to the tag, light / dark, devices) | ✅ **0.53** (a preview drawn by Nova: common views and Material components, resources, include, tools:listitem; not Android's own renderer) |
| Android drag-and-drop layout editor, Compose preview, Android profilers | ❌ |
| AI with local models (Ollama, LM Studio, llama.cpp, Jan, vLLM) and Gemini, OpenRouter, Mistral, DeepSeek, Groq, xAI | ✅ **0.48** (Visual Studio: Copilot with its own model list; local models through Copilot's BYOK) |
| Command-line coding agents in the IDE: Claude Code, Codex, Gemini CLI, Copilot CLI, Qwen Code, OpenCode, Aider | ✅ **0.48** (terminal, local models, MCP configuration written for each, Send to AI Agent; Open in Antigravity / Cursor / Windsurf) |
| PostgreSQL execution plans, activity monitor, dashboard, backup / restore | ✅ **0.48** (EXPLAIN [ANALYZE] tree with hints; cancel / kill sessions; VACUUM, extensions; pg_dump / pg_restore) |
| IntelliSense for PHP, shell, YAML, Dockerfile, Ruby, Java, Kotlin, Lua | ✅ **0.49** (language servers; npm / gem ones installed from the status bar) |
| SQL IntelliSense from the connected database (tables, alias columns, hovers, unknown tables) | ✅ **0.49** (SSMS / Azure Data Studio have it) |
| AI commit message and AI review of the changes | ✅ **0.49** (Visual Studio: Copilot commit messages and Copilot review; here with any provider, local too) |
| SSMS: Table Designer, Database Diagrams, Import Flat File, Generate Scripts, Results to Text, Template Browser | ✅ **0.50** (all SQL engines; SQLite table rebuild) |
| Navicat / DBeaver: table data editor (pages, sort, filter, inline edit, add / duplicate / delete rows, paste from Excel, value panel, form view, foreign-key lookup and navigation, Show SQL, Save / Revert), export CSV / JSON / SQL / Markdown / HTML / XML | ✅ **0.56** (SQLite, PostgreSQL, MySQL / MariaDB, SQL Server, Oracle) |
| Navicat: Data Transfer between databases (types translated), Structure Synchronization (schema compare → script) | ✅ **0.56** |
| SSMS / Navicat: visual Query Builder (diagram of tables and joins, criteria grid, group / having, top, run) | ✅ **0.57** (SQLite, PostgreSQL, MySQL / MariaDB, SQL Server, Oracle SQL) |
| SSMS: SQL Server Agent jobs (list, start / stop, history, steps, schedules, New Job, Script), XEvent Profiler, Extended Events sessions | ✅ **0.59** (tested against a stand-in of msdb / XE only — not yet against a real SQL Server) |
| SSMS: Query Store, logins & permissions UI | ❌ (planned; need a SQL Server to test against) |
| VS Code: Jupyter notebooks (.ipynb) | ✅ **0.51** (own Python kernel, rich outputs, nbformat 4.5) |
| VS Code: Test Explorer for Jest / Vitest / pytest | ✅ **0.51** |
| VS Code: Timeline view, Emmet | ✅ **0.51** |
| VS Code / Visual Studio: Dev Containers (devcontainer.json) | ✅ **0.55** (image, Dockerfile, Compose; lifecycle commands, forwarded ports; builds, runs, terminals and .NET debugging in the container; VS Code's labels, so both find the same container; features through the Dev Containers CLI) |
| VS Code: the extension marketplace | ❌ (VS Code extensions don't run in Nova) |
| Antigravity: Agent Manager — parallel agents, each in its own worktree; plan review; walkthroughs; apply / merge | ✅ **0.52** (any AI provider; ask / allow / no commands; follow-ups) |
| Antigravity: browser agent with screenshots / recordings | ✅ **0.58** (own browser per agent: open, read, click, type, scroll, screenshot; dev servers in the background; recording in the walkthrough; localhost only / any site / off) |
| WSL launch profiles | ✅ **0.54** (commandName WSL2: F5 debugs inside the distribution with a Linux netcoredbg, Ctrl+F5 runs there; Add WSL Launch Profile) |
| Shared projects (.shproj) | ✅ **0.43** (New Shared Project, .projitems items, Shared Project Reference; not built itself) |
| Class View | ✅ **0.54** (C#: namespaces, types, nested types, Base Types, members; search, sort, go to declaration) |
| Connected Services | ✅ **0.54** (SQL Server, PostgreSQL, MySQL, SQLite, MongoDB, Redis, Azure Storage, RabbitMQ: package, user secrets / appsettings, serviceDependencies.json, Test Connection, local container) |
| Configuration Manager Deploy column, Deploy Solution | ✅ **0.54** (dotnet publish with the project's publish profile after Build Solution) |
| Property Manager (C++) | ❌ |

## Nova next to Passenger (added for 0.24.0)

[Passenger](https://passenger-ide.net) is a free, open-source C# / .NET IDE (Windows, macOS, Linux) whose agent
integration works through an MCP server. What it had that Nova lacked, and what 0.24.0 did about it:

| Passenger | Nova 0.24 |
|---|---|
| An agent that drives the IDE (MCP: build, debug, test, see the windows) | ✅ **new**: MCP server with 10 tools, `.mcp.json` for the team |
| Code that waits for your trust | ✅ **new**: Workspace Trust / Restricted Mode |
| Values where you read them (line values, return values) | ✅ **new** (return values where the debugger reports them) |
| Breakpoints: hit counts, log messages, Set Next Statement | ✅ **new** (hit counts / log messages also emulated for netcoredbg; Set Next Statement where the debugger supports goto) |
| Local History (5 days) | ✅ **new** |
| Live previews for HTML, Markdown, SVG | ✅ HTML and SVG **new** (Markdown since 0.21) |
| Vim mode | ✅ **new** |
| Project files: MSBuild completion and evaluated-property hovers | ✅ **new** |
| Hot Reload while debugging | ❌ (Nova's Hot Reload runs without the debugger) |
| Attach to anything, decompile libraries without symbols | ◐ attach to a process; decompiling **new in 0.25** (ilspycmd) |
| XAML editing, XAML Preview, Live Visual Tree, XAML Hot Reload | ❌ |
| .NET MAUI / Android / iOS on devices, Godot 4, Blazor WebAssembly, Aspire | ❌ (need SDKs and devices); debugging in containers ✅ since 0.30 |
| Live requests with their SQL, EF Core migrations | ◐ EF Core migrations **new in 0.25**; no live request view |
| Reqnroll / SpecFlow | ✅ **new in 0.25** (.feature files, step matching, F12, warnings) |
| .resx / XLIFF editors | ✅ .resx editor with culture columns (0.25), **XLIFF 1.2 / 2.0 editor with AI translation (0.29)** |
| Partial commits, signed commits | ✅ **new in 0.25** |
| Flame graphs, heap snapshot comparison | ✅ (flame graph **new in 0.25**) |
| VS Code themes from Open VSX, High Contrast, screen-reader support | ✅ themes + High Contrast **new in 0.25** / ◐ screen readers (Monaco's own support) |


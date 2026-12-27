// Nova IDE - safe bridge between renderer and main process
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('ide', {
  // dialogs + file system
  openFolderDialog: invoke('dialog:openFolder'),
  openFileDialog: invoke('dialog:openFile'),
  saveAsDialog: invoke('dialog:saveAs'),
  readDir: invoke('fs:readDir'),
  readFile: invoke('fs:readFile'),
  writeFile: invoke('fs:writeFile'),
  createFile: invoke('fs:createFile'),
  createDir: invoke('fs:createDir'),
  rename: invoke('fs:rename'),
  trash: invoke('fs:trash'),
  removeTemp: invoke('fs:removeTemp'),
  reveal: invoke('fs:reveal'),
  detectProject: invoke('project:detect'),
  searchInFiles: invoke('search:inFiles'),

  // build / run processes
  run: invoke('proc:run'),
  kill: invoke('proc:kill'),
  confirmClose: () => ipcRenderer.send('app:confirmClose'),

  // settings
  settings: {
    get: invoke('settings:get'),
    set: invoke('settings:set'),
    defaults: invoke('settings:defaults'),
    path: invoke('settings:path')
  },

  // integrated terminal
  term: {
    create: invoke('term:create'),
    write: (id, data) => ipcRenderer.send('term:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
    kill: invoke('term:kill')
  },

  // git
  git: {
    status: invoke('git:status'),
    diffText: invoke('git:diffText'),
    fileLog: invoke('git:fileLog'),
    show: invoke('git:show'),
    setIndex: invoke('git:setIndex'),
    signature: invoke('git:signature'),
    stage: invoke('git:stage'),
    unstage: invoke('git:unstage'),
    discard: invoke('git:discard'),
    commit: invoke('git:commit'),
    branches: invoke('git:branches'),
    checkout: invoke('git:checkout'),
    pull: invoke('git:pull'),
    push: invoke('git:push'),
    fetch: invoke('git:fetch'),
    init: invoke('git:init'),
    log: invoke('git:log')
  },

  // language servers (IntelliSense)
  lsp: {
    ensure: invoke('lsp:ensure'),
    request: invoke('lsp:request'),
    notify: (key, method, params) => ipcRenderer.send('lsp:notify', key, method, params),
    cancel: (key, method) => ipcRenderer.send('lsp:cancel', key, method),
    reply: (fid, result) => ipcRenderer.send('lsp:reply', fid, result),
    stopAll: invoke('lsp:stopAll'),
    restart: invoke('lsp:restart'),
    install: invoke('lsp:install'),
    list: invoke('lsp:list'),
    running: invoke('lsp:running')
  },

  // debugger (Debug Adapter Protocol)
  dap: {
    start: invoke('dap:start'),
    send: (id, msg) => ipcRenderer.send('dap:send', id, msg),
    kill: invoke('dap:kill'),
    resolve: invoke('dap:resolve'),
    install: invoke('dap:install')
  },
  capture: invoke('proc:capture'),

  // solutions, projects, dotnet templates, NuGet
  sln: {
    find: invoke('sln:find'),
    load: invoke('sln:load'),
    projectInfo: invoke('proj:info'),
    addProject: invoke('sln:addProject'),
    removeProject: invoke('sln:removeProject'),
    addRef: invoke('proj:addRef'),
    removeRef: invoke('proj:removeRef'),
    sdks: invoke('dotnet:sdks'),
    templates: invoke('dotnet:templates'),
    dotnet: invoke('dotnet:run'),
    props: invoke('proj:props'),
    setProps: invoke('proj:setProps'),
    newKey: invoke('proj:newKey'),
    addResources: invoke('proj:addResources'),
    exclude: invoke('proj:exclude'),
    sharedItem: invoke('proj:sharedItem'),
    sharedRef: invoke('proj:sharedRef'),
    newShared: invoke('sln:newShared'),
    rename: invoke('proj:rename'),
    userSecrets: invoke('proj:userSecrets'),
    writeFilter: invoke('sln:writeFilter'),
    saveConfig: invoke('sln:saveConfig')
  },
  nuget: {
    search: invoke('nuget:search'),
    versions: invoke('nuget:versions'),
    latest: invoke('nuget:latest'),
    install: invoke('nuget:install'),
    uninstall: invoke('nuget:uninstall'),
    resetFeed: invoke('nuget:resetFeed')
  },
  openFilteredDialog: invoke('dialog:openFiltered'),
  exists: invoke('fs:exists'),
  projectsDir: invoke('app:projectsDir'),
  openExternal: invoke('app:openExternal'),
  // .http / .rest files
  httpSend: invoke('http:send'),
  httpCancel: invoke('http:cancel'),
  processEnv: invoke('http:processEnv'),
  spell: { check: invoke('spell:check'), suggest: invoke('spell:suggest'), add: invoke('spell:add'), userWords: invoke('spell:userWords') },
  endpoints: invoke('endpoints:scan'),
  ai: { chat: invoke('ai:chat'), turn: invoke('ai:turn'), stop: invoke('ai:stop'), setKey: invoke('ai:setKey'), status: invoke('ai:status'), models: invoke('ai:models'), detectLocal: invoke('ai:detectLocal'), pull: invoke('ai:pull') },
  docker: { list: invoke('docker:list'), action: invoke('docker:action'), logs: invoke('docker:logs'), inspect: invoke('docker:inspect'), path: invoke('docker:path') },
  db: { schema: invoke('db:schema'), query: invoke('db:query'), create: invoke('db:create'), connect: invoke('db:connect'), apply: invoke('db:apply'), preview: invoke('db:preview'), forget: invoke('db:forget'), parse: invoke('db:parse'), withDatabase: invoke('db:withDatabase'), pg: invoke('db:pg') },
  nodeheap: { env: invoke('nodeheap:env') },
  compose: { find: invoke('compose:find'), config: invoke('compose:config'), up: invoke('compose:up'), exec: invoke('compose:exec'), down: invoke('compose:down'), saveProfile: invoke('compose:saveProfile'), deleteProfile: invoke('compose:deleteProfile') },
  ctdbg: { prepare: invoke('ctdbg:prepare'), stop: invoke('ctdbg:stop'), browserUrl: invoke('ctdbg:browserUrl') },
  remote: { connect: invoke('remote:connect'), ensure: invoke('remote:ensure'), trustHost: invoke('remote:trustHost'), disconnect: invoke('remote:disconnect'), hosts: invoke('remote:hosts'), forgetPassword: invoke('remote:forgetPassword'), forward: invoke('remote:forward'), unforward: invoke('remote:unforward'), forwards: invoke('remote:forwards'), debugger: invoke('remote:debugger') },
  cpub: { publish: invoke('cpub:publish'), dockerfile: invoke('cpub:dockerfile'), validate: invoke('cpub:validate') },
  azure: { parseSettings: invoke('azure:parseSettings'), setPassword: invoke('azure:setPassword'), hasPassword: invoke('azure:hasPassword'), deploy: invoke('azure:deploy') },
  mcpc: { list: invoke('mcpc:list'), call: invoke('mcpc:call'), stop: invoke('mcpc:stop'), signIn: invoke('mcpc:signIn'), signOut: invoke('mcpc:signOut') },
  sync: { upload: invoke('sync:upload'), download: invoke('sync:download') },
  history: { record: invoke('history:record'), list: invoke('history:list'), read: invoke('history:read') },
  trust: { get: invoke('trust:get'), set: invoke('trust:set'), list: invoke('trust:list') },
  mcp: { start: invoke('mcp:start'), stop: invoke('mcp:stop'), status: invoke('mcp:status'), folder: invoke('mcp:folder'), result: invoke('mcp:result') },
  agents: { list: invoke('agents:list'), create: invoke('agents:create'), approvePlan: invoke('agents:approvePlan'), revisePlan: invoke('agents:revisePlan'), followUp: invoke('agents:followUp'), answer: invoke('agents:answer'), stop: invoke('agents:stop'), files: invoke('agents:files'), fileDiff: invoke('agents:fileDiff'), apply: invoke('agents:apply'), discard: invoke('agents:discard'), remove: invoke('agents:remove'), shot: invoke('agents:shot'), showBrowser: invoke('agents:showBrowser') },
  notebook: { start: invoke('notebook:start'), exec: invoke('notebook:exec'), interrupt: invoke('notebook:interrupt'), stop: invoke('notebook:stop') },
  aiclis: { detect: invoke('aiclis:detect'), launch: invoke('aiclis:launch'), connect: invoke('aiclis:connect'), openIn: invoke('aiclis:openIn') },
  android: { sdk: invoke('android:sdk'), project: invoke('android:project'), devices: invoke('android:devices'), avds: invoke('android:avds'), startAvd: invoke('android:startAvd'), createAvd: invoke('android:createAvd'), apks: invoke('android:apks'), analyze: invoke('android:analyze'), createKeystore: invoke('android:createKeystore'), wrapper: invoke('android:wrapper'), adb: invoke('android:adb'), logcat: invoke('android:logcat') },
  andt: { tasks: invoke('andt:tasks'), lintReport: invoke('andt:lintReport'), quickLint: invoke('andt:quickLint'), strings: invoke('andt:strings'), setString: invoke('andt:setString'), removeKey: invoke('andt:removeKey'), addLocale: invoke('andt:addLocale'), resources: invoke('andt:resources'), ls: invoke('andt:ls'), pull: invoke('andt:pull'), push: invoke('andt:push'), shell: invoke('andt:shell'), appDatabases: invoke('andt:appDatabases'), pullDb: invoke('andt:pullDb'), pushDb: invoke('andt:pushDb') },
  wsl: { distros: invoke('wsl:distros'), prepare: invoke('wsl:prepare') },
  classview: { project: invoke('classview:project') },
  connsvc: { catalog: invoke('connsvc:catalog'), list: invoke('connsvc:list'), add: invoke('connsvc:add'), remove: invoke('connsvc:remove'), test: invoke('connsvc:test'), containerArgs: invoke('connsvc:containerArgs') },
  devc: { configs: invoke('devc:configs'), read: invoke('devc:read'), find: invoke('devc:find'), up: invoke('devc:up'), down: invoke('devc:down'), command: invoke('devc:command'), exec: invoke('devc:exec'), dockerPath: invoke('devc:dockerPath'), debugger: invoke('devc:debugger') },
  msbuild: invoke('msbuild:evaluate'),
  themes: { search: invoke('themes:search'), install: invoke('themes:install'), list: invoke('themes:list'), remove: invoke('themes:remove') },
  ilspy: { types: invoke('ilspy:types'), decompile: invoke('ilspy:decompile') },
  ef: { migrations: invoke('ef:migrations'), run: invoke('ef:run') },

  // app shell: command-line open, logs, About, updates
  app: {
    ready: () => ipcRenderer.send('app:rendererReady'),
    launchPath: invoke('app:launchPath'),
    windowInfo: invoke('app:windowInfo'),
    setFolder: (folder) => ipcRenderer.send('app:folder', folder),
    folderOpenElsewhere: invoke('app:folderOpenElsewhere'),
    newWindow: invoke('app:newWindow'),
    command: (cmd) => ipcRenderer.send('app:command', cmd),
    info: invoke('app:info'),
    openLogs: invoke('app:openLogs'),
    logError: (msg) => ipcRenderer.send('log:renderer', 'error', String(msg).slice(0, 4000))
  },
  update: {
    check: invoke('update:check'),
    download: invoke('update:download'),
    install: invoke('update:install'),
    state: invoke('update:state')
  },
  // extensions
  ext: {
    list: invoke('ext:list'),
    samples: invoke('ext:samples'),
    installSample: invoke('ext:installSample'),
    installFolder: invoke('ext:installFolder'),
    uninstall: invoke('ext:uninstall'),
    setEnabled: invoke('ext:setEnabled'),
    openFolder: invoke('ext:openFolder'),
    dir: invoke('ext:dir')
  },

  // Test Explorer
  tests: {
    scan: invoke('tests:scan'),
    scanText: invoke('tests:scanText'), scanOther: invoke('tests:scanOther'),
    run: invoke('tests:run'),
    cancel: invoke('tests:cancel')
  },
  prof: { prepare: invoke('prof:prepare'), beforeStop: invoke('prof:beforeStop'), finish: invoke('prof:finish'), findMethod: invoke('prof:findMethod'), findType: invoke('prof:findType'), heapSnapshot: invoke('prof:heapSnapshot'), heapPaths: invoke('prof:heapPaths'), heapRefs: invoke('prof:heapRefs') },
  diag: {
    start: invoke('diag:start'),
    stop: invoke('diag:stop'),
    setPid: invoke('diag:setPid')
  },
  wi: {
    info: invoke('wi:info'),
    list: invoke('wi:list'),
    get: invoke('wi:get'),
    types: invoke('wi:types'),
    create: invoke('wi:create'),
    setState: invoke('wi:setState'),
    assignToMe: invoke('wi:assignToMe'),
    comment: invoke('wi:comment'),
    createBranch: invoke('wi:createBranch')
  },
  pr: {
    remote: invoke('pr:remote'),
    list: invoke('pr:list'),
    get: invoke('pr:get'),
    commits: invoke('pr:commits'),
    conversation: invoke('pr:conversation'),
    files: invoke('pr:files'),
    fileAt: invoke('pr:fileAt'),
    comment: invoke('pr:comment'),
    review: invoke('pr:review'),
    merge: invoke('pr:merge'),
    setState: invoke('pr:setState'),
    checkout: invoke('pr:checkout'),
    createInfo: invoke('pr:createInfo'),
    create: invoke('pr:create'),
    accounts: invoke('pr:accounts'),
    signIn: invoke('pr:signIn'),
    signOut: invoke('pr:signOut')
  },
  gitmerge: {
    info: invoke('gitmerge:info'),
    resolve: invoke('gitmerge:resolve'),
    control: invoke('gitmerge:control'),
    stashList: invoke('gitmerge:stashList'),
    stashFiles: invoke('gitmerge:stashFiles'),
    stashFile: invoke('gitmerge:stashFile'),
    stash: invoke('gitmerge:stash')
  },
  githist: {
    log: invoke('githist:log'),
    refs: invoke('githist:refs'),
    details: invoke('githist:details'),
    fileAt: invoke('githist:fileAt'),
    blame: invoke('githist:blame'),
    op: invoke('githist:op')
  },
  coverage: {
    load: invoke('coverage:load'),
    summarize: invoke('coverage:summarize')
  },

  keymap: invoke('menu:keymap'),
  toggleDevTools: () => ipcRenderer.send('app:devtools'),

  // workspace
  ws: {
    listFiles: invoke('ws:listFiles'),
    watch: invoke('ws:watch'),
    stat: invoke('ws:stat')
  },

  on: (channel, fn) => {
    const allowed = ['menu', 'proc:data', 'proc:exit', 'app:beforeClose', 'term:data', 'term:exit', 'fs:changed', 'settings:changed', 'lsp:state', 'lsp:notification', 'lsp:serverRequest', 'lsp:log', 'dap:message', 'dap:closed', 'dap:log', 'dap:installProgress', 'app:openPath', 'update:status', 'tests:output', 'tests:done', 'tests:debugReady', 'diag:sample', 'ai:chunk', 'ai:done', 'mcp:call', 'azure:progress', 'ctdbg:log', 'cpub:log', 'remote:closed', 'remote:log', 'android:logcat', 'ai:pullProgress', 'db:pgLog', 'notebook:out', 'agents:update', 'devc:log'];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, payload) => fn(payload));
  }
});

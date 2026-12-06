// Phase 30: debugging in a container — Dockerfile stages / EXPOSE, csproj Docker properties, container names,
// `docker port` output, launchUrl placeholders (the Docker runs themselves are in e2e30)
const test = require('node:test');
const assert = require('node:assert');
const ctd = require('../main/containerdebug');
const J = (x) => JSON.parse(JSON.stringify(x));

test('Dockerfile: stages (FROM image AS name, --platform, line continuations) and the base stage\'s EXPOSE', () => {
  const vs = `# See https://aka.ms/customizecontainer
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS base
USER $APP_UID
WORKDIR /app
EXPOSE 8080
EXPOSE 8081

FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:8.0 AS build
EXPOSE 9999
RUN dotnet restore \\
    "./Shop/Shop.csproj"

FROM base AS final
ENTRYPOINT ["dotnet", "Shop.dll"]`;
  assert.deepStrictEqual(J(ctd.parseDockerfile(vs)), {
    stages: [{ image: 'mcr.microsoft.com/dotnet/aspnet:8.0', name: 'base' }, { image: 'mcr.microsoft.com/dotnet/sdk:8.0', name: 'build' }, { image: 'base', name: 'final' }],
    expose: [8080, 8081]
  });
  assert.deepStrictEqual(J(ctd.parseDockerfile('from node:20\nexpose 3000/tcp 9229\nCMD ["node"]')), { stages: [{ image: 'node:20', name: null }], expose: [3000, 9229] });
  assert.deepStrictEqual(J(ctd.parseDockerfile('EXPOSE 80\n# nothing')), { stages: [], expose: [] });
});

test('csproj Docker properties, container names', () => {
  assert.deepStrictEqual(ctd.dockerProps('<Project><PropertyGroup><DockerfileContext>..\\..</DockerfileContext><DockerfileFile>docker/Api.Dockerfile</DockerfileFile><DockerfileTag>shop/api:dev</DockerfileTag></PropertyGroup></Project>'), { file: 'docker/Api.Dockerfile', context: '..\\..', tag: 'shop/api:dev', mode: '' });
  assert.deepStrictEqual(ctd.dockerProps('<Project/>'), { file: '', context: '', tag: '', mode: '' });
  assert.strictEqual(ctd.containerName('Shop.Api'), 'shop.api-nova-dev');
  assert.strictEqual(ctd.containerName('_My Web+App'), 'my-web-app-nova-dev');
});

test('docker port output -> mapped ports (IPv4 and IPv6 lines once)', () => {
  assert.deepStrictEqual(ctd.parsePorts('8080/tcp -> 0.0.0.0:32768\n8080/tcp -> [::]:32768\n8081/tcp -> 0.0.0.0:32769\n53/udp -> 0.0.0.0:5353\n'), [{ container: 8080, host: 32768 }, { container: 8081, host: 32769 }]);
  assert.deepStrictEqual(ctd.parsePorts(''), []);
});

test('launchUrl placeholders on the mapped port; no browser unless launchBrowser', () => {
  assert.strictEqual(ctd.browserUrl({ launchBrowser: true, launchUrl: '{Scheme}://{ServiceHost}:{ServicePort}/swagger' }, 32768), 'http://localhost:32768/swagger');
  assert.strictEqual(ctd.browserUrl({ launchBrowser: true }, 32768), 'http://localhost:32768');
  assert.strictEqual(ctd.browserUrl({ launchBrowser: true, launchUrl: 'weatherforecast' }, 5000), 'http://localhost:5000/weatherforecast');
  assert.strictEqual(ctd.browserUrl({ launchBrowser: false }, 32768), null);
  assert.strictEqual(ctd.browserUrl({ launchBrowser: true }, null), null);
});

test('the debugger to mount: the local one on Linux x64, else a Linux build in debuggers/', async () => {
  if (process.platform === 'linux' && process.arch === 'x64') assert.strictEqual(await ctd.linuxDebuggerDir({ localDebugger: '/x/netcoredbg/netcoredbg', debuggersDir: '/tmp/none', arch: 'amd64' }), '/x/netcoredbg');
});

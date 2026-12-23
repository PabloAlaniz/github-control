import { describe, it, expect } from 'vitest';
import { directRequirements, majorOf, findManifests, parseManifest, pythonModulesAt, readRequirements } from '@back/lib/signals/manifests';
import { refreshRuntimes, runtimeRelease, runtimeStatus, dedupeRuntimes } from '@back/lib/signals/runtimes';

const names = (r: ReturnType<typeof parseManifest>) => r.dependencies.map(d => `${d.name}@${d.version}:${d.scope}`);

describe('majorOf', () => {
  it('extracts a comparable major', () => {
    expect(majorOf('^18.2.0')).toBe('18');
    expect(majorOf('~0.4.1')).toBe('0.4');
    expect(majorOf('>=3.9,<4')).toBe('3');
    expect(majorOf('v1.9.1')).toBe('1');
    expect(majorOf('0')).toBe('0');
    expect(majorOf('latest')).toBeNull();
    expect(majorOf('')).toBeNull();
  });
});

describe('findManifests', () => {
  it('finds supported manifests, shallowest first, skipping vendored dirs', () => {
    const found = findManifests([
      'packages/api/package.json', 'package.json', 'node_modules/x/package.json', 'README.md',
      'requirements-dev.txt', 'go.mod', 'vendor/y/go.mod', 'a/b/c/d/package.json', '.nvmrc',
      'examples/demo/Cargo.toml', 'crates/core/Cargo.toml', 'pyproject.toml', '.python-version',
    ]);
    expect(findManifests(['Gemfile', 'Gemfile.lock', 'pom.xml', 'app/build.gradle.kts', 'build.gradle', 'src/Api/Api.csproj', 'Directory.Packages.props', 'settings.gradle', 'Api.sln']))
      .toEqual(['build.gradle', 'Directory.Packages.props', 'Gemfile', 'pom.xml', 'app/build.gradle.kts', 'src/Api/Api.csproj']);
    expect(found).toEqual([
      '.nvmrc', '.python-version', 'go.mod', 'package.json', 'pyproject.toml', 'requirements-dev.txt',
      'crates/core/Cargo.toml', 'packages/api/package.json',
    ]);
  });

  it('caps the number of manifests', () => {
    const paths = Array.from({ length: 30 }, (_, i) => `pkg${i}/package.json`);
    expect(findManifests(paths)).toHaveLength(12);
    expect(findManifests(paths, 3)).toHaveLength(3);
  });
});

describe('parseManifest', () => {
  it('ignores unsupported files', () => {
    expect(parseManifest('README.md', '# hi')).toEqual({ dependencies: [], runtimes: [] });
  });

  it('parses package.json dependencies and node engine', () => {
    const result = parseManifest('web/package.json', JSON.stringify({
      dependencies: { react: '^18.2.0', local: { path: '../x' } },
      devDependencies: { vitest: '~1.6.0' },
      peerDependencies: { ignored: '1' },
      engines: { node: '>=20' },
    }));
    expect(names(result)).toEqual(['react@^18.2.0:prod', 'vitest@~1.6.0:dev']);
    expect(result.dependencies[0]).toMatchObject({ ecosystem: 'npm', major: '18', manifest: 'web/package.json' });
    expect(result.runtimes).toEqual([{ name: 'node', version: '>=20', source: 'web/package.json' }]);
  });

  it('reads the version volta pins as the one that runs, and the toolchain of go.mod', () => {
    expect(parseManifest('package.json', JSON.stringify({ engines: { node: '>=18' }, volta: { node: '22.4.1', npm: '10.8.0' } })).runtimes).toEqual([
      { name: 'node', version: '>=18', source: 'package.json' },
      { name: 'node', version: '22.4.1', source: 'package.json', role: 'runs' },
    ]);
    expect(parseManifest('go.mod', 'module x\n\ngo 1.21\n\ntoolchain go1.23.4\n').runtimes).toEqual([
      { name: 'go', version: '1.21', source: 'go.mod' },
      { name: 'go', version: '1.23.4', source: 'go.mod', role: 'runs' },
    ]);
  });

  it('tolerates invalid or minimal package.json', () => {
    expect(parseManifest('package.json', '{nope')).toEqual({ dependencies: [], runtimes: [] });
    expect(parseManifest('package.json', '{}')).toEqual({ dependencies: [], runtimes: [] });
    expect(parseManifest('package.json', 'null')).toEqual({ dependencies: [], runtimes: [] });
  });

  it('parses requirements files', () => {
    const result = parseManifest('requirements.txt', [
      '# comment', '', 'Django==4.2.1', 'requests[socks]>=2.31  # inline', 'uvicorn',
      '-r base.txt', '-e .', 'git+https://example.com/x.git', 'pytest ; python_version > "3.8"',
    ].join('\n'));
    expect(names(result)).toEqual(['django@==4.2.1:prod', 'requests@>=2.31:prod', 'uvicorn@*:prod', 'pytest@*:prod']);
    expect(parseManifest('requirements-dev.txt', 'ruff==0.4').dependencies[0].scope).toBe('dev');
  });

  it('parses pyproject.toml (PEP 621)', () => {
    const result = parseManifest('pyproject.toml', `
[project]
name = "app"
requires-python = ">=3.11"
dependencies = [
  "fastapi>=0.110",
  "pydantic[email]~=2.6; python_version > '3.8'",
]

[project.optional-dependencies]
dev = ["pytest>=8", "ruff"]

[tool.ruff]
line-length = 100
`);
    expect(names(result)).toEqual(['fastapi@>=0.110:prod', 'pydantic@~=2.6:prod', 'pytest@>=8:dev', 'ruff@*:dev']);
    expect(result.runtimes).toEqual([{ name: 'python', version: '>=3.11', source: 'pyproject.toml' }]);
  });

  it('parses pyproject.toml (Poetry)', () => {
    const result = parseManifest('pyproject.toml', `
[tool.poetry.dependencies]
python = "^3.10"
httpx = "^0.27"
sqlalchemy = { version = "^2.0", extras = ["asyncio"] }
local = { path = "../local" }

[tool.poetry.group.dev.dependencies]
pytest = "^8.0"

[tool.poetry.dev-dependencies]
black = "*"
`);
    expect(names(result)).toEqual([
      'httpx@^0.27:prod', 'sqlalchemy@^2.0:prod', 'local@*:prod', 'pytest@^8.0:dev', 'black@*:dev',
    ]);
    expect(result.runtimes[0]).toMatchObject({ name: 'python', version: '^3.10' });
  });

  it('names the package a pyproject.toml publishes', () => {
    expect(parseManifest('pyproject.toml', '[project]\nname = "acme-toolkit-lib"\ndependencies = ["httpx"]\n').project).toEqual({ ecosystem: 'pypi', name: 'acme-toolkit-lib' });
    expect(parseManifest('pyproject.toml', '[tool.poetry]\nname = "acme_core"\n').project).toEqual({ ecosystem: 'pypi', name: 'acme_core' });
    // A name elsewhere in the file is not the project's.
    expect(parseManifest('pyproject.toml', '[tool.ruff]\nname = "x"\n[project]\ndependencies = []\n').project).toBeUndefined();
    expect(parseManifest('package.json', '{"name":"web"}').project).toBeUndefined();
  });

  it('does not take a package a compiled file gets from a URL for one the project asked for, nor what only it requires', () => {
    const text = [
      '# This file is autogenerated by pip-compile', '-e ./local', '    # via -r requirements.in',
      'click @ https://files.example.org/click-8.1.7-py3-none-any.whl', '    # via -r requirements.in',
      'flask==3.1.0', '    # via -r requirements.in', 'six==1.17.0', '    # via click',
      'git+https://example.org/acme/tool.git#egg=acme_tool', 'wrapt==1.16.0', '    # via acme-tool',
    ].join('\n');
    expect(readRequirements(text).unlisted).toEqual(['click', 'acme_tool']);
    expect(names(parseManifest('requirements.txt', text))).toEqual(['flask@==3.1.0:prod']);
  });

  it('reads from the tree the modules a Python project is imported as', () => {
    const tree = [
      'pyproject.toml', 'setup.py', 'conftest.py', 'README.md',
      'acme_toolkit/__init__.py', 'acme_toolkit/utils/__init__.py', 'acme_toolkit/cli.py',
      'tests/__init__.py', 'docs/__init__.py', 'scripts/release.py', 'notes/todo.py',
      'src/Acme_Core/__init__.py', 'src/single.py', 'src/data/readme.txt',
      'libs/other/pyproject.toml', 'libs/other/other_pkg/__init__.py', 'libs/other/src/other_extra/__init__.py',
    ];
    expect(pythonModulesAt(tree, 'pyproject.toml')).toEqual(['acme_core', 'acme_toolkit', 'single']);
    expect(pythonModulesAt(tree, 'libs/other/pyproject.toml')).toEqual(['other_extra', 'other_pkg']);
    expect(pythonModulesAt(['pyproject.toml', 'main.py'], 'pyproject.toml')).toEqual([]);
  });

  it('leaves out the folders that are not the package: tests, tooling, build output, a src that is the application', () => {
    const noise = ['e2e', 'integration_tests', 'test_utils', 'config', 'docker', 'vendor', 'build', 'tasks', 'migrations'].map((folder) => `${folder}/__init__.py`);
    expect(pythonModulesAt(['pyproject.toml', 'acme/__init__.py', ...noise], 'pyproject.toml')).toEqual(['acme']);
    expect(pythonModulesAt(['pyproject.toml', 'src/conftest.py', 'src/acme.py'], 'pyproject.toml')).toEqual(['acme']);
    // `src/__init__.py`: the code is imported as `src`, which is nobody's package.
    expect(pythonModulesAt(['pyproject.toml', 'src/__init__.py', 'src/api/__init__.py', 'src/main.py'], 'pyproject.toml')).toEqual([]);
  });

  it('finds the module the name of the project says, in a namespace or in a single file', () => {
    // A namespace other projects share: the project is its part of it, with or without an `__init__.py` above.
    expect(pythonModulesAt(['pyproject.toml', 'src/acme/toolkit/__init__.py'], 'pyproject.toml', 'acme-toolkit')).toEqual(['acme.toolkit']);
    expect(pythonModulesAt(['pyproject.toml', 'src/acme/__init__.py', 'src/acme/toolkit/__init__.py'], 'pyproject.toml', 'Acme.Toolkit')).toEqual(['acme.toolkit']);
    expect(pythonModulesAt(['pyproject.toml', 'acme/toolkit_lib/__init__.py'], 'pyproject.toml', 'acme-toolkit-lib')).toEqual(['acme.toolkit_lib']);
    expect(pythonModulesAt(['pyproject.toml', 'acme_toolkit.py', 'helpers.py'], 'pyproject.toml', 'acme-toolkit')).toEqual(['acme_toolkit']);
    // Another name: what is there is all there is to go by.
    expect(pythonModulesAt(['pyproject.toml', 'src/acme/__init__.py', 'src/acme/toolkit/__init__.py'], 'pyproject.toml', 'something-else')).toEqual(['acme']);
  });

  it('parses go.mod, skipping indirect requirements', () => {
    const result = parseManifest('go.mod', `
module example.com/app

go 1.22.3

require github.com/single/dep v1.0.0

require (
	github.com/gin-gonic/gin v1.9.1
	golang.org/x/text v0.14.0 // indirect
)

replace example.com/x => ../x
`);
    expect(names(result)).toEqual(['github.com/single/dep@v1.0.0:prod', 'github.com/gin-gonic/gin@v1.9.1:prod']);
    expect(result.runtimes).toEqual([{ name: 'go', version: '1.22.3', source: 'go.mod' }]);
  });

  it('parses a Gemfile, with groups as dev', () => {
    const gemfile = `source 'https://rubygems.org'
ruby '3.3.0'
gem 'rails', '~> 7.1.3'   # the framework
gem "pg"
gem 'bootsnap', require: false
gem 'rubocop', '1.60.0', group: :development
gem 'faker', groups: [:development, :test]
group :development, :test do
  gem 'rspec-rails', '~> 6.1'
  platforms :mri do
    gem 'byebug'
  end
end
group :production do
  gem 'puma', '>= 6'
end
gem 'sidekiq'
`;
    const r = parseManifest('Gemfile', gemfile);
    expect(names(r)).toEqual([
      'rails@~> 7.1.3:prod', 'pg@*:prod', 'bootsnap@*:prod', 'rubocop@1.60.0:dev', 'faker@*:dev',
      'rspec-rails@~> 6.1:dev', 'byebug@*:dev', 'puma@>= 6:prod', 'sidekiq@*:prod',
    ]);
    expect(r.dependencies[0]).toMatchObject({ ecosystem: 'rubygems', major: '7', manifest: 'Gemfile' });
  });

  it('parses pom.xml, resolving properties and leaving out managed and plugin dependencies', () => {
    const pom = `<project>
  <properties><jackson.version>2.17.1</jackson.version></properties>
  <dependencyManagement><dependencies>
    <dependency><groupId>org.managed</groupId><artifactId>bom</artifactId><version>1.0</version></dependency>
  </dependencies></dependencyManagement>
  <dependencies>
    <!-- <dependency><groupId>old</groupId><artifactId>gone</artifactId></dependency> -->
    <dependency>
      <groupId>com.fasterxml.jackson.core</groupId>
      <artifactId>jackson-databind</artifactId>
      <version>\${jackson.version}</version>
    </dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.10.2</version><scope>test</scope></dependency>
    <dependency><groupId>x</groupId><artifactId>y</artifactId><version>\${unknown}</version></dependency>
    <dependency><artifactId>no-group</artifactId></dependency>
  </dependencies>
  <build><plugins><plugin><dependencies>
    <dependency><groupId>org.plugin</groupId><artifactId>dep</artifactId><version>3.0</version></dependency>
  </dependencies></plugin></plugins></build>
</project>`;
    const r = parseManifest('services/api/pom.xml', pom);
    expect(names(r)).toEqual([
      'com.fasterxml.jackson.core:jackson-databind@2.17.1:prod', 'org.springframework.boot:spring-boot-starter-web@*:prod',
      'org.junit.jupiter:junit-jupiter@5.10.2:dev', 'x:y@${unknown}:prod',
    ]);
    expect(r.dependencies[0].ecosystem).toBe('maven');
  });

  it('parses Gradle build files, Groovy and Kotlin', () => {
    const groovy = `plugins { id 'java' }
dependencies {
    implementation 'org.springframework.boot:spring-boot-starter-web:3.3.0'
    api "com.google.guava:guava:33.2.1-jre"
    implementation platform('org.springframework.cloud:spring-cloud-dependencies:2023.0.2')
    runtimeOnly 'org.postgresql:postgresql'
    testImplementation 'org.junit.jupiter:junit-jupiter:5.10.2'
    implementation project(':core')
    classpath 'not.a:dependency:1.0'
}`;
    expect(names(parseManifest('build.gradle', groovy))).toEqual([
      'org.springframework.boot:spring-boot-starter-web@3.3.0:prod', 'com.google.guava:guava@33.2.1-jre:prod',
      'org.springframework.cloud:spring-cloud-dependencies@2023.0.2:prod', 'org.postgresql:postgresql@*:prod',
      'org.junit.jupiter:junit-jupiter@5.10.2:dev',
    ]);
    const kotlin = `dependencies {
    implementation("io.ktor:ktor-server-core:2.3.11")
    androidTestImplementation("androidx.test:runner:1.5.2")
    ksp("com.google.dagger:hilt-compiler:2.51")
}`;
    expect(names(parseManifest('app/build.gradle.kts', kotlin))).toEqual([
      'io.ktor:ktor-server-core@2.3.11:prod', 'androidx.test:runner@1.5.2:dev', 'com.google.dagger:hilt-compiler@2.51:prod',
    ]);
  });

  it('parses .NET project files and central package versions', () => {
    const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageReference Include="Serilog"><Version>4.0.0</Version></PackageReference>
    <PackageReference Include="Central.Only" />
    <!-- <PackageReference Include="Gone" Version="1.0.0" /> -->
    <PackageReference Update="Newtonsoft.Json" Version="12.0.0" />
    <ProjectReference Include="..\\Core\\Core.csproj" />
  </ItemGroup>
</Project>`;
    const r = parseManifest('src/Api/Api.csproj', csproj);
    expect(names(r)).toEqual(['Newtonsoft.Json@13.0.3:prod', 'Serilog@4.0.0:prod', 'Central.Only@*:prod']);
    expect(r.dependencies[0]).toMatchObject({ ecosystem: 'nuget', major: '13' });
    expect(names(parseManifest('Directory.Packages.props', '<Project><ItemGroup><PackageVersion Include="Polly" Version="8.4.0" /></ItemGroup></Project>')))
      .toEqual(['Polly@8.4.0:prod']);
    expect(names(parseManifest('Lib.fsproj', '<Project />'))).toEqual([]);
  });

  it('parses composer.json, leaving out what is not a package', () => {
    const result = parseManifest('composer.json', JSON.stringify({
      name: 'acme/shop',
      require: {
        php: '^8.2', 'ext-json': '*', 'lib-curl': '*', 'composer-runtime-api': '^2.2',
        'laravel/framework': '^10.10', 'Acme/Money': '~2.1 || ^3.0', 'acme/theme': 'dev-release-2', 'acme/broken': { version: '1' },
      },
      'require-dev': { 'phpunit/phpunit': '^10.1' },
    }));
    // Composer names are the same whatever their case.
    expect(names(result)).toEqual(['laravel/framework@^10.10:prod', 'acme/money@~2.1 || ^3.0:prod', 'acme/theme@dev-release-2:prod', 'phpunit/phpunit@^10.1:dev']);
    // A branch is not a version, whatever digits its name has.
    expect(result.dependencies.map((d) => [d.ecosystem, d.major])).toEqual([['composer', '10'], ['composer', '2'], ['composer', null], ['composer', '10']]);
    // PHP writes an empty object as an empty list.
    expect(names(parseManifest('composer.json', '{"require": []}'))).toEqual([]);
    expect(names(parseManifest('composer.json', '{'))).toEqual([]);
    expect(findManifests(['composer.json', 'composer.lock', 'vendor/acme/money/composer.json', 'plugins/a/composer.json'])).toEqual(['composer.json', 'plugins/a/composer.json']);
  });

  it('reads from composer.json the PHP the project supports, and the one it says it is deployed on', () => {
    expect(parseManifest('composer.json', JSON.stringify({ require: { php: '^8.1' }, config: { platform: { php: '8.2.10' } } })).runtimes).toEqual([
      { name: 'php', version: '^8.1', source: 'composer.json' }, { name: 'php', version: '8.2.10', source: 'composer.json', role: 'runs' },
    ]);
    // `false` hides the platform's PHP from Composer: no version.
    expect(parseManifest('composer.json', '{"require": {"acme/http": "*"}, "config": {"platform": {"php": false}}}').runtimes).toEqual([]);
  });

  it('parses Cargo.toml', () => {
    const result = parseManifest('Cargo.toml', `
[package]
name = "tool"
version = "0.1.0"

[dependencies]
serde = { version = "1.0", features = ["derive"] }
tokio = "1"
local = { path = "../local" }

[dev-dependencies]
insta = "1.38"

[build-dependencies]
cc = "1"
`);
    expect(names(result)).toEqual(['serde@1.0:prod', 'tokio@1:prod', 'local@*:prod', 'insta@1.38:dev', 'cc@1:dev']);
    expect(result.dependencies.every(d => d.ecosystem === 'cargo')).toBe(true);
  });

  it('parses runtime version files', () => {
    expect(parseManifest('.nvmrc', 'v20.11.0\n').runtimes).toEqual([{ name: 'node', version: 'v20.11.0', source: '.nvmrc', role: 'runs' }]);
    expect(parseManifest('.node-version', '# pin\n22\n').runtimes[0].version).toBe('22');
    expect(parseManifest('.python-version', '3.12.2').runtimes[0]).toMatchObject({ name: 'python', version: '3.12.2' });
    expect(parseManifest('.php-version', '8.3\n').runtimes).toEqual([{ name: 'php', version: '8.3', source: '.php-version', role: 'runs' }]);
    expect(parseManifest('.nvmrc', '\n').runtimes).toEqual([]);
  });
});

describe('compiled requirements files', () => {
  const pipCompile = `#
# This file is autogenerated by pip-compile with Python 3.12
# by the following command:
#
#    pip-compile --generate-hashes requirements.in
#
certifi==2024.8.30 \\
    --hash=sha256:922820b53db7a7257ffbda3f597266d435245903d80737e34f8a45ff3e3230d8 \\
    --hash=sha256:bec941d2aa8195e248a60b31ff9f0558284cf01a52591ceda73ea9afffd69fd9
    # via requests
flask[async]==3.0.3 \\
    --hash=sha256:34e815dfaa43340d1d15a5c3a02b8476004037eb4840b34910c6e21679d288f3
    # via -r requirements.in
idna==3.10
    # via
    #   -c constraints.txt
    #   requests
requests==2.32.3
    # via
    #   -r requirements.in
    #   flask
typing-extensions==4.12.2 ; python_version < "3.13"
    # via setuptools

# The following packages are considered to be unsafe in a requirements file:
# setuptools
`;

  it('reads each requirement with what asked for it, hashes and line continuations aside', () => {
    const file = readRequirements(pipCompile);
    expect(file.compiled).toBe(true);
    expect(file.requirements).toEqual([
      { name: 'certifi', spec: '==2024.8.30', via: ['requests'] },
      { name: 'flask', spec: '==3.0.3', via: ['-r requirements.in'] },
      { name: 'idna', spec: '==3.10', via: ['-c constraints.txt', 'requests'] },
      { name: 'requests', spec: '==2.32.3', via: ['-r requirements.in', 'flask'] },
      { name: 'typing-extensions', spec: '==4.12.2', via: ['setuptools'] },
    ]);
  });

  it('declares only what the project asked for, not what its dependencies brought', () => {
    expect(names(parseManifest('requirements.txt', pipCompile))).toEqual(['flask@==3.0.3:prod', 'requests@==2.32.3:prod']);
  });

  it('reads the annotations uv writes, on their own lines or next to the requirement', () => {
    const uv = `# This file was autogenerated by uv via the following command:
#    uv pip compile pyproject.toml -o requirements.txt
anyio==4.6.0
    # via httpx
httpx==0.27.2
    # via my-app (pyproject.toml)
sniffio==1.3.1
    # via anyio
`;
    expect(names(parseManifest('requirements.txt', uv))).toEqual(['httpx@==0.27.2:prod']);

    const exported = 'anyio==4.6.0    # via httpx\nhttpx==0.27.2    # via my_app\nh11==0.14.0  # via httpx, my-app\nsniffio==1.3.1  # pinned by hand\n';
    expect(directRequirements(readRequirements(exported)).map((requirement) => requirement.name)).toEqual(['httpx', 'h11', 'sniffio']);
  });

  it('takes every requirement as asked for when the file says nothing of where each comes from', () => {
    // A hand-written file, and a compiled one without annotations: there is no telling them apart line by line.
    expect(names(parseManifest('requirements.txt', 'flask>=3\nrequests  # http client\n'))).toEqual(['flask@>=3:prod', 'requests@*:prod']);
    const bare = '# This file is autogenerated by pip-compile with Python 3.12\ncertifi==2024.8.30\nrequests==2.32.3\n';
    expect(readRequirements(bare).compiled).toBe(true);
    expect(names(parseManifest('requirements.txt', bare))).toEqual(['certifi@==2024.8.30:prod', 'requests@==2.32.3:prod']);
  });

  it('reads the .in file and leaves aside the .txt compiled from it', () => {
    const tree = [
      'requirements.in', 'requirements.txt', 'requirements-dev.txt', 'package.json',
      'requirements/base.in', 'requirements/base.txt', 'requirements/dev.txt', 'docs/notes.txt', 'api/requirements.txt',
    ];
    expect(findManifests(tree)).toEqual([
      'package.json', 'requirements-dev.txt', 'requirements.in', 'api/requirements.txt', 'requirements/base.in', 'requirements/dev.txt',
    ]);
    expect(names(parseManifest('requirements.in', 'flask>=3\n-c constraints.txt\n'))).toEqual(['flask@>=3:prod']);
    expect(names(parseManifest('requirements/dev.in', 'pytest\n'))).toEqual(['pytest@*:dev']);
  });
});

describe('runtimes', () => {
  it('normalizes the release per runtime', () => {
    expect(runtimeRelease('node', 'v20.11.0')).toBe('20');
    expect(runtimeRelease('node', '>=18')).toBe('18');
    expect(runtimeRelease('node', 'lts/iron')).toBe('20');
    expect(runtimeRelease('node', 'lts/*')).toBeNull();
    expect(runtimeRelease('node', 'lts/unheard')).toBeNull();
    expect(runtimeRelease('python', '^3.10')).toBe('3.10');
    expect(runtimeRelease('python', '3')).toBeNull();
    expect(runtimeRelease('python', 'pypy3.9-7.3.9')).toBe('3.9');
    expect(runtimeRelease('python', '>=2.7')).toBe('2.7');
    expect(runtimeRelease('python', '1.5')).toBeNull();
    expect(runtimeRelease('go', '1.22.3')).toBe('1.22');
    expect(runtimeRelease('go', '1')).toBeNull();
  });

  it('attaches the end-of-life date when known', () => {
    expect(runtimeStatus({ name: 'node', version: '18', source: '.nvmrc' })).toMatchObject({ release: '18', newest: '18', open: false, supports: '18', eolDate: '2025-04-30', minEolDate: null });
    expect(runtimeStatus({ name: 'python', version: '3.9.1', source: 'x' }).eolDate).toBe('2025-10-31');
    expect(runtimeStatus({ name: 'node', version: '26', source: 'x' }).eolDate).toBe('2029-04-30');
    expect(runtimeStatus({ name: 'python', version: '3.15', source: 'x' }).eolDate).toBe('2031-10-31');
    expect(runtimeStatus({ name: 'node', version: '99', source: 'x' }).eolDate).toBeNull();
    expect(runtimeStatus({ name: 'node', version: 'lts/*', source: 'x' })).toMatchObject({ release: null, newest: null, open: false, supports: null, eolDate: null });
    expect(runtimeStatus({ name: 'go', version: '1.22', source: 'go.mod' })).toMatchObject({ release: '1.22', open: true, supports: '1.22+', eolDate: null });
  });

  const node = (version: string) => runtimeStatus({ name: 'node', version, source: 'package.json' });
  const python = (version: string) => runtimeStatus({ name: 'python', version, source: 'pyproject.toml' });
  const read = (status: ReturnType<typeof runtimeStatus>) => [status.supports, status.eolDate, status.minEolDate];

  it('takes a minimum version as what is supported: its end of life is not the repo\'s', () => {
    expect(read(node('>=20'))).toEqual(['20+', null, '2026-04-30']);
    expect(read(node('>= 22.13'))).toEqual(['22+', null, '2027-04-30']);
    expect(read(node('>20'))).toEqual(['21+', null, '2024-06-01']);
    expect(read(node('>20.5.0'))).toEqual(['20+', null, '2026-04-30']);
    expect(read(python('>=3.9'))).toEqual(['3.9+', null, '2025-10-31']);
    // A limit on the major version is no limit: there is no Python 4.
    expect(read(python('>=3.10,<4'))).toEqual(['3.10+', null, '2026-10-31']);
    expect(read(python('^3.12'))).toEqual(['3.12+', null, '2028-10-31']);
    expect(read(python('~=3.11'))).toEqual(['3.11+', null, '2027-10-31']);
  });

  it('dates a range by the last of its releases to reach its end of life', () => {
    expect(read(node('^18 || ^20 || ^22'))).toEqual(['18 - 22', '2027-04-30', '2025-04-30']);
    expect(read(node('>=18 <27'))).toEqual(['18 - 26', '2029-04-30', '2025-04-30']);
    expect(read(node('>=18 <21'))).toEqual(['18 - 20', '2026-04-30', '2025-04-30']);
    // 21 ended before 20 did: the range is supported for as long as any of its releases is.
    expect(read(node('>=18.0.0 <21.3.0'))).toEqual(['18 - 21', '2026-04-30', '2025-04-30']);
    expect(read(node('18 - 20'))).toEqual(['18 - 20', '2026-04-30', '2025-04-30']);
    expect(read(node('>=18 <=20'))).toEqual(['18 - 20', '2026-04-30', '2025-04-30']);
    expect(read(node('<21'))).toEqual(['20', '2026-04-30', null]);
    expect(read(python('>=3.9,<3.13'))).toEqual(['3.9 - 3.12', '2028-10-31', '2025-10-31']);
    expect(read(python('>=3.9, <=3.11, !=3.10.*'))).toEqual(['3.9 - 3.11', '2027-10-31', '2025-10-31']);
    expect(read(python('^3.9 || ^3.10'))).toEqual(['3.9+', null, '2025-10-31']);
  });

  it('takes a declaration of one release as that release, however it is written', () => {
    for (const version of ['20', 'v20.11.0', '20.x', '^20', '~20.11', '=20.1.0', '^20.0.0 || ^20.5.0']) {
      expect(read(node(version)), version).toEqual(['20', '2026-04-30', null]);
    }
    for (const version of ['3.11', '3.11.4', '==3.11.*', '~=3.11.2', '~3.11', '3.11.4/envs/app']) {
      expect(read(python(version)), version).toEqual(['3.11', '2027-10-31', null]);
    }
    expect(node('*').release).toBeNull();
    expect(node('latest').release).toBeNull();
  });

  it.each([
    // No PHP 9 to stop at: any 8.x from there on.
    ['^8.1', '8.1+'], ['>=8.1', '8.1+'], ['~8.1', '8.1+'], ['^7.2 || ^8.0', '7.2+'], ['^7.4|^8.0', '7.4+'], ['>=7.4 <9', '7.4+'], ['8.*', '8.0+'], ['>8.1', '8.1+'],
    // PHP 7 ends at 7.4, PHP 5 at 5.6.
    ['^7.2', '7.2 - 7.4'], ['~7.4', '7.4'], ['7.*', '7.0 - 7.4'], ['^5.6 || ^7.0', '5.6 - 7.4'], ['>=7.1,<8.0', '7.1 - 7.4'], ['>=5.6 <7', '5.6'],
    ['~8.1.0', '8.1'], ['8.1.*', '8.1'], ['8.2.10', '8.2'], ['^8.1 <8.4', '8.1 - 8.3'], ['>=8.1 <=8.3', '8.1 - 8.3'], ['8.1 - 8.3', '8.1 - 8.3'], ['>=8.1 <8.3.5', '8.1 - 8.3'],
    ['^8.1 !=8.2.0', '8.1+'], ['*', null], ['latest', null], ['nightly', null],
  ])('reads the PHP releases %s allows', (version, supports) => {
    expect(runtimeStatus({ name: 'php', version, source: 'composer.json' }).supports).toBe(supports);
  });

  it('dates PHP by what runs, and takes a bare major version for no release in particular', () => {
    const status = (...runs: string[]) => dedupeRuntimes([
      { name: 'php', version: '^8.1', source: 'composer.json' },
      ...runs.map((version) => ({ name: 'php' as const, version, source: '.github/workflows/ci.yml', role: 'runs' as const })),
    ])[0];
    // The minimum is past its end of life, but nothing says it is what runs.
    expect(status()).toMatchObject({ runs: [], eolDate: null, minEolDate: '2025-12-31' });
    expect(status('8.2')).toMatchObject({ runs: ['8.2'], eolDate: '2026-12-31', minEolDate: null });
    // `php-version: 8` is whichever 8.x is the newest.
    expect(status('8')).toMatchObject({ runs: [], eolDate: null });
    expect(runtimeStatus({ name: 'php', version: '^7.2', source: 'composer.json' })).toMatchObject({ eolDate: '2022-11-28', minEolDate: '2020-11-30' });
    // Read again from what was stored.
    expect(refreshRuntimes([{ name: 'php', version: '7.4', source: '.php-version' }])[0]).toMatchObject({ release: '7.4', eolDate: '2022-11-28' });
  });

  it('keeps one declaration per runtime, preferring the shallowest file', () => {
    const result = dedupeRuntimes([
      { name: 'node', version: '18', source: 'packages/api/package.json' },
      { name: 'node', version: '22', source: '.nvmrc' },
      { name: 'node', version: '20', source: 'package.json' },
      { name: 'python', version: '3.12', source: '.python-version' },
    ]);
    expect(result.map(r => `${r.name}:${r.version}`)).toEqual(['node:22', 'python:3.12']);
  });

  it('keeps what a manifest supports apart from what the repo runs', () => {
    const [node, python, go] = dedupeRuntimes([
      { name: 'node', version: '>=20', source: 'package.json' },
      { name: 'node', version: '26', source: '.nvmrc', role: 'runs' },
      { name: 'python', version: '3.12', source: '.python-version', role: 'runs' },
      { name: 'python', version: '>=3.9', source: 'pyproject.toml' },
      { name: 'go', version: '1.22', source: 'go.mod' },
      { name: 'go', version: '1.24.1', source: 'go.mod', role: 'runs' },
    ]);
    // "node >=20" is a floor: what runs is 26, and that is what the end of life is judged by.
    expect(node).toMatchObject({ version: '>=20', source: 'package.json', supports: '20+', open: true, runs: ['26'], runsIn: ['.nvmrc'], eolDate: '2029-04-30', minEolDate: null });
    expect(python).toMatchObject({ version: '>=3.9', supports: '3.9+', runs: ['3.12'], runsIn: ['.python-version'], eolDate: '2028-10-31' });
    expect(go).toMatchObject({ version: '1.22', supports: '1.22+', runs: ['1.24'], eolDate: null });
  });

  it('finds a repo that runs a release past its end of life, whatever its manifest allows', () => {
    const [node] = dedupeRuntimes([
      { name: 'node', version: '>=18', source: 'package.json' },
      { name: 'node', version: '18.20.4', source: 'Dockerfile', role: 'runs' },
    ]);
    expect(node).toMatchObject({ supports: '18+', runs: ['18'], runsIn: ['Dockerfile'], eolDate: '2025-04-30' });
  });

  it('takes every release that runs: the repo is past its end of life when all of them are', () => {
    const matrix = (versions: string[]) => dedupeRuntimes([
      { name: 'node', version: '>=18', source: 'package.json' },
      ...versions.map((version) => ({ name: 'node' as const, version, source: '.github/workflows/ci.yml', role: 'runs' as const })),
    ])[0];
    expect(matrix(['22.x', '18', '20', '20.11'])).toMatchObject({ runs: ['18', '20', '22'], runsIn: ['.github/workflows/ci.yml'], eolDate: '2027-04-30', minEolDate: '2025-04-30' });
    expect(matrix(['16', '18'])).toMatchObject({ runs: ['16', '18'], eolDate: '2025-04-30', minEolDate: '2023-09-11' });
    // A release the table does not know leaves the date open.
    expect(matrix(['18', '99'])).toMatchObject({ runs: ['18', '99'], eolDate: null, minEolDate: '2025-04-30' });
    // "lts/*", "latest" and a range name no release.
    expect(matrix(['lts/*', 'latest', '>=20'])).toMatchObject({ runs: [], runsIn: [], supports: '18+', eolDate: null });
  });

  it('with no manifest, shows what runs as the declaration', () => {
    const [node] = dedupeRuntimes([
      { name: 'node', version: '20', source: '.github/workflows/ci.yml', role: 'runs' },
      { name: 'node', version: '22', source: '.github/workflows/ci.yml', role: 'runs' },
      { name: 'node', version: '22-alpine', source: 'Dockerfile', role: 'runs' },
    ]);
    expect(node).toMatchObject({ version: '22-alpine', source: 'Dockerfile', supports: '22', runs: ['20', '22'], runsIn: ['Dockerfile', '.github/workflows/ci.yml'], eolDate: '2027-04-30' });
    // A version file that names none is still shown, as not read.
    expect(dedupeRuntimes([{ name: 'node', version: 'lts/*', source: '.nvmrc', role: 'runs' }])[0]).toMatchObject({ version: 'lts/*', release: null, runs: [] });
  });

  it('leaves a version file of a part of the repo to that part, and takes the workflows for the whole of it', () => {
    const [node] = dedupeRuntimes([
      { name: 'node', version: '22', source: '.nvmrc', role: 'runs' },
      { name: 'node', version: '14', source: 'services/legacy/Dockerfile', role: 'runs' },
      { name: 'node', version: '24', source: '.github/workflows/ci.yml', role: 'runs' },
    ]);
    expect(node).toMatchObject({ runs: ['22', '24'], runsIn: ['.nvmrc', '.github/workflows/ci.yml'] });
  });

  it('dates the releases that ended long ago, Python 2 included', () => {
    expect(runtimeStatus({ name: 'node', version: '8.17.0', source: '.nvmrc' })).toMatchObject({ release: '8', eolDate: '2019-12-31' });
    expect(runtimeStatus({ name: 'node', version: '>=6', source: 'package.json' }, { runs: ['10', '6'] })).toMatchObject({ eolDate: '2021-04-30', minEolDate: '2019-04-30' });
    expect(python('2.7.18')).toMatchObject({ release: '2.7', supports: '2.7', eolDate: '2020-01-01' });
    expect(python('>=2.7,<3')).toMatchObject({ supports: '2.7', eolDate: '2020-01-01' });
    expect(python('^2.7')).toMatchObject({ supports: '2.7', eolDate: '2020-01-01' });
    expect(python('<3')).toMatchObject({ supports: '2.7' });
    // Still open at the top: what runs is not known from it.
    expect(python('>=2.7')).toMatchObject({ supports: '2.7+', open: true, eolDate: null, minEolDate: '2020-01-01' });
    expect(python('>=2.7, !=3.0.*, <3.9')).toMatchObject({ supports: '2.7 - 3.8', eolDate: '2024-10-07', minEolDate: '2020-01-01' });
    // A date still not known leaves a mixed set open, as before.
    expect(runtimeStatus({ name: 'node', version: '>=18', source: 'x' }, { runs: ['8', '99'] }).eolDate).toBeNull();
  });

  it('reads no release from an alias of Node that names none, and one from a range written the Ruby way', () => {
    expect(node('lts/-1').release).toBeNull();
    expect(node('lts/Hydrogen').release).toBe('18');
    expect(node('~>20')).toMatchObject({ supports: '20', open: false });
    expect(node('~> 20.1')).toMatchObject({ supports: '20', open: false });
  });

  it('does not let a deeper file say what runs when the one at the root names no release', () => {
    const [nodeRuntime] = dedupeRuntimes([
      { name: 'node', version: 'lts/*', source: '.nvmrc', role: 'runs' },
      { name: 'node', version: '14', source: 'services/legacy/Dockerfile', role: 'runs' },
    ]);
    expect(nodeRuntime).toMatchObject({ runs: [], runsIn: [] });
    // The workflows still count for the whole repo.
    expect(dedupeRuntimes([
      { name: 'node', version: 'lts/*', source: '.nvmrc', role: 'runs' },
      { name: 'node', version: '22', source: '.github/workflows/ci.yml', role: 'runs' },
    ])[0]).toMatchObject({ runs: ['22'], runsIn: ['.github/workflows/ci.yml'] });
  });

  it('judges a declaration alone as before, and ignores what is not a release in what runs', () => {
    expect(runtimeStatus({ name: 'node', version: '18', source: '.nvmrc' })).toMatchObject({ runs: [], runsIn: [], eolDate: '2025-04-30' });
    expect(runtimeStatus({ name: 'node', version: '>=18', source: 'package.json' }, { runs: ['24', 24, 'x', '24'], runsIn: 'Dockerfile' })).toMatchObject({ runs: ['24'], runsIn: [], eolDate: '2028-04-30' });
    expect(runtimeStatus({ name: 'python', version: '>=3.9', source: 'x' }, { runs: ['3.10', '3.9'] })).toMatchObject({ runs: ['3.9', '3.10'], eolDate: '2026-10-31', minEolDate: '2025-10-31' });
  });
});

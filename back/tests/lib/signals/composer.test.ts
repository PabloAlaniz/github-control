import { describe, expect, it } from 'vitest';
import { describeComposer } from '@back/lib/signals/composer';
import { parseManifest } from '@back/lib/signals/manifests';

const describeAll = (manifest: object, lock: object | string | null) => {
  const text = JSON.stringify(manifest);
  const items = describeComposer(parseManifest('composer.json', text).dependencies, text, lock === null || typeof lock === 'string' ? lock : JSON.stringify(lock));
  return Object.fromEntries(items.map((item) => [item.name, [item.modules, item.implicit]]));
};

describe('what composer.lock says of the packages a composer.json declares', () => {
  it('takes the namespaces of each one, less the ones that are the project\'s own', () => {
    expect(describeAll({
      require: { 'acme/http': '^1.0', 'acme/legacy': '^1.0', 'acme/globals': '^1.0', 'acme/unlocked': '^1.0' },
      'require-dev': { 'acme/formatter': '^1.0' },
      autoload: { 'psr-4': { 'App\\': 'app/' } },
      'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
    }, {
      packages: [
        { name: 'Acme/Http', version: '1.0.0', autoload: { 'psr-4': { 'Acme\\Http\\': 'src/', 'Acme\\Http\\Testing\\': 'testing/', 'Acme\\Psr\\': 'psr/' } } },
        { name: 'acme/legacy', version: '1.0.0', autoload: { 'psr-0': { 'Legacy_': 'lib/', 'Old\\Mail': 'lib/' } } },
        { name: 'acme/globals', version: '1.0.0', autoload: { classmap: ['src/'] } },
      ],
      // An application published as a package: its namespaces are the ones every project uses.
      'packages-dev': [{ name: 'acme/formatter', version: '1.0.0', autoload: { 'psr-4': { 'App\\': 'app/', 'Tests\\Feature\\': 'tests/' } } }],
    })).toEqual({
      'acme/http': [['acme\\http', 'acme\\psr'], undefined],
      'acme/legacy': [['old\\mail'], undefined],
      // Nothing to look for: what it is used as is not known.
      'acme/globals': [undefined, true],
      'acme/unlocked': [undefined, undefined],
      'acme/formatter': [undefined, undefined],
    });
  });

  it('marks the ones that are used without being named in the code', () => {
    const autoload = (name: string) => ({ 'psr-4': { [`${name}\\`]: 'src/' } });
    const found = describeAll({ require: { 'v/plain': '*', 'v/suggested': '*', 'v/plugin': '*', 'v/discovered': '*', 'v/functions': '*' } }, {
      packages: [
        { name: 'v/plain', version: '1', autoload: autoload('Plain'), suggest: { 'V/Suggested': 'to send mail', 'ext-redis': '*' } },
        { name: 'v/suggested', version: '1', autoload: autoload('Suggested'), suggest: { 'v/plain': 'unless it is the one suggesting' } },
        { name: 'v/plugin', version: '1', type: 'composer-plugin', autoload: autoload('Plugin') },
        { name: 'v/discovered', version: '1', autoload: autoload('Discovered'), extra: { laravel: { providers: ['Discovered\\Provider'] } } },
        { name: 'v/functions', version: '1', autoload: { ...autoload('Functions'), files: ['helpers.php'] } },
      ],
    });
    expect(Object.entries(found).filter(([, [, implicit]]) => implicit).map(([name]) => name)).toEqual(['v/plain', 'v/suggested', 'v/plugin', 'v/discovered', 'v/functions']);

    expect(describeAll({ require: { 'v/plain': '*' } }, { packages: [{ name: 'v/plain', version: '1', autoload: autoload('Plain'), extra: { laravel: { providers: [] } }, suggest: [] }] }))
      .toEqual({ 'v/plain': [['plain'], undefined] });
  });

  it('says nothing without a lockfile it can read', () => {
    for (const lock of [null, '{', {}]) expect(describeAll({ require: { 'v/a': '*' } }, lock)).toEqual({ 'v/a': [undefined, undefined] });
  });
});

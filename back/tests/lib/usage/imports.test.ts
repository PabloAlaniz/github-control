import { describe, it, expect } from 'vitest';
import { extractImports, importReaderOf, isTestPath, packageOfSpecifier } from '@back/lib/usage/imports';
import { importKind, indexUsage, isToolPackage, moduleMap, pypiModules, type UsageRow } from '@back/lib/usage/resolve';

describe('reading imports', () => {
  it('reads JavaScript and TypeScript imports, whatever their form', () => {
    const text = `
import React, { useState } from 'react';
import type { Hono } from "hono";
import {
  z,
} from 'zod';
import 'dotenv/config';
export * from '@acme/ui/button';
export { a } from './a';
const fs = require('node:fs');
const pg = require('pg');
const lazy = await import('@acme/ui');
import local from '../local';
import alias from '@/lib/utils';
// import gone from 'left-pad';
 * import doc from 'in-a-comment';
`;
    expect(extractImports(text, 'js')).toEqual([
      ['@acme/ui', 2], ['dotenv', 1], ['hono', 1], ['pg', 1], ['react', 1], ['zod', 1],
    ]);
  });

  it('names the package of a specifier, and nothing for paths, aliases and built-ins', () => {
    expect(packageOfSpecifier('lodash/fp')).toBe('lodash');
    expect(packageOfSpecifier('@scope/name/deep/file.js')).toBe('@scope/name');
    for (const specifier of ['./a', '../a', '/abs', '@/lib', '~/lib', '#internal', 'node:fs', 'https://esm.sh/x', '']) {
      expect(packageOfSpecifier(specifier)).toBeNull();
    }
  });

  it('reads Python imports, keeping what is imported from a namespace package', () => {
    const text = `
import os, sys
import yaml as y
import google.auth.transport.requests
from fastapi import FastAPI, Depends
from fastapi.responses import JSONResponse
from google.cloud import storage
from google.cloud.bigquery import Client
from . import sibling
from .models import User
    from PIL import Image  # indented, inside a function
# import commented
`;
    expect(Object.fromEntries(extractImports(text, 'py'))).toEqual({
      os: 1, sys: 1, yaml: 1, 'google.auth.transport': 1, fastapi: 1, 'fastapi.responses': 1,
      'google.cloud.storage': 1, 'google.cloud.bigquery': 1, pil: 1,
    });
  });

  it('reads nothing from an empty file', () => {
    expect(extractImports('', 'js')).toEqual([]);
    expect(extractImports('', 'py')).toEqual([]);
  });

  it('knows which languages it reads and which paths are tests', () => {
    expect(['TypeScript', 'JavaScript', 'Vue', 'Python', 'Go', 'JSON'].map(importReaderOf)).toEqual(['js', 'js', 'js', 'py', null, null]);
    for (const path of ['tests/a.py', 'src/__tests__/a.ts', 'src/a.test.tsx', 'e2e/login.ts', 'app/test_api.py', 'app/api_test.py', 'conftest.py', 'src/Button.stories.tsx']) {
      expect(isTestPath(path), path).toBe(true);
    }
    // What a Django app, a `testing` package and a test runner's setup file hold are tests too.
    for (const path of ['app/tests.py', 'test.py', 'src/testing/helpers.py', 'web/fixtures/users.ts', 'src/setupTests.js', 'vitest.setup.ts']) {
      expect(isTestPath(path), path).toBe(true);
    }
    for (const path of ['src/a.ts', 'app/contest.py', 'src/latest/a.ts', 'attest.py', 'src/protests.py', 'scripts/smoke.py', 'src/setup.ts']) {
      expect(isTestPath(path), path).toBe(false);
    }
  });
});

describe('matching imports with declared packages', () => {
  const rows: UsageRow[] = [
    ['npm', 'react', 40, 55, 12], ['npm', '@acme/ui', 2, 2, 0],
    ['pypi', 'yaml', 1, 1, 0], ['pypi', 'google', 3, 6, 1], ['pypi', 'google.cloud', 2, 3, 1], ['pypi', 'google.cloud.storage', 2, 3, 1],
    ['pypi', 'google.auth', 1, 1, 0], ['pypi', 'google.auth.transport', 1, 1, 0],
    ['pypi', 'google.oauth2', 1, 2, 0], ['pypi', 'fastapi', 5, 7, 2], ['pypi', 'fastapi.responses', 2, 2, 0],
    ['pypi', 'pydantic_settings', 1, 1, 0], ['pypi', 'googlesomething', 9, 9, 9],
  ];
  const imports = indexUsage(rows);

  it('matches npm packages by name', () => {
    expect(imports('npm', 'react')).toEqual({ files: 40, sites: 55, test_files: 12 });
    expect(imports('npm', '@acme/ui')).toEqual({ files: 2, sites: 2, test_files: 0 });
    expect(imports('npm', '@types/react')).toEqual({ files: 0, sites: 0, test_files: 0 });
  });

  it('matches PyPI packages by the modules they are imported as', () => {
    expect(imports('pypi', 'PyYAML')).toEqual({ files: 1, sites: 1, test_files: 0 });
    expect(imports('pypi', 'google-cloud-storage')).toEqual({ files: 2, sites: 3, test_files: 1 });
    expect(imports('pypi', 'google_auth')).toEqual({ files: 2, sites: 3, test_files: 0 });
    expect(imports('pypi', 'pydantic-settings')).toEqual({ files: 1, sites: 1, test_files: 0 });
    // The package's own row: a file importing two of its modules is one file.
    expect(imports('pypi', 'fastapi')).toEqual({ files: 5, sites: 7, test_files: 2 });
    expect(imports('pypi', 'requests')).toEqual({ files: 0, sites: 0, test_files: 0 });
  });

  it('says nothing about ecosystems whose imports are not read', () => {
    expect(imports('go', 'golang.org/x/crypto')).toBeNull();
  });

  it('guesses the module of a package it has no entry for', () => {
    expect(pypiModules('Typing_Extensions')).toEqual(['typing_extensions', 'typing.extensions']);
    expect(pypiModules('httpx')).toEqual(['httpx']);
    expect(pypiModules('beautifulsoup4')).toEqual(['bs4']);
  });

  it('knows the usual packages that are imported under another name', () => {
    const modules = (names: string[]) => Object.fromEntries(names.map((name) => [name, pypiModules(name)]));
    expect(modules(['djangorestframework', 'Django_Cors_Headers', 'pymongo', 'grpcio', 'GitPython', 'python-docx', 'scikit-image', 'pyzmq', 'websocket-client'])).toEqual({
      djangorestframework: ['rest_framework'], Django_Cors_Headers: ['corsheaders'], pymongo: ['pymongo', 'bson', 'gridfs'], grpcio: ['grpc'],
      GitPython: ['git'], 'python-docx': ['docx'], 'scikit-image': ['skimage'], pyzmq: ['zmq'], 'websocket-client': ['websocket'],
    });
  });

  it('guesses a package of a shared namespace by its place in it', () => {
    expect(pypiModules('google-cloud-bigquery-storage')).toEqual([
      'google_cloud_bigquery_storage', 'google.cloud_bigquery_storage', 'google.cloud.bigquery_storage', 'google.cloud.bigquery.storage',
    ]);
    const told = indexUsage([['pypi', 'google.cloud.bigquery_storage', 2, 2, 0], ['pypi', 'google.cloud', 9, 9, 0], ['pypi', 'google', 9, 9, 0]]);
    expect(told('pypi', 'google-cloud-bigquery-storage')).toEqual({ files: 2, sites: 2, test_files: 0 });
  });

  it('says nothing of a package with no row in a list that was cut', () => {
    const cut = indexUsage([['npm', 'react', 40, 55, 12], ['pypi', 'yaml', 1, 1, 0]], undefined, true);
    expect(cut('npm', 'react')).toEqual({ files: 40, sites: 55, test_files: 12 });
    expect(cut('npm', 'left-pad')).toBeNull();
    expect(cut('pypi', 'PyYAML')).toEqual({ files: 1, sites: 1, test_files: 0 });
    expect(cut('pypi', 'requests')).toBeNull();
  });

  it('takes the modules it is told over its own guesses, however the package is spelled', () => {
    const known = moduleMap([['Acme_Toolkit.lib', ['acme_toolkit']], ['PyYAML', ['Yaml', 'ruamel.yaml']], ['empty', []]]);
    expect(pypiModules('acme-toolkit-lib', known)).toEqual(['acme_toolkit']);
    expect(pypiModules('pyyaml', known)).toEqual(['yaml', 'ruamel.yaml']);
    expect(pypiModules('empty', known)).toEqual(['empty']);
    expect(pypiModules('httpx', known)).toEqual(['httpx']);

    const told = indexUsage([['pypi', 'acme_toolkit', 12, 30, 2], ['pypi', 'acme_toolkit.utils', 4, 5, 0]], known);
    expect(told('pypi', 'acme-toolkit-lib')).toEqual({ files: 12, sites: 30, test_files: 2 });
    expect(indexUsage([['pypi', 'acme_toolkit', 12, 30, 2]])('pypi', 'acme-toolkit-lib')).toEqual({ files: 0, sites: 0, test_files: 0 });
  });

  it('counts a file once when a package is told a module and one below it', () => {
    const known = moduleMap([['acme-core', ['acme', 'acme.core', 'acme_ext']]]);
    expect(known.get('acme-core')).toEqual(['acme', 'acme_ext']);
    const told = indexUsage([['pypi', 'acme', 3, 4, 0], ['pypi', 'acme.core', 3, 4, 0], ['pypi', 'acme_ext', 1, 1, 1]], known);
    expect(told('pypi', 'acme_core')).toEqual({ files: 4, sites: 5, test_files: 1 });
  });

  it('knows the packages that are run or configured, not imported', () => {
    const tools = (ecosystem: string, names: string[]) => names.filter((name) => isToolPackage(ecosystem, name));
    expect(tools('npm', [
      '@types/react', 'typescript', 'eslint', 'eslint-config-next', '@typescript-eslint/parser', 'prettier-plugin-tailwindcss',
      'css-loader', '@vitejs/plugin-react', '@babel/preset-env', 'babel-jest', 'wrangler', '@angular/cli', 'tailwindcss',
      'react', 'dataloader', 'clipboard', 'commander', '@acme/ui', 'lodash',
    ])).toEqual([
      '@types/react', 'typescript', 'eslint', 'eslint-config-next', '@typescript-eslint/parser', 'prettier-plugin-tailwindcss',
      'css-loader', '@vitejs/plugin-react', '@babel/preset-env', 'babel-jest', 'wrangler', '@angular/cli', 'tailwindcss',
    ]);
    expect(tools('pypi', [
      'ruff', 'pytest-cov', 'types-requests', 'pandas-stubs', 'Psycopg2_Binary', 'gunicorn', 'python-multipart', 'pre_commit',
      'pytest', 'requests', 'fastapi', 'rufflike',
    ])).toEqual(['ruff', 'pytest-cov', 'types-requests', 'pandas-stubs', 'Psycopg2_Binary', 'gunicorn', 'python-multipart', 'pre_commit', 'pytest']);
    // A loader or a command by the end of its name: a library that starts with the word is imported like any other.
    expect(tools('npm', ['cli-table3', 'cli-progress', 'loader-utils', 'react-loader-spinner', 'ts-loader', 'firebase-cli'])).toEqual(['ts-loader', 'firebase-cli']);
    expect(isToolPackage('cargo', 'clippy')).toBe(false);
  });

  it('reads the imports found as product code, tests only, tooling or nothing', () => {
    expect(importKind({ files: 2, sites: 2, test_files: 9 }, true)).toBe('code');
    expect(importKind({ files: 0, sites: 0, test_files: 9 }, true)).toBe('tests');
    expect(importKind({ files: 0, sites: 0, test_files: 0 }, true)).toBe('tool');
    expect(importKind({ files: 0, sites: 0, test_files: 0 }, false)).toBe('none');
  });
});

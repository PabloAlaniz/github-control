import { describe, it, expect } from 'vitest';
import { findRuntimeFiles, parseRuntimeFile } from '@back/lib/signals/runtime-files';
import { dedupeRuntimes } from '@back/lib/signals/runtimes';

const read = (path: string, text: string) => parseRuntimeFile(path, text).map((decl) => `${decl.name} ${decl.version}`);

describe('files that say what runs', () => {
  it('finds .tool-versions, the shallowest Dockerfiles and the first workflows', () => {
    expect(findRuntimeFiles([
      'src/index.ts', '.tool-versions', 'tools/.tool-versions', 'services/api/Dockerfile', 'Dockerfile', 'docker/worker.Dockerfile', 'Dockerfile.dev',
      'a/b/c/Dockerfile', 'node_modules/x/Dockerfile', '.devcontainer/Dockerfile', 'examples/Dockerfile', 'Dockerfile.dockerignore',
      '.github/workflows/release.yaml', '.github/workflows/ci.yml', '.github/workflows/nested/x.yml', '.github/dependabot.yml',
    ])).toEqual(['.tool-versions', 'Dockerfile', 'Dockerfile.dev', '.github/workflows/ci.yml', '.github/workflows/release.yaml']);
    const many = Array.from({ length: 9 }, (_, index) => `.github/workflows/w${index}.yml`);
    expect(findRuntimeFiles(many)).toHaveLength(5);
    expect(findRuntimeFiles([])).toEqual([]);
  });

  it('marks every one as what runs, once per version', () => {
    expect(parseRuntimeFile('Dockerfile', 'FROM node:22 AS build\nFROM node:22\n')).toEqual([{ name: 'node', version: '22', source: 'Dockerfile', role: 'runs' }]);
  });

  it('reads .tool-versions', () => {
    expect(read('.tool-versions', '# tools\nnodejs 20.11.0\npython 3.12.1 3.11.9\ngolang 1.22.0 # pinned\nruby 3.3.0\nterraform\n')).toEqual(['node 20.11.0', 'python 3.12.1', 'go 1.22.0']);
  });

  it('reads the images a Dockerfile starts from', () => {
    expect(read('Dockerfile', `# syntax=docker/dockerfile:1
ARG NODE_VERSION=22.3.0
ARG VARIANT="alpine"
FROM --platform=$BUILDPLATFORM node:\${NODE_VERSION}-\${VARIANT} AS build
RUN npm ci
from python:3.12-slim@sha256:abc123 as api
FROM docker.io/library/golang:1.23 AS tool
FROM public.ecr.aws/lambda/nodejs:20
FROM gcr.io/distroless/nodejs24-debian12
FROM cimg/python:3.11.4
FROM node:\${UNSET:-18}-slim
FROM build AS final
`)).toEqual(['node 22.3.0', 'python 3.12', 'go 1.23', 'node 20', 'node 24', 'python 3.11.4', 'node 18']);
  });

  it('reads the PHP an image, a workflow or .tool-versions chooses', () => {
    expect(read('Dockerfile', [
      'FROM composer:2 AS vendor', 'FROM php:8.3-fpm-alpine', 'FROM php:8.2.10-cli', 'FROM cimg/php:8.1.4', 'FROM bitnami/php-fpm:8.0', 'FROM serversideup/php:7.4-fpm-nginx',
      'FROM dunglas/frankenphp:1.2-php8.4-bookworm', 'FROM dunglas/frankenphp:php8.5', 'FROM dunglas/frankenphp:1.2', 'FROM php:fpm', 'FROM acme/php:5.6',
    ].join('\n'))).toEqual(['php 8.3', 'php 8.2.10', 'php 8.1.4', 'php 8.0', 'php 7.4', 'php 8.4', 'php 8.5']);
    expect(read('.tool-versions', 'php 8.3.1\n')).toEqual(['php 8.3.1']);
    expect(read('.github/workflows/ci.yml', `jobs:
  test:
    strategy:
      matrix:
        php: ['8.2', 8.3]
    steps:
      - uses: shivammathur/setup-php@v2
        with:
          php-version: \${{ matrix.php }}
          extensions: mbstring
`)).toEqual(['php 8.2', 'php 8.3']);
  });

  it('takes a codename of Node, and nothing from a tag with no version or an image of another kind', () => {
    expect(read('Dockerfile', 'FROM node:iron-alpine\n')).toEqual(['node lts/iron']);
    expect(read('Dockerfile', [
      'FROM node', 'FROM node:latest', 'FROM node:lts-alpine', 'FROM node:alpine', 'FROM node:current', 'FROM python:slim',
      'FROM nginx:1.27', 'FROM acme/node:4', 'FROM registry.acme.io/platform/python:2', 'FROM ubuntu:22.04', 'FROM scratch', 'FROM $BASE',
    ].join('\n'))).toEqual([]);
  });

  it('reads what the jobs of a workflow set up', () => {
    expect(read('.github/workflows/ci.yml', `name: CI
on: [push]
env:
  PY: "3.13"
jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node: [18, 20.x, '22']
        include:
          - node: 24
            experimental: true
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - uses: actions/setup-python@v5
        with:
          python-version: \${{ env.PY }}
      - name: Go
        uses: actions/setup-go@v5
        with: { go-version: '1.22' }
  lint:
    runs-on: ubuntu-latest
    container:
      image: node:21-bookworm
    steps:
      - uses: actions/setup-python@8d9ed9ac5c53483de85588cdf95a591a75ab9f55
        with:
          python-version: |
            3.11
            3.12
`)).toEqual(['node 18', 'node 20.x', 'node 22', 'node 24', 'python 3.13', 'go 1.22', 'node 21', 'python 3.11', 'python 3.12']);
  });

  it('takes a value of a workflow whole: a range with a space in it is not two versions', () => {
    expect(read('.github/workflows/ci.yml', `jobs:
  a:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '>= 18'
      - uses: actions/setup-python@v5
        with:
          python-version: |
            3.11
            3.12
`)).toEqual(['node >= 18', 'python 3.11', 'python 3.12']);
    // A range says what is allowed, not which release ran.
    expect(dedupeRuntimes(parseRuntimeFile('.github/workflows/ci.yml', "jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: '>= 18'\n"))[0].runs).toEqual([]);
  });

  it('leaves out what a workflow does not say itself', () => {
    expect(read('.github/workflows/ci.yml', `jobs:
  a:
    strategy:
      matrix: \${{ fromJSON(needs.plan.outputs.matrix) }}
    container: \${{ matrix.image }}
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ inputs.node || '20' }}
      - uses: actions/setup-python@v5
        with:
          python-version: \${{ matrix.python }}
      - uses: actions/setup-go@v5
      - run: echo hi
  b:
    uses: acme/shared/.github/workflows/build.yml@main
  c: null
`)).toEqual([]);
    expect(read('.github/workflows/ci.yml', 'jobs: [not, a, map')).toEqual([]);
    expect(read('.github/workflows/ci.yml', '')).toEqual([]);
    expect(read('.github/workflows/ci.yml', 'just a string')).toEqual([]);
  });
});

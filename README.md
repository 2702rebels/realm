# 🤖 2702 Rebels Monorepo

## Quick Start

```shell
pnpm reflect:dev
```

Builds Tauri application shell and starts Vite development server. You can use browser dev tools (right click on the
application window) to inspect and debug the web app.

## Stack

TypeScript + Vite + React + Tauri (Rust)

## UI

React + shadcn/ui + Tailwind + Lucide (icons)

- [React](https://react.dev)
- [shadcn/ui](https://ui.shadcn.com/)
- [Tailwind](https://tailwindcss.com/)
- [Lucide Icons](https://lucide.dev/)

## Packages

This repository is structured as a monorepo broken into the following packages:

### `apps/reflect` -- multi-purpose visual dashboard for FRC

Developed using _Tauri_ and packaged as a cross-platform desktop application. Uses _Vite + React + shadcn/ui + Tailwind_
as the core tech stack.

### `packages/wpidata` -- parsers and tools for FRC WPILIB data sources

Implements data transformers for parsing FRC WPILIB specific data encodings used with NetworkTables and WPILOG
protocols. Provides a generic data sink to be used at a receiving end of the data pipeline that supports
transformations, in-memory data retention.

### `packages/ntcore` -- Typescript implementation of NetworkTables protocol

### `packages/shared` -- shared non-visual code

### `packages/shared-ui` -- shared UI components

UI components that are used by other packages and global Tailwind configuration. Most components are based on the
shadcn/ui prototypes.

Typical workflow to add new shadcn\ui component:

```shell
pnpm ui:add component-name
```

### `packages/eslint-config` -- shared ESLint configuration

ESLint configuration (plugins, rules, etc.) shared across other packages in the monorepo.

### `packages/typescript-config` -- shared TypeScript configuration

TypeScript configurations shared across other packages in the monorepo.

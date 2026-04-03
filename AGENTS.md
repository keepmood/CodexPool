# Repository Guidelines

## Project Structure & Module Organization
`src/` contains the Vite React frontend. Put page-level views in `src/pages/`, shared UI in `src/components/`, reusable hooks in `src/hooks/`, and API/helpers in `src/lib/`. Tests live alongside app code under `src/test/` and `src/**/*.{test,spec}.{ts,tsx}`. The Express backend is in `server/` (`index.js`, DB/config bootstrapping, seed/init scripts). Static files belong in `public/`; repository images and screenshots live in `assets/`.

## Build, Test, and Development Commands
Use `npm install` to match the checked-in `package-lock.json`.

- `npm run dev` starts the Vite frontend on the local dev server.
- `npm run server` runs the Express backend from `server/index.js`.
- `npm run build` creates a production bundle in `dist/`.
- `npm run preview` serves the built frontend locally.
- `npm run lint` runs ESLint over TypeScript and TSX files.
- `npm test` runs the Vitest suite once.
- `npm run test:watch` runs Vitest in watch mode.
- `npm run db:init` initializes database tables and seed/setup logic.

## Coding Style & Naming Conventions
Frontend TypeScript uses ESLint with `typescript-eslint`, `react-hooks`, and `react-refresh`. Match the surrounding file’s formatting; current frontend code favors double quotes and concise functional components, while the Node backend currently uses single quotes. Components, pages, and providers use `PascalCase` filenames like `ErrorBoundary.tsx`; hooks use `camelCase` with a `use-` prefix like `use-toast.ts`; utility modules use lowercase names such as `api.ts`. Prefer the `@/` alias for imports under `src/`.

## Testing Guidelines
Vitest runs in `jsdom` with setup from `src/test/setup.ts`. Name tests `*.test.ts` or `*.spec.ts` and keep them close to the code they cover. Add at least one focused test for new logic in hooks, helpers, or UI state transitions. Playwright is configured in `playwright.config.ts`; use it for browser flows when a change touches routing, forms, or backend integration.

## Commit & Pull Request Guidelines
Recent history follows short, imperative commit subjects, often with Conventional Commit prefixes such as `feat:` and `chore:`. Keep commits scoped and descriptive, for example `feat: add account health-check banner`. PRs should explain the user-visible change, note any `.env` or database impact, link related issues, and include screenshots for UI updates.

## Security & Configuration Tips
Never commit `.env`, OAuth auth files, database dumps, or tokens copied from `~/.codex/`. Start from `.env.example`, keep local secrets out of screenshots, and document any new environment variables in both `.env.example` and `README.md`.

## Agent-Specific Instructions
Repository maintenance and contributor-facing communication should be written in Chinese unless a task explicitly requires another language. Keep code, commands, filenames, and API identifiers in their original form, but use Chinese for explanations, reviews, and status updates.

// Loaded before every test file. `jest-dom` only extends `expect`, so it is safe
// in the `node` environment too — the component tests that need a DOM opt into
// jsdom with a `// @vitest-environment jsdom` docblock.
import "@testing-library/jest-dom/vitest";

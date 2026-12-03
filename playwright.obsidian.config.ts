import { defineConfig } from "@playwright/test";

// EXPERIMENTAL: real-Obsidian checks in a throwaway instance and vault.
// Kept out of `test`, `test:browser` and `build` so commons consumer checks never launch Obsidian.
export default defineConfig({
	testDir: "./tests/obsidian-app",
	testMatch: "**/*.spec.ts",
	timeout: 90_000,
	workers: 1,
	fullyParallel: false,
	reporter: "list",
});

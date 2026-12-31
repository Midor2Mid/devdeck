import { defineConfig } from "vitest/config"

export default defineConfig({
    test: {
        environment: "node",
        include: ["tests/**/*.test.ts"],
        // Many tests run real git. Vitest's 5 s default is below the 8 s the app
        // itself gives a single git call (worktrees.ts), so on a busy machine the
        // clock failed tests that git would have passed.
        testTimeout: 20_000,
        hookTimeout: 20_000
    }
})

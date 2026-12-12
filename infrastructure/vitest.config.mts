import { defineConfig } from "vitest/config";

/**
 * The infrastructure package's own test runner.
 *
 * Separate from the app's `vitest.config.mts` because this package is
 * deliberately not part of the app's dependency graph — `aws-cdk-lib` is 100 MB
 * of generated classes and the Next.js build must never see it. The cost of
 * that separation is this file and a second lockfile.
 *
 * `node` environment, no setup file: these tests synthesise a CloudFormation
 * template in memory and assert against it. Nothing touches a network or AWS.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});

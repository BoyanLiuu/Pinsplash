import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";
import preferArrowFunctions from "eslint-plugin-prefer-arrow-functions";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  // Modern syntax: arrow functions instead of `function`, no `var`, template strings, shorthand.
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,tsx}"],
    plugins: { "prefer-arrow-functions": preferArrowFunctions },
    rules: {
      "prefer-arrow-functions/prefer-arrow-functions": [
        "error",
        // Object method shorthand (`{ load() {} }`) is ES6 too, and what object-shorthand asks for.
        { allowObjectProperties: true, returnStyle: "unchanged" },
      ],
      "prefer-arrow-callback": "error",
      "no-var": "error",
      "prefer-const": "error",
      "object-shorthand": "error",
      "prefer-template": "error",
    },
  },
  // Next.js route files keep the framework's `export default function Page()` convention,
  // and the Node scripts rely on hoisted helper functions.
  {
    files: [
      "src/app/**/{page,layout,not-found,error,loading,template,default,route,opengraph-image,twitter-image,icon,apple-icon,sitemap,robots,manifest}.{ts,tsx}",
      "scripts/**",
    ],
    rules: { "prefer-arrow-functions/prefer-arrow-functions": "off" },
  },
  // shadcn's generated components are used as installed and never restyled
  // (ARCHITECTURE Appendix E), so they are not held to this project's syntax rules.
  {
    files: ["src/components/ui/**"],
    rules: { "prefer-arrow-functions/prefer-arrow-functions": "off" },
  },
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;

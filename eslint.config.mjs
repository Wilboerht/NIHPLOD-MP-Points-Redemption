import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["node_modules/**", "miniprogram_npm/**", "coverage/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["miniprogram/**/*.ts", "tests/**/*.ts", "*.ts", "*.mjs"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["miniprogram/**/*.ts"],
    languageOptions: {
      globals: {
        wx: "readonly",
        Page: "readonly",
        Component: "readonly",
        App: "readonly",
        getApp: "readonly",
        getCurrentPages: "readonly",
      },
    },
  }
);

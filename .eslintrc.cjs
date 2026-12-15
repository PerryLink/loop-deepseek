module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
  },
  env: {
    es2022: true,
    node: true,
  },
  plugins: ["@typescript-eslint"],
  extends: ["eslint:recommended"],
  rules: {
    // TypeScript 编译器负责未定义变量/未使用变量检查（tsc --noEmit）
    "no-undef": "off",
    "no-unused-vars": "off",
    "no-empty": ["error", { allowEmptyCatch: true }],
    "no-control-regex": "off",
    "no-constant-condition": ["error", { checkLoops: false }],
  },
  ignorePatterns: ["node_modules/", "dist/"],
};

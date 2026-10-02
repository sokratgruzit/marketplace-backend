import dotenv from "dotenv";
import path from "path";

// Загружаем тестовое окружение на самом раннем этапе сборки конфига
dotenv.config({
  path: path.resolve(process.cwd(), ".env.test"),
});

/** @type {import('jest').Config} */
const config = {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],

  transform: {
    "^.+\\.(t|j)sx?$": [
      "@swc/jest",
      {
        jsc: {
          target: "es2022",
          parser: {
            syntax: "typescript",
            decorators: true,
            dynamicImport: true,
          },
        },
        module: {
          type: "es6",
        },
      },
    ],
  },

  moduleNameMapper: {
    "^(\\.{1,2}/.*)$": "$1",
  },

  testMatch: ["**/tests/**/*.test.ts", "**/src/modules/**/*.test.ts"],

  // Подключаем наш файл настройки окружения для самих тест-сьютов
  setupFiles: ["<rootDir>/tests/setup-env.ts"],
  globalSetup: "<rootDir>/tests/global-setup.ts",
  globalTeardown: "<rootDir>/tests/global-teardown.ts",

  collectCoverage: true,
  coverageDirectory: "coverage",
  coverageProvider: "v8",
  collectCoverageFrom: ["src/**/*.ts", "!src/**/*.d.ts", "!src/types/**/*"],

  testTimeout: 15000,
};

export default config;

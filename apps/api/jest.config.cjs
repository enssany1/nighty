module.exports = {
  rootDir: ".",
  testEnvironment: "node",
  testMatch: ["**/*.spec.ts", "**/*-spec.ts"],
  transform: {
    "^.+\\.tsx?$": ["@swc/jest", {
      jsc: {
        parser: { syntax: "typescript", decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: "es2022"
      },
      module: { type: "commonjs" }
    }],
    // openid-client and its dependencies ship only as ES modules; Jest loads CommonJS.
    "node_modules/(openid-client|oauth4webapi|jose)/.+\\.m?js$": ["@swc/jest", { jsc: { target: "es2022" }, module: { type: "commonjs" } }]
  },
  transformIgnorePatterns: ["/node_modules/(?!(openid-client|oauth4webapi|jose)/)"],
  collectCoverageFrom: ["src/**/*.ts", "!src/main.ts"]
};

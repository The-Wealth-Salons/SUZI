import * as Sentry from "@sentry/tanstackstart-react";

const dsn = process.env["VITE_SENTRY_DSN"];

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env["SENTRY_ENVIRONMENT"]?.trim() || process.env["NODE_ENV"]?.trim() || "production",
    sendDefaultPii: false,
    dataCollection: {
      userInfo: false,
      httpBodies: [],
    },
    tracesSampleRate: 0.1,
  });
}

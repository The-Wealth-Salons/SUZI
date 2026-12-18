import * as Sentry from "@sentry/tanstackstart-react";

const dsn = import.meta.env["VITE_SENTRY_DSN"];

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env["VITE_SENTRY_ENVIRONMENT"] || import.meta.env.MODE,
    sendDefaultPii: false,
    dataCollection: {
      userInfo: false,
      httpBodies: [],
    },
    tracesSampleRate: 0.1,
  });
}

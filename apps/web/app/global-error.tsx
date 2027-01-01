"use client";

import { Button } from "@mp/ui";
import "../../../design/tokens.css";
import "./globals.css";
import { fontVariables } from "./fonts";
import { StatusPage } from "./StatusPage";
import styles from "./(auth)/auth.module.css";

/**
 * The root layout itself threw, so this page replaces it and brings its own <html>, tokens and fonts.
 * As in error.tsx, the error is never shown (hard rule 8) and the link reloads the app.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" style={fontVariables}>
      <body>
        <StatusPage
          title="Something went wrong"
          message="MoneyPilot didn’t load. Try again, or go back to the start."
        >
          <Button onClick={reset}>Try again</Button>
          <a href="/" className={styles.linkText}>
            Back to home
          </a>
        </StatusPage>
      </body>
    </html>
  );
}

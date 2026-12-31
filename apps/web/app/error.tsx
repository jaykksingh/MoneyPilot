"use client";

import { Button } from "@mp/ui";
import { StatusPage } from "./StatusPage";
import styles from "./(auth)/auth.module.css";

/**
 * A screen threw while rendering. The error itself is never shown: its message can carry names or amounts
 * (hard rule 8). The link is a plain anchor, so it reloads the app instead of reusing the broken state.
 */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <StatusPage
      title="Something went wrong"
      message="This screen didn’t load. Try again, or go back to your overview."
    >
      <Button onClick={reset}>Try again</Button>
      <a href="/overview" className={styles.linkText}>
        Go to your overview
      </a>
    </StatusPage>
  );
}

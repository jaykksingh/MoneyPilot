"use client";

// The page shown when there is no screen to show: an address that leads nowhere (not-found.tsx) or a screen
// that failed to render (error.tsx, global-error.tsx). It uses the centered card of the invite page
// (DESIGN_SPEC §5.3: errors are calm, say what happened and offer one way forward). A client component, because
// the UI kit's Card is one.
import { Card } from "@mp/ui";
import type { ReactNode } from "react";
import { AuthCardPage } from "./(auth)/AuthSplit";
import styles from "./(auth)/auth.module.css";

export interface StatusPageProps {
  title: string;
  message: string;
  /** The ways forward: a button, a link, or both. */
  children: ReactNode;
}

export function StatusPage({ title, message, children }: StatusPageProps) {
  return (
    <AuthCardPage>
      <div className={styles.card}>
        <Card title={title}>
          <div className={styles.form}>
            <p className={styles.lead}>{message}</p>
            <div className={styles.statusActions}>{children}</div>
          </div>
        </Card>
      </div>
    </AuthCardPage>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { StatusPage } from "./StatusPage";
import styles from "./(auth)/auth.module.css";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

export default function NotFound() {
  return (
    <StatusPage
      title="We couldn’t find that page"
      message="The link may be old, or the address may have a typo."
    >
      <Link href="/overview" className={styles.linkText}>
        Go to your overview
      </Link>
    </StatusPage>
  );
}

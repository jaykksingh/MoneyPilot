import type { Metadata } from "next";
import { ImportsScreen } from "./ImportsScreen";

export const metadata: Metadata = { title: "Imports" };

export default function ImportsPage() {
  return <ImportsScreen />;
}

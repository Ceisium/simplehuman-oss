"use client";

import { MailWorkspace } from "@/mail/workspace";
import type { MailBootstrap } from "@/mail/types";
import "../styles.css";
import "@/mail/theme.css";
import "@/mail/fidelity.css";
import "@/mail/react-mail.css";
import "@/mail/redesign.css";

// React owns the mail DOM. The retained styles preserve the approved layout.
export function MailHost({ initial }: { initial?: MailBootstrap }) {
  return <MailWorkspace initial={initial} />;
}

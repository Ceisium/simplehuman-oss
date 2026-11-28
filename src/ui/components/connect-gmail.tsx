"use client";
import { ArrowRight } from "@phosphor-icons/react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
export function ConnectGmail({
  email,
  error,
  primary,
}: {
  email: string;
  error: string;
  primary: boolean;
}) {
  return (
    <main className="signin-page">
      <a className="brand" href="/">
        <Image src="/simplehuman-mail-logo.png" alt="" width={32} height={32} />
        <span>
          Simplehuman<small>by Ceisium</small>
        </span>
      </a>
      <section className="signin-content">
        <div className="signin-mark">
          <Image
            src="/simplehuman-mail-logo.png"
            alt=""
            width={64}
            height={64}
          />
        </div>
        <h1>
          Your inbox.
          <br />
          <span>Room to think.</span>
        </h1>
        <p>
          {primary
            ? `Allow Gmail access for ${email}. Your inbox opens next.`
            : "Add another Gmail inbox to this account."}
        </p>
        <p className="text-sm text-muted-foreground">Signed in as {email}</p>
        <Button
          size="lg"
          onClick={() =>
            window.location.assign(primary ? "/start" : "/api/gmail/connect")
          }
        >
          {primary ? "Sign in with Gmail" : "Add Gmail account"}
          <ArrowRight data-icon="inline-end" />
        </Button>
        {error && (
          <p role="alert">
            {error === "wrong-account"
              ? "Choose the same Gmail account you used to sign in. You can add other inboxes next."
              : error === "mailbox-in-use"
                ? "This Gmail account belongs to another Simplehuman workspace. Sign in with the Google account you used for that workspace."
                : "The account was not connected. Please try again."}
          </p>
        )}
        <Button
          variant="ghost"
          onClick={async () => {
            const { authClient } = await import("@/lib/auth-client");
            const r = await authClient.signOut();
            if (!r.error) location.assign("/");
          }}
        >
          Use another sign-in account
        </Button>
        <a href="/team" className="text-sm text-muted-foreground">
          Open team workspace
        </a>
      </section>
    </main>
  );
}

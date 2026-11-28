"use client";
import { useState } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
export function SignIn() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function signIn() {
    setPending(true);
    try {
      const { authClient } = await import("@/lib/auth-client");
      // A new app sign-in must not retain another app user's session.
      const signedOut = await authClient.signOut();
      if (signedOut.error) throw new Error("Unavailable");
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: "/start",
      });
      if (result.error) throw new Error("Unavailable");
    } catch {
      setError("Sign-in is not available yet. Please try again later.");
      setPending(false);
    }
  }
  return (
    <main className="signin-page">
      <a className="brand" href="/">
        <Image src="/simplehuman-mail-logo.png" alt="" width={32} height={32} />
        <span>
          Simplehuman <small>by Ceisium</small>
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
          A little more focus.
          <br />
          <span>A lot more done.</span>
        </h1>
        <p>Your mail, with room to think.</p>
        <Button size="lg" onClick={signIn} disabled={pending}>
          {pending ? "Connecting…" : "Sign in with Gmail"}
          <ArrowRight data-icon="inline-end" />
        </Button>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </section>
      <footer>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <span>Simplehuman by Ceisium</span>
      </footer>
    </main>
  );
}

export const metadata = { title: "Terms · Simplehuman by Ceisium" };
export default function Terms() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 space-y-6 text-sm leading-7">
      <a href="/" className="underline underline-offset-4">
        Simplehuman by Ceisium
      </a>
      <h1 className="text-3xl font-medium">Terms</h1>
      <p>
        Simplehuman is a Gmail client that you host yourself. Features can
        change, fail, or be removed. Use an account that you own or have
        permission to access.
      </p>
      <p>
        You control the messages and account changes you request. Check
        recipients, attachments, and scheduled times before you send. Do not use
        the service for spam or unlawful activity.
      </p>
      <p>
        The service is provided as available, without a promise of uninterrupted
        access or complete feature parity with other mail clients. Keep access
        to Gmail as a recovery option.
      </p>
      <p>
        This copy is run by its owner, not by the Simplehuman project. For
        questions, contact the person who runs it. Read the{" "}
        <a className="underline" href="/privacy">
          privacy notice
        </a>{" "}
        before connecting an account.
      </p>
      <p className="text-muted-foreground">Updated 15 November 2026.</p>
    </main>
  );
}

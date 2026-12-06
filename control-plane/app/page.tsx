import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

export default async function Home() {
  if (await auth()) redirect("/dashboard");
  return (
    <>
      <h1>A preview for every pull request, on your own server</h1>
      <p className="lead">Connect a GitHub repo and a server. Every PR gets its own URL and database; merges to main go to production.
        Your code and data stay on your server: it only ever makes outbound connections to us.</p>
      <form action={async () => { "use server"; await signIn("github", { redirectTo: "/dashboard" }); }}>
        <button type="submit">Sign in with GitHub</button>
      </form>
    </>
  );
}

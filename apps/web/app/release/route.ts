// Non-sensitive release identity of this frontend deployment (Vercel provides the commit sha at build time).
export const dynamic = "force-static";
export function GET() {
  return Response.json({ git_sha: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_RELEASE_SHA ?? null, git_ref: process.env.VERCEL_GIT_COMMIT_REF ?? null, deployment: "frontend" }, { headers: { "cache-control": "no-store" } });
}

import { github, repositoryConfig } from "@/server/github/client";

/** Render only our immutable image URLs; never edit an issue or comment body. */
export async function discoverCamoUrls(urls: string[]): Promise<string[]> {
  const client = await github();
  const { key } = repositoryConfig();
  const response = await client.rest.markdown.render({
    text: urls.map((url) => `![attachment](<${url}>)`).join("\n"),
    mode: "gfm",
    context: key,
  });
  const matches = [...response.data.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)];
  const proxies = matches.map((match) => match[1].replaceAll("&amp;", "&"));
  if (
    proxies.length !== urls.length ||
    proxies.some((url) => {
      const parsed = new URL(url);
      return (
        parsed.protocol !== "https:" ||
        parsed.hostname !== "camo.githubusercontent.com"
      );
    })
  )
    throw new Error(
      "GitHub did not return the expected attachment image proxies",
    );
  return [...new Set(proxies)];
}

async function status(url: string, method = "GET") {
  const response = await fetch(url, {
    method,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  return response.status;
}

/** An exact CDN GET is required: Blob HEAD can be absent while CDN bytes remain. */
export async function originsUnavailable(urls: string[]): Promise<boolean> {
  for (const url of urls) if ((await status(url)) !== 404) return false;
  return true;
}

/** Reconcile unknown PURGE outcomes by reading before issuing another PURGE. */
export async function purgeCamoUrls(urls: string[]): Promise<boolean> {
  for (const url of urls) {
    const before = await status(url);
    if (before === 404) continue;
    if (before !== 200) return false;
    const purged = await status(url, "PURGE");
    if (purged !== 200 || (await status(url)) !== 404) return false;
  }
  return true;
}

import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { originalUI } from "@fumiao/web-compat/ui";
import Studio from "../../studio/Studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "弗淼 AIGC 工作台", description: null };
export const viewport = { themeColor: null };

export default async function Page({
  searchParams,
}: PageProps<"/compat-studio">) {
  if ((await headers()).get("x-fumiao-studio") !== "1") notFound();
  const { workspace } = await searchParams;
  return (
    <>
      {/* An explicit workspace needs the header supplied by Studio's state request. */}
      {!workspace && (
        <link rel="preload" as="fetch" href="/api/state" crossOrigin="anonymous" />
      )}
      <Studio
        loadingLogo={`/static/mark.svg?v=${await originalUI().version("mark.svg")}`}
      />
    </>
  );
}

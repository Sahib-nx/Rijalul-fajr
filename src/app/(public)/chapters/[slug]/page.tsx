import { redirect } from "next/navigation";

export default async function ChapterSlugRedirectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/masjids/${encodeURIComponent(slug)}`);
}

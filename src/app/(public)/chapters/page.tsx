import { redirect } from "next/navigation";

export default async function ChaptersRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ district?: string; area?: string; q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const qs = new URLSearchParams();
  if (params.district) qs.set("district", params.district);
  if (params.area) qs.set("area", params.area);
  if (params.q) qs.set("q", params.q);
  if (params.page) qs.set("page", params.page);
  const queryStr = qs.toString();
  redirect(queryStr ? `/masjids?${queryStr}` : "/masjids");
}
